"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, Plus, RotateCcw, Truck, Undo2, Zap } from "lucide-react";
import { m3ToBrass, pitVolumeM3, thresholds } from "@/lib/domain";
import { duration, fmtDate, fmtDateTime, n1, shortDuration } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { CameraSlot, ExcavationLoad, Machine, MachineState, Site, SiteProgress, Vehicle } from "@/lib/types";
import { ExcavatorDays } from "./excavator-days";
import { ExcavatorView } from "./excavator-view";
import { CctvSlot, type Motion } from "./cctv-slot";
import { q, qWrite, useData, useNow } from "./hooks";
import { MonitorPill } from "./monitor-pill";
import { useIsDemo, useToast } from "./providers";
import { ActionButton, Badge, Banner, Button, Card, Field, Form, Input, Modal, NumberInput, Plate, Progress, Select, Stat, Waiting } from "./ui";

const SHIFT_HOURS = 8;
const SIZES = ["70", "110", "210", "300"];

export function ExcavatorTab({ site, progress, onChange }: { site: Site; progress: SiteProgress; onChange: () => void }) {
  const [selected, setSelected] = useState("");
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useData(`exc-${site.id}`, async () => {
    const [machines, slots, trucks, vehicles] = await Promise.all([
      q<Machine[]>(db().from("machines").select("*").eq("site_id", site.id).order("name")),
      q<CameraSlot[]>(db().from("camera_slots").select("*").eq("site_id", site.id).eq("kind", "excavator").order("camera_id")),
      q<ExcavationLoad[]>(db().from("excavation_loads").select("*").eq("site_id", site.id).order("exit_at", { ascending: false }).limit(8)),
      q<Vehicle[]>(db().from("vehicles").select("*").order("created_at")),
    ]);
    return { machines, slots, trucks, vehicles };
  }, 4000);
  if (!data) return <Waiting error={error} retry={reload} />;
  const machine = data.machines.find((m) => m.id === selected) ?? data.machines[0];
  const refresh = async () => { await reload(); onChange(); };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonitorPill site={site} />
        {data.machines.length > 1 && <Field label="Excavator"><Select value={machine?.id} onChange={(e) => setSelected(e.target.value)} options={data.machines.map((m) => ({ value: m.id, label: m.name }))} /></Field>}
        <Button small onClick={() => setAdding(true)} className="ml-auto"><Plus size={16} /> Add excavator</Button>
      </div>
      {machine && <Monitor key={machine.id} site={site} progress={progress} machine={machine} machines={data.machines} slots={data.slots} trucks={data.trucks} vehicles={data.vehicles} refresh={refresh} />}
      <Modal title="Add excavator" open={adding} onClose={() => setAdding(false)}>
        <Form submit="Add excavator" onSubmit={async (f) => { await q(db().from("machines").insert({ site_id: site.id, name: f.get("name"), operator: f.get("operator") })); setAdding(false); reload(); }}>
          <Field label="Machine"><Input name="name" required placeholder="Tata Hitachi EX 200" /></Field>
          <Field label="Operator"><Input name="operator" /></Field>
        </Form>
      </Modal>
    </div>
  );
}

function Monitor({ site, progress, machine: m, machines, slots, trucks, vehicles, refresh }: {
  site: Site; progress: SiteProgress; machine: Machine; machines: Machine[]; slots: CameraSlot[]; trucks: ExcavationLoad[]; vehicles: Vehicle[]; refresh: () => Promise<void>;
}) {
  const now = useNow();
  const toast = useToast();
  const demo = useIsDemo();
  const [auto, setAuto] = useState(false);
  const [plate, setPlate] = useState(vehicles[0]?.plate ?? "");

  // ---- live counters: closed sessions + the running one
  const running = (x: Machine, state: MachineState) => (x.state === state ? Math.max(0, (now - Date.parse(x.state_since)) / 1000) : 0);
  const work = m.working_seconds + running(m, "Working");
  const idle = m.idle_seconds + running(m, "Idle");
  const idleNow = running(m, "Idle");
  const idleLimit = thresholds(demo).idleMs / 1000;
  const idleAlert = m.state === "Idle" && idleNow >= idleLimit;

  const setState = useCallback(async (state: MachineState) => {
    await q(db().rpc("set_machine_state", { p_machine: m.id, p_state: state }));
    await refresh();
  }, [m.id, refresh]);

  // ---- camera motion drives Working / Idle when auto-detect is on
  const motion = useRef<Record<string, Motion>>({});
  const stillSince = useRef(0);
  const pending = useRef(false);
  useEffect(() => {
    if (!auto) return;
    stillSince.current = Date.now();
    const t = setInterval(async () => {
      const seen = Object.values(motion.current);
      if (pending.current || !seen.some((s) => s === "moving" || s === "still")) return;
      const moving = seen.includes("moving");
      if (moving) stillSince.current = Date.now();
      const next = moving ? "Working" : Date.now() - stillSince.current > 5000 ? "Idle" : null;
      if (next && next !== m.state) {
        pending.current = true;
        try { await setState(next); } catch (e) { toast((e as Error).message, "error"); setAuto(false); } finally { pending.current = false; }
      }
    }, 1000);
    return () => clearInterval(t);
  }, [auto, m.state, setState, toast]);

  // ---- forecast. All machines on the site dig the same pit.
  const pit = m3ToBrass(pitVolumeM3(site));
  const left = Math.max(0, pit - progress.excavated_brass);
  const totalWorkHours = machines.reduce((a, x) => a + x.working_seconds + running(x, "Working"), 0) / 3600;
  const rate = totalWorkHours > 0.05 ? progress.excavated_brass / totalWorkHours : 0; // brass per machine-hour
  const hours = rate > 0 ? left / rate / machines.length : null;
  const days = hours === null ? null : Math.ceil(hours / SHIFT_HOURS);
  const eta = days === null ? null : now + Math.max(0, days - 1) * 86_400_000;
  const late = eta !== null && site.exc_target_date ? Math.ceil((eta - (Date.parse(site.exc_target_date) + 86_400_000)) / 86_400_000) : 0;
  const idlePct = work + idle > 0 ? (idle / (work + idle)) * 100 : 0;

  const advice: { tone: "critical" | "warning" | "ok" | "unknown"; text: string } =
    pit === 0 ? { tone: "unknown", text: "Add the pit length, breadth and depth to this site to get a completion forecast." }
    : left === 0 ? { tone: "ok", text: "The pit volume has been removed. Check levels on site before releasing the machine." }
    : idleAlert ? { tone: "critical", text: `The machine has been idle for ${shortDuration(idleNow)}. Check that empty trucks are queued and the operator is at the controls.` }
    : hours === null ? { tone: "unknown", text: "Start the machine and record outgoing trucks to get a completion forecast." }
    : late > 0 ? { tone: "warning", text: m.attachment === "Breaker" ? `About ${late} ${late === 1 ? "day" : "days"} late at this rate. If the hard strata is broken, switch to the bucket to load trucks faster.` : `About ${late} ${late === 1 ? "day" : "days"} late at this rate. Add trucks or a second excavator, or extend the shift.` }
    : idlePct > 25 ? { tone: "warning", text: `On schedule, but the machine is idle ${Math.round(idlePct)}% of the time. Tighter truck turnaround would finish sooner.` }
    : { tone: "ok", text: `On track${site.exc_target_date ? ` to finish by ${fmtDate(site.exc_target_date)}` : ""}. Keep the current truck rotation.` };

  const taskSecs = m.task_seconds + (m.task_started_at ? Math.max(0, (now - Date.parse(m.task_started_at)) / 1000) : 0);
  const update = async (patch: Partial<Machine>) => { await qWrite(db().from("machines").update(patch).eq("id", m.id).select("id")); await refresh(); };
  const truck = vehicles.find((v) => v.plate === plate);

  return (
    <>
      {idleAlert && <Banner tone="critical" action={<ActionButton small action={() => setState("Working")}>Mark as working</ActionButton>}><b>Idle Operator Alert.</b> {m.name}{m.operator && ` (${m.operator})`} has been idle for {shortDuration(idleNow)}. The limit is {shortDuration(idleLimit)}.</Banner>}
      {advice.tone !== "critical" && <Banner tone={advice.tone}><b>Recommendation:</b> {advice.text}</Banner>}

      <Card title="CCTV verification" action={
        <label className="flex min-h-9 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="size-4 accent-[var(--accent)]" /> Set Working / Idle from camera motion</label>}>
        <div className="grid gap-3 md:grid-cols-3">
          {slots.map((s) => <CctvSlot key={s.id} slot={s} state={m.state} onMotion={(v) => { motion.current[s.id] = v; }} onSaved={refresh} />)}
        </div>
        <p className="mt-3 text-sm text-muted">Attach a recorded clip, this device&apos;s camera or a stream address to any slot. Motion is measured in your browser by comparing frames; it does not recognise the machine itself.</p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={m.name} action={<Badge tone={m.state === "Working" ? "ok" : m.state === "Idle" ? "warning" : "unknown"}>{m.state === "Idle" ? "Not Working (Idle)" : m.state === "Off" ? "Shift ended" : "Working"}</Badge>}>
          <ExcavatorView state={m.state} idleFor={m.state === "Idle" ? duration(idleNow) : ""} />
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Machine state">
            {([["Working", "Working"], ["Idle", "Not Working"], ["Off", "End shift"]] as const).map(([s, label]) => <ActionButton key={s} kind={m.state === s ? "primary" : "plain"} aria-pressed={m.state === s} className="px-2" action={() => setState(s)}>{label}</ActionButton>)}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3">
            <Stat label="Total running time" value={duration(work)} />
            <Stat label="Total idle time" value={duration(idle)} note={`${Math.round(idlePct)}% of shift time`} />
          </dl>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Field label="Size"><Select value={SIZES.includes(m.poclain_size) ? m.poclain_size : "custom"} options={[...SIZES, { value: "custom", label: SIZES.includes(m.poclain_size) ? "Custom" : `Custom: ${m.poclain_size}` }]} onChange={(e) => {
              const size = e.target.value === "custom" ? window.prompt("Excavator size", m.poclain_size)?.trim().slice(0, 20) : e.target.value;
              if (size) update({ poclain_size: size }).catch((er: Error) => toast(er.message, "error"));
            }} /></Field>
            <Field label="Attachment"><Select value={m.attachment} options={["Bucket", "Breaker"]} onChange={(e) => { update({ attachment: e.target.value as Machine["attachment"] }).catch((er: Error) => toast(er.message, "error")); }} /></Field>
            <Field label="Operator"><Input key={m.operator} defaultValue={m.operator} onBlur={(e) => { if (e.target.value !== m.operator) update({ operator: e.target.value }).catch((er: Error) => toast(er.message, "error")); }} /></Field>
            <Field label="Hourly rate (₹/hr)"><NumberInput key={m.hourly_rate} defaultValue={m.hourly_rate} className="font-mono" onBlur={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && v >= 0 && v !== Number(m.hourly_rate)) update({ hourly_rate: v }).then(() => toast("Hourly rate saved. It applies from today."), (er: Error) => toast(er.message, "error")); }} /></Field>
          </div>
          {demo && <ActionButton small className="mt-4" done="Machine set to idle. The alert appears after 15 seconds." action={() => setState("Idle")}><Zap size={16} /> Trigger idle alert</ActionButton>}
        </Card>

        <Card title="Murrum / mud going out">
          <div className="mb-2 flex items-baseline justify-between gap-2"><p><span className="font-mono text-3xl font-semibold tabular-nums">{n1(left)}</span> <span className="text-muted">brass left of {n1(pit)}</span></p><p className="text-muted">{progress.excavation_trips} trucks</p></div>
          <Progress label="Murrum removed" value={progress.excavated_brass} max={pit} />
          <div className="mt-4 flex items-end gap-2">
            <div className="min-w-0 flex-1"><Field label="Truck leaving"><Select value={plate} onChange={(e) => setPlate(e.target.value)} options={vehicles.map((v) => ({ value: v.plate, label: `${v.plate} · ${n1(v.capacity_brass)} brass` }))} /></Field></div>
            <ActionButton kind="primary" disabled={!truck} action={async () => { await q(db().from("excavation_loads").insert({ site_id: site.id, machine_id: m.id, plate, brass: truck!.capacity_brass })); await refresh(); }}><Truck size={18} /> Count truck</ActionButton>
          </div>
          <ul className="mt-4 divide-y divide-line">
            {trucks.slice(0, 4).map((t, i) => (
              <li key={t.id} className="flex items-center gap-3 py-2"><Plate>{t.plate}</Plate><span className="tabular-nums">{n1(t.brass)} brass</span><span className="ml-auto text-sm text-muted">{fmtDateTime(t.exit_at)}</span>
                {i === 0 && !t.bill_id && <ActionButton small kind="quiet" aria-label={`Undo ${t.plate}`} action={async () => { await qWrite(db().from("excavation_loads").delete().eq("id", t.id).select("id")); await refresh(); }}><Undo2 size={16} /></ActionButton>}</li>
            ))}
          </ul>
        </Card>

        <Card title="Work rate forecast">
          <dl className="grid grid-cols-2 gap-3">
            <Stat label="Work rate" value={rate ? `${n1(rate)} brass/hr` : "No data"} note={rate ? "per working hour" : undefined} />
            <Stat label="Time left" value={hours === null ? "No data" : `${n1(hours)} hrs`} note={machines.length > 1 ? `with ${machines.length} excavators` : undefined} />
            <Stat label="Estimated finish" value={left === 0 && pit > 0 ? "Done" : eta ? fmtDate(eta) : "No data"} note={days ? `${days} shifts of ${SHIFT_HOURS} hours` : undefined} />
            <Stat label="Finish by" value={site.exc_target_date ? fmtDate(site.exc_target_date) : "Not set"} />
          </dl>
        </Card>

        <Card title="Task timer">
          <Input aria-label="Task name" key={m.task_title} defaultValue={m.task_title} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== m.task_title) update({ task_title: v }).catch((er: Error) => toast(er.message, "error")); }} />
          <p role="timer" className="my-4 font-mono text-5xl font-semibold tabular-nums">{duration(taskSecs)}</p>
          <div className="flex gap-2">
            {m.task_started_at
              ? <ActionButton kind="primary" action={() => update({ task_started_at: null, task_seconds: Math.round(taskSecs) })}><Pause size={18} /> Pause</ActionButton>
              : <ActionButton kind="primary" action={() => update({ task_started_at: new Date().toISOString() })}><Play size={18} /> Start</ActionButton>}
            <ActionButton disabled={!taskSecs} action={() => update({ task_started_at: null, task_seconds: 0 })}><RotateCcw size={18} /> Reset</ActionButton>
          </div>
        </Card>

        <ExcavatorDays machine={m} />
      </div>
    </>
  );
}

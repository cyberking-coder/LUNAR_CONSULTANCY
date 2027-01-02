"use client";
import { useState } from "react";
import { Download, Eye, Plus, RotateCcw } from "lucide-react";
import { fmtDate, qty, todayIst } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { ExcavatorDay, Machine } from "@/lib/types";
import { api, q, useData } from "./hooks";
import { useToast } from "./providers";
import { ActionButton, Badge, btnClass, Button, Card, Empty, Field, Form, Input, Modal, NumberInput, Table, Waiting } from "./ui";

/** Hours per day for one excavator, each with its printable daily challan. */
export function ExcavatorDays({ machine }: { machine: Machine }) {
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useData(`days-${machine.id}`, async () => {
    await q(db().rpc("sync_excavator_days", { p_site: machine.site_id }));
    return q<ExcavatorDay[]>(db().from("excavator_challans").select("*").eq("machine_id", machine.id).order("work_date", { ascending: false }).limit(31));
  }, 30_000);
  const today = todayIst();
  return (
    <Card title="Daily hours & challans" className="lg:col-span-2" action={<Button small onClick={() => setAdding(true)}><Plus size={16} /> Add hours</Button>}>
      {!data ? <Waiting error={error} retry={reload} /> : !data.length ? <Empty>No hours yet. Mark the machine as Working, or add hours by hand.</Empty> : (
        <Table head={["Challan", "Date", "Machine", "Hours worked", ""]}>
          {data.map((d) => (
            <tr key={d.id}>
              <td className="font-mono text-sm whitespace-nowrap">{d.challan_no}</td>
              <td className="whitespace-nowrap">{fmtDate(d.work_date)}{d.work_date === today && <span className="text-muted"> (today)</span>}</td>
              <td className="whitespace-nowrap">Poclain {d.poclain_size} · {d.attachment}</td>
              <td>{d.bill_id ? <span className="flex items-center gap-3"><span className="font-mono">{qty(d.hours_worked)}</span><Badge tone="ok">Billed</Badge></span> : (
                <span className="flex items-center gap-2">
                  <NumberInput key={d.hours_worked} aria-label={`Hours on ${fmtDate(d.work_date)}`} defaultValue={qty(d.hours_worked)} max={24} className="min-h-9 w-24! py-1 font-mono" onBlur={async (e) => {
                    const el = e.currentTarget;
                    if (el.value === qty(d.hours_worked)) return;
                    try { await api(`/api/excavator/days/${d.id}`, "PATCH", { hours: el.value }); await reload(); toast(`${d.challan_no} set to ${qty(Number(el.value))} hours`); } catch (err) { el.value = qty(d.hours_worked); toast((err as Error).message, "error"); }
                  }} />
                  {d.hours_is_manual && <ActionButton small kind="quiet" className="px-2" title="Set by hand. Go back to the timer's hours." aria-label={`Use the timer's hours for ${d.challan_no}`} action={async () => { await api(`/api/excavator/days/${d.id}`, "PATCH", { auto: true }); await reload(); }}><RotateCcw size={16} /></ActionButton>}
                </span>)}</td>
              <td><span className="flex justify-end">
                <a href={`/api/excavator/days/${d.id}/challan`} target="_blank" rel="noreferrer" aria-label={`View ${d.challan_no}`} className={btnClass("quiet", true)}><Eye size={17} /></a>
                <a href={`/api/excavator/days/${d.id}/challan?download`} aria-label={`Download ${d.challan_no}`} className={btnClass("quiet", true)}><Download size={17} /></a>
              </span></td>
            </tr>))}
        </Table>)}
      <Modal title="Add hours" open={adding} onClose={() => setAdding(false)}>
        <Form submit="Save hours" onSubmit={async (f) => { await api("/api/excavator/days", "POST", { machineId: machine.id, date: f.get("date"), hours: f.get("hours") }); setAdding(false); await reload(); toast("Hours saved"); }}>
          <Field label="Date"><Input type="date" name="date" required max={today} defaultValue={today} /></Field>
          <Field label="Hours worked" hint="Replaces the hours already saved for that day"><NumberInput name="hours" required max={24} className="font-mono" /></Field>
        </Form>
      </Modal>
    </Card>
  );
}

"use client";
import { useState } from "react";
import { Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import { api, q, qWrite, useData } from "@/components/hooks";
import { MaterialTag, useMaterials } from "@/components/materials";
import { ConnectGps } from "@/components/connect-gps";
import { TrackingTab } from "@/components/tracking-tab";
import { VehicleDocs } from "@/components/vehicle-docs";
import { Banner, Button, Confirm, Empty, Field, Form, Input, Modal, NumberInput, PageShell, Plate, Select, Tabs, Waiting } from "@/components/ui";
import { normalizePlate, vehicleAlerts, vehicleLevel } from "@/lib/domain";
import { inDays, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Vehicle, VehicleDocument } from "@/lib/types";

const RANK = { critical: 0, warning: 1, unknown: 2, ok: 3 };

export default function VehiclesPage() {
  const { supply } = useMaterials();
  const [tab, setTab] = useState<"master" | "live">("master");
  const [editing, setEditing] = useState<Vehicle | "new" | null>(null);
  const [device, setDevice] = useState("none");
  const [connecting, setConnecting] = useState<Vehicle | null>(null);
  const open = (v: Vehicle | "new") => { setDevice(v === "new" || !v.tracker_device_id ? "none" : /^(LINK|PHONE)-/.test(v.tracker_device_id) ? "phone" : "device"); setEditing(v); };
  const [deleting, setDeleting] = useState<Vehicle | null>(null);
  const { data, error, reload } = useData("vehicles", () => q<Vehicle[]>(db().from("vehicles").select("*").order("created_at")));
  const docs = useData("vehicle-documents", () => q<VehicleDocument[]>(db().from("vehicle_documents").select("*").order("uploaded_at", { ascending: false })));
  const saved = () => { void reload(); void docs.reload(); };
  const sorted = data && [...data].sort((a, b) => RANK[vehicleLevel(a)] - RANK[vehicleLevel(b)]);
  const urgent = (data ?? []).flatMap((v) => vehicleAlerts(v).filter((a) => a.level === "critical").map((a) => `${v.plate}: ${a.label} ${inDays(a.days!)}`));
  const v = editing === "new" ? undefined : editing ?? undefined;

  return (
    <PageShell title="Vehicle Details" wide action={tab === "master" && <Button kind="primary" onClick={() => open("new")}><Plus size={18} /> Add vehicle</Button>}>
      <Tabs label="Vehicle sections" value={tab} onChange={setTab} tabs={[{ id: "master", label: "Vehicles & Expiry Alerts" }, { id: "live", label: "Live Fleet Tracking" }]} />
      {!data || !sorted ? <Waiting error={error} retry={reload} /> : tab === "live" ? <TrackingTab vehicles={data} onChange={() => void reload()} /> : (
        <div className="space-y-4">
          {urgent.length > 0 && <Banner tone="critical"><b>Renew now.</b> {urgent.join(" · ")}</Banner>}
          {docs.error && <Banner tone="warning" action={<Button small onClick={docs.reload}>Try again</Button>}>Certificates couldn&apos;t be loaded. {docs.error}</Banner>}
          {!sorted.length && <Empty>No vehicles yet. Add your first truck so its plate is recognised at the gate.</Empty>}
          <ul className="grid gap-3 lg:grid-cols-2">
            {sorted.map((x) => (
              <li key={x.id} className="bracket rounded-sm border border-line bg-card p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-3"><Plate big>{x.plate}</Plate><b className="font-mono text-xl">{n1(x.capacity_brass)} brass</b>
                  <span className="ml-auto flex"><Button small kind="quiet" onClick={() => open(x)} aria-label={`Edit ${x.plate}`}><Pencil size={17} /></Button><Button small kind="quiet" onClick={() => setDeleting(x)} aria-label={`Delete ${x.plate}`}><Trash2 size={17} /></Button></span></div>
                <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1"><MaterialTag>{x.default_material}</MaterialTag></p>
                <p className="mt-1 text-sm text-muted">{n1(x.mileage_kmpl)} km/L · {n1(x.tank_litres)} L tank{x.tracker_device_id && !/^(LINK|PHONE)-/.test(x.tracker_device_id) && <> · GPS device <span className="font-mono">{x.tracker_device_id}</span></>}</p>
                <Button small className="mt-3" onClick={() => setConnecting(x)}><Smartphone size={16} /> Connect phone GPS</Button>
                <VehicleDocs vehicle={x} docs={docs.data?.filter((d) => d.vehicle_id === x.id)} onSaved={saved} />
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">PUC and insurance turn critical 7 days before expiry. Passing / fitness shows a warning 120 days before.</p>
        </div>
      )}
      <Modal title={v ? `Edit ${v.plate}` : "Add vehicle"} open={!!editing} onClose={() => setEditing(null)}>
        <Form submit={v ? "Save changes" : "Add vehicle"} onSubmit={async (f) => {
          const plate = normalizePlate(String(f.get("plate")));
          if (!plate) throw new Error("Enter a valid plate, for example MH 12 CT 0705.");
          const num = (k: string) => Number(f.get(k));
          const row = { plate, default_material: f.get("default_material"), capacity_brass: num("capacity_brass"), mileage_kmpl: num("mileage_kmpl"), tank_litres: num("tank_litres"),
            puc_expiry: f.get("puc_expiry") || null, insurance_expiry: f.get("insurance_expiry") || null, passing_expiry: f.get("passing_expiry") || null, tracker_device_id: device === "none" ? "" : device === "device" ? String(f.get("tracker_device_id")).trim() : v && /^(LINK|PHONE)-/.test(v.tracker_device_id) ? v.tracker_device_id : "" };
          const done = v ? (await qWrite(db().from("vehicles").update(row).eq("id", v.id).select("id")), { ...v, ...row } as Vehicle) : await q<Vehicle>(db().from("vehicles").insert(row).select("*").single());
          setEditing(null); reload();
          if (device === "phone" && !row.tracker_device_id) setConnecting(done);
        }}>
          <Field label="Number plate"><Input name="plate" required defaultValue={v?.plate} placeholder="MH 12 CT 0705" autoCapitalize="characters" /></Field>
          <Field label="Default material"><Select name="default_material" defaultValue={v?.default_material} options={[...new Set([...supply, ...(v ? [v.default_material] : [])])]} /></Field>
          <Field label="Capacity (brass)"><NumberInput name="capacity_brass" required min={0.1} max={50} defaultValue={v?.capacity_brass ?? 3} /></Field>
          <Field label="Mileage (km/L)"><NumberInput name="mileage_kmpl" required min={0.1} defaultValue={v?.mileage_kmpl ?? 4} /></Field>
          <Field label="Tank capacity (L)"><NumberInput name="tank_litres" required min={1} defaultValue={v?.tank_litres ?? 160} /></Field>
          <Field label="PUC expiry"><Input type="date" name="puc_expiry" defaultValue={v?.puc_expiry ?? ""} /></Field>
          <Field label="Insurance expiry"><Input type="date" name="insurance_expiry" defaultValue={v?.insurance_expiry ?? ""} /></Field>
          <Field label="Passing / fitness expiry"><Input type="date" name="passing_expiry" defaultValue={v?.passing_expiry ?? ""} /></Field>
          <Field label="Tracking device" wide hint={device === "phone" ? "After saving, a code appears. Scan it with the phone that travels in this truck." : undefined}><Select value={device} onChange={(e) => setDevice(e.target.value)} options={[{ value: "none", label: "None yet" }, { value: "phone", label: "Phone GPS" }, { value: "device", label: "GPS device fitted in the truck" }]} /></Field>
          {device === "device" && <Field label="Tracker Device ID" wide hint="Printed on the device"><Input name="tracker_device_id" required maxLength={60} defaultValue={v && !/^(LINK|PHONE)-/.test(v.tracker_device_id) ? v.tracker_device_id : ""} autoComplete="off" spellCheck={false} className="font-mono" /></Field>}
        </Form>
      </Modal>
      {connecting && <ConnectGps vehicle={connecting} onClose={() => { setConnecting(null); reload(); }} onChange={() => void reload()} />}
      {deleting && <Confirm title={`Delete ${deleting.plate}?`} label="Delete vehicle" onClose={() => setDeleting(null)} body="The truck, its certificates and its GPS history will be removed. Its past loads, challans and bills stay."
        onConfirm={async () => { await api(`/api/vehicles/${deleting.id}`, "DELETE"); setDeleting(null); saved(); }} />}
    </PageShell>
  );
}

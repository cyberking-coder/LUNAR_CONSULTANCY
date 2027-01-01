"use client";
import { useState } from "react";
import { Cctv, Download, Eye, ImageIcon, ReceiptIndianRupee, Shuffle, Trash2 } from "lucide-react";
import { normalizePlate } from "@/lib/domain";
import { fmtDateTime, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { CameraSlot, Load, Site, Vehicle } from "@/lib/types";
import { api, ApiError, q, useData } from "./hooks";
import { MaterialTag, useMaterials } from "./materials";
import { useDemoMode, useProfile, useToast } from "./providers";
import { ActionButton, Badge, btnClass, Button, Card, Confirm, Empty, Field, Input, NumberInput, Plate, Select, Table, Waiting } from "./ui";

const PAGE = 25;
type ScanResult = { loadId: string; challanNo: string; plateNumber: string; material: string; brass: number; warnings: string[] };

export function GateTab({ site, onChange }: { site: Site; onChange: () => void }) {
  const [limit, setLimit] = useState(PAGE);
  const { data, error, reload } = useData(`gate-${site.id}-${limit}`, async () => {
    const [vehicles, loads, cams] = await Promise.all([
      q<Vehicle[]>(db().from("vehicles").select("*").order("created_at")),
      q<Load[]>(db().from("material_loads").select("*").eq("site_id", site.id).order("entry_at", { ascending: false }).limit(limit + 1)),
      q<CameraSlot[]>(db().from("camera_slots").select("*").eq("site_id", site.id).eq("kind", "gate")),
    ]);
    return { vehicles, loads, cam: cams[0] };
  }, 4000);
  if (!data) return <Waiting error={error} retry={reload} />;
  const refresh = async () => { await reload(); onChange(); };
  return (
    <div className="space-y-4">
      <ScanPanel site={site} vehicles={data.vehicles} camera={data.cam?.camera_id} onDone={refresh} />
      <LoadsTable loads={data.loads.slice(0, limit)} onDone={refresh} site={site} />
      {data.loads.length > limit && <div className="text-center"><Button onClick={() => setLimit(limit + PAGE)}>Show older loads</Button></div>}
    </div>
  );
}

function ScanPanel({ site, vehicles, camera, onDone }: { site: Site; vehicles: Vehicle[]; camera?: string; onDone: () => void }) {
  const [demo] = useDemoMode();
  const { supply } = useMaterials();
  const toast = useToast();
  const [plate, setPlate] = useState(vehicles[0]?.plate ?? "");
  const [material, setMaterial] = useState(""); // "" = vehicle default
  const [brass, setBrass] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<ScanResult | null>(null);
  const normal = normalizePlate(plate);
  const vehicle = vehicles.find((v) => v.plate === normal);

  async function scan(p: string, m: string, b: string) {
    setBusy(true);
    try {
      const r = await api<ScanResult>("/api/anpr/scan", "POST", { plateNumber: p, materialType: m || undefined, brass: b ? Number(b) : undefined, siteId: site.id, cameraId: camera, demoMode: demo });
      setLast(r); setBrass(""); onDone();
      toast(`${r.plateNumber} unloaded ${n1(r.brass)} brass of ${r.material}`);
      r.warnings.forEach((w) => toast(w, "error"));
    } catch (e) {
      toast(e instanceof ApiError && e.code === "UNKNOWN_VEHICLE" ? `${p} isn't in Vehicle Master. Enter its load in brass to record it.` : (e as Error).message, "error");
    } finally { setBusy(false); }
  }
  const random = () => {
    const v = vehicles[Math.floor(Math.random() * vehicles.length)];
    setPlate(v.plate); setMaterial(""); void scan(v.plate, "", "");
  };

  return (
    <Card title="Simulate CCTV Plate Scan" action={demo && vehicles.length > 0 && site.status === "Active" && <Button small onClick={random} busy={busy}><Shuffle size={16} /> Random truck</Button>}>
      {site.status !== "Active" ? <p className="text-muted">This site is {site.status.toLowerCase()}, so its gate is closed. Set the status to Active to record loads.</p> : <>
        <div className="grid gap-5 lg:grid-cols-[1fr_17rem]">
          <form className="grid content-start gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void scan(plate, material, vehicle ? "" : brass); }}>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              {vehicles.slice(0, 8).map((v) => <button type="button" key={v.id} onClick={() => { setPlate(v.plate); setMaterial(""); }} aria-pressed={v.plate === normal} className={`rounded p-1 ${v.plate === normal ? "bg-ink/15 ring-2 ring-ink" : ""}`}><Plate>{v.plate}</Plate></button>)}
            </div>
            <Field label="Number plate" hint={plate && !normal ? "Enter a full plate, for example MH 12 CT 0705" : undefined}><Input value={plate} onChange={(e) => setPlate(e.target.value)} required autoCapitalize="characters" spellCheck={false} /></Field>
            <Field label="Unloading material"><Select value={material} onChange={(e) => setMaterial(e.target.value)} options={[{ value: "", label: vehicle ? `${vehicle.default_material} (vehicle default)` : "First in the list" }, ...supply.map((m) => ({ value: m, label: m }))]} /></Field>
            {normal && !vehicle && <Field label="Load (brass)" wide hint="This truck isn't in Vehicle Master, so its capacity isn't known."><NumberInput value={brass} min={0.1} max={50} required onChange={(e) => setBrass(e.target.value)} /></Field>}
            <Button type="submit" kind="primary" busy={busy} disabled={!normal} className="sm:col-span-2"><Cctv size={18} /> {busy ? "Scanning…" : "Scan plate"}</Button>
          </form>
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg bg-[#17191c] p-4 text-center text-[#eceeed]">
            <span className="text-sm text-[#a0a6ab]">{camera ?? "Gate camera"}</span>
            <Plate big>{normal ?? "– – – –"}</Plate>
            <span className="text-sm">{vehicle ? `${n1(vehicle.capacity_brass)} brass · ${material || vehicle.default_material}` : normal ? "Not registered" : "Waiting for a plate"}</span>
          </div>
        </div>
        {last && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <span className="mr-auto">Last scan: <b>{last.challanNo}</b>, {last.plateNumber}, {n1(last.brass)} brass</span>
            <a className={btnClass("plain", true)} href={`/api/loads/${last.loadId}/challan`} target="_blank" rel="noreferrer"><Eye size={16} /> View challan</a>
            <BillButton site={site} loadId={last.loadId} onDone={() => { setLast(null); onDone(); }} />
          </div>
        )}
        <p className="mt-4 text-sm text-muted">{demo ? "Demo Mode is on: the 60-second repeat-scan block is off for this panel." : "The same plate is ignored if it is scanned again within 60 seconds."}</p>
      </>}
    </Card>
  );
}

function BillButton({ site, loadId, onDone }: { site: Site; loadId: string; onDone: () => void }) {
  const { role } = useProfile();
  if (role !== "Admin") return null;
  return <ActionButton small done="Bill created" action={async () => {
    // Open the tab first: browsers block pop-ups opened after a wait.
    const tab = window.open("", "_blank");
    try {
      const r = await api<{ billId: string }>("/api/bills", "POST", { siteId: site.id, loadIds: [loadId] });
      if (tab) tab.location.href = `/api/bills/${r.billId}/pdf`;
      onDone();
    } catch (e) { tab?.close(); throw e; }
  }}><ReceiptIndianRupee size={16} /> Generate bill</ActionButton>;
}

function LoadsTable({ loads, site, onDone }: { loads: Load[]; site: Site; onDone: () => void }) {
  const toast = useToast();
  const { supply } = useMaterials();
  const { role } = useProfile();
  const [deleting, setDeleting] = useState<Load | null>(null);
  const [saving, setSaving] = useState("");
  return (
    <Card title="Inbound loads">
      {!loads.length ? <Empty>No trucks yet. Scan a plate above to record the first load.</Empty> : (
        <Table head={["Entry time", "Vehicle", "Material", "Brass", "Challan", "Bill", ""]}>
          {loads.map((l) => (
            <tr key={l.id}>
              <td className="whitespace-nowrap">{fmtDateTime(l.entry_at)}</td>
              <td><Plate>{l.plate}</Plate></td>
              <td>{l.bill_id ? <MaterialTag>{l.material}</MaterialTag> : (
                <select aria-label={`Override material for ${l.challan_no}`} value={l.material} disabled={saving === l.id} className="input min-h-9 min-w-40 py-1 text-[0.95rem]"
                  onChange={async (e) => {
                    setSaving(l.id);
                    try { await api(`/api/loads/${l.id}`, "PATCH", { material: e.target.value }); toast(`${l.challan_no} changed to ${e.target.value}. Challan updated.`); onDone(); }
                    catch (err) { toast((err as Error).message, "error"); } finally { setSaving(""); }
                  }}>{[...new Set([...supply, l.material])].map((m) => <option key={m}>{m}</option>)}</select>
              )}{<span className="mt-0.5 block text-xs text-muted">{l.is_override || l.material_source === "manual" ? "Set manually" : l.material_source === "camera" ? "Recognised from camera" : l.source === "auto-camera" ? "Vehicle default, not seen by camera" : ""}</span>}</td>
              <td className="tabular-nums">{n1(l.brass)}</td>
              <td><span className="flex items-center gap-1 whitespace-nowrap">{l.challan_no}
                <a href={`/api/loads/${l.id}/challan`} target="_blank" rel="noreferrer" aria-label={`View challan ${l.challan_no}`} className={btnClass("quiet", true)}><Eye size={17} /></a>
                <a href={`/api/loads/${l.id}/challan?download`} aria-label={`Download challan ${l.challan_no}`} className={btnClass("quiet", true)}><Download size={17} /></a>
                {l.snapshot_path && <a href={`/api/files?path=${encodeURIComponent(l.snapshot_path)}`} target="_blank" rel="noreferrer" aria-label={`View snapshot for ${l.challan_no}`} className={btnClass("quiet", true)}><ImageIcon size={17} /></a>}
              </span></td>
              <td>{l.bill_id ? <a href={`/api/bills/${l.bill_id}/pdf`} target="_blank" rel="noreferrer"><Badge tone="ok">Billed</Badge></a> : role === "Admin" ? <BillButton site={site} loadId={l.id} onDone={onDone} /> : <Badge>Not billed</Badge>}</td>
              <td>{role === "Admin" && !l.bill_id && <Button small kind="quiet" aria-label={`Delete ${l.challan_no}`} onClick={() => setDeleting(l)}><Trash2 size={16} /></Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {deleting && <Confirm title={`Delete load ${deleting.challan_no}?`} label="Delete load" onClose={() => setDeleting(null)}
        body={`${n1(deleting.brass)} brass from ${deleting.plate} will be taken off the delivered total, and its challan removed.`}
        onConfirm={async () => { await api(`/api/loads/${deleting.id}`, "DELETE"); setDeleting(null); onDone(); }} />}
    </Card>
  );
}

"use client";
import { useState } from "react";
import Link from "next/link";
import { Camera, Cctv, Download, Eye, ReceiptIndianRupee, Shuffle, Trash2 } from "lucide-react";
import { normalizePlate } from "@/lib/domain";
import { fmtDateTime, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Load, Site, Vehicle } from "@/lib/types";
import { ChallanViewer } from "./challan-viewer";
import { api, ApiError, q, useData } from "./hooks";
import { MonitorPill } from "./monitor-pill";
import { MaterialTag, useMaterials } from "./materials";
import { ProofCount } from "./proof-count";
import { useIsDemo, useToast } from "./providers";
import { Badge, btnClass, Button, Card, Confirm, Empty, Field, Input, NumberInput, Plate, Select, Table, Waiting } from "./ui";

const PAGE = 25;
type ScanResult = { loadId: string; challanNo: string; plateNumber: string; material: string; brass: number; warnings: string[] };

export function GateTab({ site, onChange }: { site: Site; onChange: () => void }) {
  const [limit, setLimit] = useState(PAGE);
  const { data, error, reload } = useData(`gate-${site.id}-${limit}`, async () => {
    const [vehicles, loads] = await Promise.all([
      q<Vehicle[]>(db().from("vehicles").select("*").order("created_at")),
      q<Load[]>(db().from("material_loads").select("*").eq("site_id", site.id).order("entry_at", { ascending: false }).limit(limit + 1)),
    ]);
    return { vehicles, loads };
  }, 4000);
  if (!data) return <Waiting error={error} retry={reload} />;
  const refresh = async () => { await reload(); onChange(); };
  return (
    <div className="space-y-4">
      <Card title="Gate camera" action={<Link href={`/gate-camera?site=${site.id}`} className={btnClass("primary", true)}><Camera size={16} /> Open gate camera</Link>}>
        <p className="flex flex-wrap items-center gap-3"><MonitorPill site={site} /><span className="text-muted">{site.camera_stream_url ? site.camera_label || "Camera saved" : "No camera saved. Add one with Edit site."}</span></p>
      </Card>
      <ScanPanel site={site} vehicles={data.vehicles} camera={site.camera_id ?? undefined} onDone={refresh} />
      <LoadsTable loads={data.loads.slice(0, limit)} onDone={refresh} />
      {data.loads.length > limit && <div className="text-center"><Button onClick={() => setLimit(limit + PAGE)}>Show older loads</Button></div>}
    </div>
  );
}

function ScanPanel({ site, vehicles, camera, onDone }: { site: Site; vehicles: Vehicle[]; camera?: string; onDone: () => void }) {
  const demo = useIsDemo();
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
      const r = await api<ScanResult>("/api/anpr/scan", "POST", { plateNumber: p, materialType: m || undefined, brass: b ? Number(b) : undefined, siteId: site.id, cameraId: camera });
      setLast(r); setBrass(""); onDone();
      toast(`${r.plateNumber} unloaded ${n1(r.brass)} brass of ${r.material}`);
      r.warnings.forEach((w) => toast(w, "error"));
    } catch (e) {
      // An unknown truck opens the "Unregistered vehicle" pop-up by itself.
      if (!(e instanceof ApiError && e.code === "UNKNOWN_VEHICLE")) toast((e as Error).message, "error");
    } finally { setBusy(false); }
  }
  const random = () => {
    const v = vehicles[Math.floor(Math.random() * vehicles.length)];
    setPlate(v.plate); setMaterial(""); void scan(v.plate, "", "");
  };

  return (
    <Card title={demo ? "Simulate CCTV Plate Scan" : "Add a truck by hand"} action={demo && vehicles.length > 0 && site.status === "Active" && <span className="flex flex-wrap gap-2"><Button small onClick={random} busy={busy}><Shuffle size={16} /> Random truck</Button><Button small onClick={() => void scan(`MH 14 KQ ${1000 + Math.floor(Math.random() * 9000)}`, "", "")} busy={busy}>Unregistered truck</Button></span>}>
      {site.status !== "Active" ? <p className="text-muted">This site is {site.status.toLowerCase()}, so its gate is closed. Set the status to Active to record loads.</p> : <>
        <div className="grid gap-5 lg:grid-cols-[1fr_17rem]">
          <form className="grid content-start gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void scan(plate, material, vehicle ? "" : brass); }}>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              {vehicles.slice(0, 8).map((v) => <button type="button" key={v.id} onClick={() => { setPlate(v.plate); setMaterial(""); }} aria-pressed={v.plate === normal} className={`rounded p-1 ${v.plate === normal ? "ring-2 ring-accent" : ""}`}><Plate>{v.plate}</Plate></button>)}
            </div>
            <Field label="Number plate" hint={plate && !normal ? "Enter a full plate, for example MH 12 CT 0705" : undefined}><Input value={plate} onChange={(e) => setPlate(e.target.value)} required autoCapitalize="characters" spellCheck={false} /></Field>
            <Field label="Unloading material"><Select value={material} onChange={(e) => setMaterial(e.target.value)} options={[{ value: "", label: vehicle ? `${vehicle.default_material} (vehicle default)` : "First in the list" }, ...supply.map((m) => ({ value: m, label: m }))]} /></Field>
            {normal && !vehicle && <Field label="Load (brass)" wide hint="This truck isn't in Vehicle Details, so its capacity isn't known."><NumberInput value={brass} min={0.1} max={50} required onChange={(e) => setBrass(e.target.value)} /></Field>}
            <Button type="submit" kind="primary" busy={busy} disabled={!normal} className="sm:col-span-2"><Cctv size={18} /> {busy ? "Saving…" : demo ? "Scan plate" : "Save load"}</Button>
          </form>
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-sm border border-line bg-bg p-4 text-center">
            <span className="text-sm text-muted">{site.camera_label || "Gate camera"}</span>
            <Plate big>{normal ?? "– – – –"}</Plate>
            <span className="text-sm">{vehicle ? `${n1(vehicle.capacity_brass)} brass · ${material || vehicle.default_material}` : normal ? "Not registered" : "Waiting for a plate"}</span>
          </div>
        </div>
        {last && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <span className="mr-auto">Last scan: <b>{last.challanNo}</b>, {last.plateNumber}, {n1(last.brass)} brass</span>
            <a className={btnClass("plain", true)} href={`/api/loads/${last.loadId}/challan`} target="_blank" rel="noreferrer"><Eye size={16} /> View challan</a>
            <BillButton loadId={last.loadId} />
          </div>
        )}
        <p className="mt-4 text-sm text-muted">{demo ? "In the demo the same truck can be scanned again straight away." : "The same plate is refused if it is saved again within 60 seconds."}</p>
      </>}
    </Card>
  );
}

const BillButton = ({ loadId }: { loadId: string }) => <Link href={`/documents/invoice?load=${loadId}`} className={btnClass("plain", true)}><ReceiptIndianRupee size={16} /> Generate bill</Link>;

function LoadsTable({ loads, onDone }: { loads: Load[]; onDone: () => void }) {
  const toast = useToast();
  const { supply } = useMaterials();
  const [deleting, setDeleting] = useState<Load | null>(null);
  const [viewing, setViewing] = useState<Load | null>(null);
  const [saving, setSaving] = useState("");
  return (
    <Card title="Inbound loads">
      {!loads.length ? <Empty>No trucks yet. Add one above to record the first load.</Empty> : (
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
                <Button small kind="quiet" onClick={() => setViewing(l)} aria-label={`View challan ${l.challan_no}`}><Eye size={17} /></Button>
                <a href={`/api/loads/${l.id}/challan?download`} aria-label={`Download challan ${l.challan_no}`} className={btnClass("quiet", true)}><Download size={17} /></a>
                <ProofCount load={l} />
              </span></td>
              <td>{l.bill_id ? <a href={`/api/bills/${l.bill_id}/pdf`} target="_blank" rel="noreferrer"><Badge tone="ok">Billed</Badge></a> : <BillButton loadId={l.id} />}</td>
              <td>{!l.bill_id && <Button small kind="quiet" aria-label={`Delete ${l.challan_no}`} onClick={() => setDeleting(l)}><Trash2 size={16} /></Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {viewing && <ChallanViewer load={viewing} onClose={() => { setViewing(null); onDone(); }} />}
      {deleting && <Confirm title={`Delete load ${deleting.challan_no}?`} label="Delete load" onClose={() => setDeleting(null)}
        body={`${n1(deleting.brass)} brass from ${deleting.plate} will be taken off the delivered total, and its challan removed.`}
        onConfirm={async () => { await api(`/api/loads/${deleting.id}`, "DELETE"); setDeleting(null); onDone(); }} />}
    </Card>
  );
}

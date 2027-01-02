"use client";
import { useState } from "react";
import Link from "next/link";
import { Camera, Download, Eye, Link2, Trash2 } from "lucide-react";
import { normalizePlate } from "@/lib/domain";
import { fmtDateTime, n1, todayIst } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Load, Site, Vehicle } from "@/lib/types";
import { ChallanViewer } from "./challan-viewer";
import { ConnectCamera } from "./connect-camera";
import { api, q, useData } from "./hooks";
import { MaterialTag, useMaterials } from "./materials";
import { MonitorPill } from "./monitor-pill";
import { ProofCount } from "./proof-count";
import { useToast } from "./providers";
import { btnClass, Button, Card, Confirm, Empty, Field, Form, Input, Modal, NumberInput, Plate, Select, Table, Waiting } from "./ui";

const PAGE = 25;

export function GateTab({ site, onChange }: { site: Site; onChange: () => void }) {
  const [limit, setLimit] = useState(PAGE);
  const [connecting, setConnecting] = useState(false);
  const { data, error, reload } = useData(`gate-${site.id}-${limit}`, async () => {
    const [vehicles, loads] = await Promise.all([
      q<Vehicle[]>(db().from("vehicles").select("*").order("created_at")),
      q<Load[]>(db().from("material_loads").select("*").eq("site_id", site.id).order("entry_at", { ascending: false }).limit(limit + 1)),
    ]);
    return { vehicles, loads };
  }, 4000);
  if (!data) return <Waiting error={error} retry={reload} />;
  const refresh = async () => { await reload(); onChange(); };
  const saved = site.camera_stream_url;
  return (
    <div className="space-y-4">
      <Card title="Gate camera" action={<MonitorPill site={site} />}>
        {saved ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 basis-60">{site.camera_label && <span className="block font-medium">{site.camera_label}</span>}<span className="block truncate font-mono text-sm text-muted">{saved.replace(/\/\/[^/@]*@/, "//")}</span></p>
            <Button onClick={() => setConnecting(true)}><Link2 size={17} /> Change camera</Button>
            <Link href={`/gate-camera?site=${site.id}`} className={btnClass("primary")}><Camera size={18} /> Open gate camera</Link>
          </div>
        ) : (
          <Button kind="primary" className="min-h-14 w-full text-lg sm:w-auto sm:px-8" onClick={() => setConnecting(true)}><Camera size={22} /> Connect Camera</Button>
        )}
      </Card>
      <LoadsTable site={site} vehicles={data.vehicles} loads={data.loads.slice(0, limit)} onDone={refresh} />
      {data.loads.length > limit && <div className="text-center"><Button onClick={() => setLimit(limit + PAGE)}>Show older loads</Button></div>}
      {connecting && <ConnectCamera site={site} onClose={() => setConnecting(false)} onSaved={() => void refresh()} />}
    </div>
  );
}

/** Emergency only: a truck the camera didn't see. */
function MissedEntry({ site, vehicles, onClose, onDone }: { site: Site; vehicles: Vehicle[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { supply } = useMaterials();
  const [plate, setPlate] = useState("");
  const normal = normalizePlate(plate), vehicle = vehicles.find((v) => v.plate === normal);
  return (
    <Modal title="Missed entry" open onClose={onClose}>
      <Form submit="Save entry" onSubmit={async (f) => {
        if (!normal) throw new Error("Enter a full plate, for example MH 12 CT 0705.");
        const at = String(f.get("at") ?? "");
        const r = await api<{ challanNo: string; plateNumber: string; warnings: string[] }>("/api/anpr/scan", "POST", {
          plateNumber: normal, siteId: site.id, materialType: f.get("material") || undefined, brass: vehicle ? undefined : Number(f.get("brass")) || undefined, entryAt: at ? `${at}:00+05:30` : undefined,
        });
        toast(`${r.challanNo} saved for ${r.plateNumber}`);
        onDone(); onClose();
      }}>
        <Field label="Number plate"><Input list="missed-plates" value={plate} onChange={(e) => setPlate(e.target.value)} required autoFocus autoCapitalize="characters" autoComplete="off" spellCheck={false} className="font-mono" /></Field>
        <datalist id="missed-plates">{vehicles.map((v) => <option key={v.id} value={v.plate} />)}</datalist>
        <Field label="Material"><Select name="material" options={[{ value: "", label: vehicle ? `${vehicle.default_material} (usual material)` : "First in the list" }, ...supply.map((m) => ({ value: m, label: m }))]} /></Field>
        {normal && !vehicle && <Field label="Load (brass)" hint="This truck isn't in Vehicle Details."><NumberInput name="brass" required min={0.1} max={50} /></Field>}
        <Field label="Entry time" hint="Leave empty for now"><Input type="datetime-local" name="at" max={`${todayIst()}T23:59`} /></Field>
      </Form>
    </Modal>
  );
}

function LoadsTable({ site, vehicles, loads, onDone }: { site: Site; vehicles: Vehicle[]; loads: Load[]; onDone: () => void }) {
  const toast = useToast();
  const { supply } = useMaterials();
  const [deleting, setDeleting] = useState<Load | null>(null);
  const [viewing, setViewing] = useState<Load | null>(null);
  const [missed, setMissed] = useState(false);
  const [saving, setSaving] = useState("");
  return (
    <Card title="Inbound loads">
      {!loads.length ? <Empty>No trucks yet. They appear here by themselves once the gate camera scans them.</Empty> : (
        <Table head={["Entry time", "Vehicle", "Material", "Brass", "Challan", ""]}>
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
              <td>{!l.bill_id && <Button small kind="quiet" aria-label={`Delete ${l.challan_no}`} onClick={() => setDeleting(l)}><Trash2 size={16} /></Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {site.status === "Active" && <p className="mt-3 text-right"><button type="button" onClick={() => setMissed(true)} className="min-h-9 text-xs text-muted hover:text-ink hover:underline">+ Missed entry</button></p>}
      {missed && <MissedEntry site={site} vehicles={vehicles} onClose={() => setMissed(false)} onDone={onDone} />}
      {viewing && <ChallanViewer load={viewing} onClose={() => { setViewing(null); onDone(); }} />}
      {deleting && <Confirm title={`Delete load ${deleting.challan_no}?`} label="Delete load" onClose={() => setDeleting(null)}
        body={`${n1(deleting.brass)} brass from ${deleting.plate} will be taken off the delivered total, and its challan removed.`}
        onConfirm={async () => { await api(`/api/loads/${deleting.id}`, "DELETE"); setDeleting(null); onDone(); }} />}
    </Card>
  );
}

"use client";
import { useState } from "react";
import { Camera, Check, Download, Eye, FileCheck2, ImageIcon, Pencil, Trash2 } from "lucide-react";
import { normalizePlate, PROOF_TITLES } from "@/lib/domain";
import { fmtDateTime, n1, qty } from "@/lib/format";
import { photoToJpeg } from "@/lib/photo";
import { db } from "@/lib/supabase/client";
import type { ExcavationLoad, Site, Vehicle } from "@/lib/types";
import { Proof } from "./challan-viewer";
import { api, q, useData } from "./hooks";
import { useToast } from "./providers";
import { Badge, btnClass, Button, Confirm, Empty, Field, Form, Input, Modal, NumberInput, Plate, Select, Table, Waiting } from "./ui";

const PAGE = 15;
const KINDS = ["loading", "exit"] as const;
type Kind = (typeof KINDS)[number];

/** Form for one truck of murrum leaving: the truck and its two photos. Makes the challan. */
export function OutgoingForm({ siteId, machineId, vehicles, onDone }: { siteId: string; machineId: string; vehicles: Vehicle[]; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [plate, setPlate] = useState(vehicles[0]?.plate ?? "");
  const [shots, setShots] = useState<Partial<Record<Kind, { photo: string; at: number }>>>({});
  const [busy, setBusy] = useState(false);
  const truck = vehicles.find((v) => v.plate === plate) ?? vehicles[0];
  async function save() {
    setBusy(true);
    const now = Date.now(), age = (k: Kind) => (shots[k] ? (now - shots[k].at) / 1000 : undefined);
    try {
      const r = await api<{ challanNo: string; warnings: string[] }>("/api/excavation", "POST", {
        siteId, machineId, plateNumber: truck.plate, loadingSnapshotBase64: shots.loading?.photo, loadingAgeSeconds: age("loading"), exitSnapshotBase64: shots.exit?.photo, exitAgeSeconds: age("exit"),
      });
      toast(`${r.challanNo} made for ${truck.plate}`);
      r.warnings.forEach((w) => toast(w, "error"));
      setShots({}); await onDone();
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  }
  if (!vehicles.length) return <p className="mt-4 text-muted">Add your trucks under Vehicle Details to make outgoing challans.</p>;
  return (
    <div className="mt-4 grid gap-3">
      <Field label="Truck leaving"><Select value={truck.plate} onChange={(e) => setPlate(e.target.value)} options={vehicles.map((v) => ({ value: v.plate, label: `${v.plate} · ${n1(v.capacity_brass)} brass` }))} /></Field>
      <div className="grid grid-cols-2 gap-2">
        {KINDS.map((k) => (
          <label key={k} className={`relative grid min-h-24 cursor-pointer place-items-center overflow-hidden rounded-sm border text-center text-sm font-medium focus-within:outline-2 focus-within:outline-accent ${shots[k] ? "border-ok/50" : "border-dashed border-edge text-muted hover:bg-sunk"}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- picture just taken */}
            {shots[k] && <img src={shots[k].photo} alt="" className="absolute inset-0 size-full object-cover opacity-50" />}
            <span className="relative flex items-center gap-1.5 rounded-sm bg-card/80 px-2 py-1">{shots[k] ? <Check size={16} className="text-ok" /> : <Camera size={16} />} {k === "loading" ? "1. Loading photo" : "2. Exit photo"}</span>
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = "";
              if (f) try { const photo = await photoToJpeg(f, 1280); setShots((s) => ({ ...s, [k]: { photo, at: Date.now() } })); } catch (err) { toast((err as Error).message, "error"); }
            }} />
          </label>))}
      </div>
      <Button kind="primary" busy={busy} onClick={() => void save()}><FileCheck2 size={18} /> {busy ? "Saving…" : "Make outgoing challan"}</Button>
    </div>
  );
}

/** Outgoing murrum challans, newest first. Without a site it lists every site. */
export function OutgoingTrips({ site, plate = "", sites, onChange }: { site?: string; plate?: string; sites?: Pick<Site, "id" | "name">[]; onChange?: () => void }) {
  const [limit, setLimit] = useState(PAGE);
  const [viewing, setViewing] = useState<ExcavationLoad | null>(null);
  const [editing, setEditing] = useState<ExcavationLoad | null>(null);
  const [deleting, setDeleting] = useState<ExcavationLoad | null>(null);
  const { data: rows, error, reload } = useData(`outgoing-${site}-${plate}-${limit}`, () => {
    let query = db().from("excavation_loads").select("*").order("exit_at", { ascending: false }).limit(limit + 1);
    if (site) query = query.eq("site_id", site);
    if (plate) query = query.ilike("plate", `%${plate.split("").join("%")}%`); // plates are stored with spaces
    return q<ExcavationLoad[]>(query);
  }, 4000);
  const refresh = () => { void reload(); onChange?.(); };
  if (!rows) return <Waiting error={error} retry={reload} />;
  if (!rows.length) return <Empty>No outgoing trucks yet.</Empty>;
  return <>
    <Table head={["Challan", "Left at", "Vehicle", "Brass", ...(sites ? ["Site"] : []), "Photos", ""]}>
      {rows.slice(0, limit).map((t) => {
        const n = Number(!!t.loading_snapshot_url) + Number(!!t.exit_snapshot_url);
        return (
          <tr key={t.id}>
            <td className="font-medium whitespace-nowrap">{t.challan_no}</td>
            <td className="whitespace-nowrap">{fmtDateTime(t.exit_at)}</td>
            <td><Plate>{t.plate}</Plate></td>
            <td className="tabular-nums">{n1(t.brass)}</td>
            {sites && <td className="min-w-40">{sites.find((s) => s.id === t.site_id)?.name}</td>}
            <td><Button small kind="quiet" className={`px-2 tabular-nums ${n === 2 ? "text-ok" : ""}`} onClick={() => setViewing(t)} aria-label={`Proof photos of ${t.challan_no}`}><ImageIcon size={16} /> {n} of 2</Button></td>
            <td><span className="flex justify-end">
              <a className={btnClass("quiet", true)} href={`/api/excavation/${t.id}/challan`} target="_blank" rel="noreferrer" aria-label={`View ${t.challan_no}`}><Eye size={17} /></a>
              <a className={btnClass("quiet", true)} href={`/api/excavation/${t.id}/challan?download`} aria-label={`Download ${t.challan_no}`}><Download size={17} /></a>
              {t.bill_id ? <span className="self-center px-2"><Badge tone="ok">Billed</Badge></span> : <>
                <Button small kind="quiet" onClick={() => setEditing(t)} aria-label={`Edit ${t.challan_no}`}><Pencil size={16} /></Button>
                <Button small kind="quiet" onClick={() => setDeleting(t)} aria-label={`Delete ${t.challan_no}`}><Trash2 size={16} /></Button>
              </>}
            </span></td>
          </tr>);
      })}
    </Table>
    {rows.length > limit && <div className="mt-4 text-center"><Button onClick={() => setLimit(limit + PAGE * 2)}>Show older challans</Button></div>}
    {viewing && <TripViewer trip={viewing} site={sites?.find((s) => s.id === viewing.site_id)?.name} onClose={() => { setViewing(null); refresh(); }} />}
    {editing && <Modal title={`Edit ${editing.challan_no}`} open onClose={() => setEditing(null)}>
      <Form submit="Save changes" onSubmit={async (f) => {
        const plateNumber = String(f.get("plate") ?? "");
        if (!normalizePlate(plateNumber)) throw new Error("Enter a full plate, for example MH 12 CT 0705.");
        await api(`/api/excavation/${editing.id}`, "PATCH", { plateNumber, brass: Number(f.get("brass")) });
        setEditing(null); refresh();
      }}>
        <Field label="Number plate"><Input name="plate" required defaultValue={editing.plate} autoCapitalize="characters" spellCheck={false} className="font-mono" /></Field>
        <Field label="Load (brass)"><NumberInput name="brass" required min={0.1} max={50} defaultValue={qty(editing.brass)} className="font-mono" /></Field>
      </Form></Modal>}
    {deleting && <Confirm title={`Delete ${deleting.challan_no}?`} label="Delete challan" onClose={() => setDeleting(null)}
      body={`${n1(deleting.brass)} brass carried by ${deleting.plate} will be taken off the murrum removed, and the challan and its photos deleted.`}
      onConfirm={async () => { await api(`/api/excavation/${deleting.id}`, "DELETE"); setDeleting(null); refresh(); }} />}
  </>;
}

function TripViewer({ trip, site, onClose }: { trip: ExcavationLoad; site?: string; onClose: () => void }) {
  const toast = useToast();
  const [saving, setSaving] = useState<Kind | null>(null);
  const { data: t, error, reload } = useData(`trip-${trip.id}`, () => q<ExcavationLoad>(db().from("excavation_loads").select("*").eq("id", trip.id).single()), 4000);
  async function add(photo: Kind, file: File | undefined) {
    if (!file) return;
    setSaving(photo);
    try { await api(`/api/excavation/${trip.id}`, "PATCH", { photo, snapshotBase64: await photoToJpeg(file, 1280) }); toast("Photo saved on the challan"); await reload(); }
    catch (e) { toast((e as Error).message, "error"); } finally { setSaving(null); }
  }
  return (
    <Modal title={`Challan ${trip.challan_no}`} wide open onClose={onClose}>
      {!t ? <Waiting error={error} retry={reload} /> : <>
        <dl className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          <div><dt className="sr-only">Vehicle</dt><dd><Plate big>{t.plate}</Plate></dd></div>
          <div><dt className="text-xs text-muted">Left at</dt><dd>{fmtDateTime(t.exit_at)}</dd></div>
          <div><dt className="text-xs text-muted">Load</dt><dd>{n1(t.brass)} brass</dd></div>
          {site && <div className="min-w-0"><dt className="text-xs text-muted">Site</dt><dd>{site}</dd></div>}
        </dl>
        <div className="grid gap-4 sm:grid-cols-2">
          {KINDS.map((k, i) => (
            <Proof key={k} title={PROOF_TITLES.out[i]} path={t[`${k}_snapshot_url`]}>
              <label className={`${btnClass("plain", true)} cursor-pointer focus-within:outline-2 focus-within:outline-accent`}><Camera size={16} /> {saving === k ? "Saving…" : "Add photo"}
                <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={!!saving} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void add(k, f); }} /></label>
            </Proof>))}
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <a href={`/api/excavation/${t.id}/challan`} target="_blank" rel="noreferrer" className={`${btnClass("primary")} flex-1`}><Eye size={18} /> Open challan PDF</a>
          <a href={`/api/excavation/${t.id}/challan?download`} className={btnClass()}><Download size={18} /> Download</a>
        </div>
      </>}
    </Modal>
  );
}

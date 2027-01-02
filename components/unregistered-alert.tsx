"use client";
import { useState } from "react";
import { Ban, Plus, TriangleAlert } from "lucide-react";
import { normalizePlate } from "@/lib/domain";
import { fmtDate, fmtTime, n1 } from "@/lib/format";
import { fileUrl } from "@/lib/photo";
import { db } from "@/lib/supabase/client";
import type { Site, UnregisteredScan, Vehicle } from "@/lib/types";
import { api, ApiError, q, useData, useNow } from "./hooks";
import { useMaterials } from "./materials";
import { useToast } from "./providers";
import { Button, Field, Input, Modal, NumberInput, Select } from "./ui";

type Waiting = UnregisteredScan & { sites: Pick<Site, "name"> | null };
const DAY = 86_400_000;

/** Watches every gate of the company. When a plate that isn't in Vehicle Details arrives, it asks what to do, on whatever page is open. */
export function UnregisteredAlert() {
  const [later, setLater] = useState<string[]>([]);
  const now = useNow(60_000);
  const { data, reload } = useData("unregistered", () => q<Waiting[]>(db().from("unregistered_scans").select("*, sites(name)").eq("status", "pending").order("scanned_at").limit(50)), 3000);
  const waiting = data ?? [];
  // Older ones wait behind the button instead of opening by themselves.
  const open = waiting.find((w) => !later.includes(w.id) && (later.includes("all") || now - Date.parse(w.scanned_at) < DAY));
  if (!waiting.length) return null;
  if (!open) return (
    <button onClick={() => setLater(["all"])} className="fixed bottom-4 left-4 z-40 inline-flex min-h-11 items-center gap-2 rounded border border-warn/50 bg-warn-bg px-4 font-medium text-warn shadow-lg hover:brightness-125">
      <TriangleAlert size={18} /> {waiting.length} unregistered {waiting.length === 1 ? "vehicle" : "vehicles"}
    </button>
  );
  return <Alert key={open.id} scan={open} more={waiting.length - 1} onLater={() => setLater((l) => [...l, ...waiting.map((w) => w.id)])} onDone={() => { setLater((l) => [...l, open.id]); void reload(); }} />;
}

function Alert({ scan, more, onLater, onDone }: { scan: Waiting; more: number; onLater: () => void; onDone: () => void }) {
  const toast = useToast();
  const { supply } = useMaterials();
  const [plate, setPlate] = useState(scan.plate);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const normal = normalizePlate(plate);
  // A misread plate corrected to a truck that is already saved needs no form.
  const known = useData(`known-${normal}`, async () => (normal ? (await q<Vehicle[]>(db().from("vehicles").select("*").eq("plate_key", normal.replace(/ /g, "")).limit(1)))[0] ?? null : null)).data;

  async function send(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      const r = await api<{ challanNo?: string; brass?: number; material?: string; plateNumber?: string; warnings?: string[] }>(`/api/unregistered/${scan.id}`, "PATCH", body);
      toast(body.action === "ignore" ? `${scan.plate} ignored` : `${r.plateNumber} saved. ${r.challanNo}: ${n1(Number(r.brass))} brass of ${r.material}`);
      r.warnings?.forEach((w) => toast(w, "error"));
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code === "DONE") { toast(e.message); onDone(); return; }
      setError((e as Error).message); setBusy(false);
    }
  }
  const add = (f?: FormData) => send({ action: "add", plate, ...(f && Object.fromEntries(f)) });

  return (
    <Modal title="Unregistered vehicle at the gate" open onClose={onLater}>
      <div className="grid gap-4">
        {scan.entry_snapshot_url
          // eslint-disable-next-line @next/next/no-img-element -- private file behind a signed link
          ? <img src={fileUrl(scan.entry_snapshot_url)} alt={`Entry photo of ${scan.plate}`} className="max-h-[38dvh] w-full rounded-sm bg-black object-contain" />
          : <div className="grid h-28 place-items-center rounded-sm border border-dashed border-line text-muted">No entry photo</div>}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block"><span className="mb-1 block text-sm text-muted">Detected plate. Correct it if it was misread.</span>
            <input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} aria-label="Detected plate" autoComplete="off" autoCapitalize="characters" spellCheck={false} size={13}
              className="rounded-sm border-2 border-[#f7c62f] bg-[#f7c62f] px-3 py-1.5 font-mono text-2xl font-semibold text-[#090a0c] focus-visible:outline-offset-2" /></label>
          <p className="text-right"><b className="block">{scan.sites?.name ?? "Site"}</b><span className="text-muted">{fmtDate(scan.scanned_at)}, {fmtTime(scan.scanned_at)}</span></p>
        </div>
        {!normal && <p className="text-sm text-warn">Enter a full plate, for example MH 12 CT 0705.</p>}
        {known && <p className="rounded-sm bg-ok-bg px-3 py-2 text-ok">{known.plate} is already in Vehicle Details: {n1(known.capacity_brass)} brass, {known.default_material}.</p>}
        {error && <p role="alert" className="rounded-sm bg-crit-bg px-3 py-2 text-sm text-crit">{error}</p>}
        {adding && !known ? (
          <form className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void add(new FormData(e.currentTarget)); }}>
            <Field label="Capacity (brass)"><NumberInput name="capacityBrass" required autoFocus min={0.1} max={50} defaultValue={3} /></Field>
            <Field label="Default material"><Select name="defaultMaterial" defaultValue={scan.material ?? supply[0]} options={supply} /></Field>
            <details className="sm:col-span-2"><summary className="min-h-9 text-sm text-muted">Expiry dates (optional)</summary>
              <div className="mt-2 grid gap-4 sm:grid-cols-3">
                <Field label="PUC"><Input type="date" name="pucExpiry" /></Field><Field label="Insurance"><Input type="date" name="insuranceExpiry" /></Field><Field label="Passing"><Input type="date" name="passingExpiry" /></Field>
              </div></details>
            <Button onClick={() => setAdding(false)} disabled={busy}>Back</Button>
            <Button type="submit" kind="primary" busy={busy} disabled={!normal}>{busy ? "Saving…" : "Save and continue delivery"}</Button>
          </form>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Button className="min-h-12" busy={busy} onClick={() => void send({ action: "ignore" })}><Ban size={18} /> Ignore</Button>
            <Button kind="primary" className="min-h-12" busy={busy} disabled={!normal || known === undefined} onClick={() => (known ? void add() : setAdding(true))}>{known ? "Save delivery" : <><Plus size={18} /> Add Vehicle</>}</Button>
          </div>
        )}
        {more > 0 && <p className="text-center text-sm text-muted">{more} more waiting</p>}
      </div>
    </Modal>
  );
}

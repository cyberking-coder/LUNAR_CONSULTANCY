"use client";
import { useState } from "react";
import { Camera, Download, Eye } from "lucide-react";
import { PROOF_TITLES } from "@/lib/domain";
import { fmtDateTime, n1 } from "@/lib/format";
import { fileUrl, photoToJpeg } from "@/lib/photo";
import { db } from "@/lib/supabase/client";
import type { Load } from "@/lib/types";
import { api, q, useData } from "./hooks";
import { MaterialTag } from "./materials";
import { useToast } from "./providers";
import { btnClass, Modal, Plate, Waiting } from "./ui";

/** One delivery challan with its two proof photos. */
export function ChallanViewer({ load, site, onClose }: { load: Pick<Load, "id" | "challan_no">; site?: string; onClose: () => void }) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const { data: l, error, reload } = useData(`challan-${load.id}`, () => q<Load>(db().from("material_loads").select("*").eq("id", load.id).single()), 4000);
  const entry = l?.entry_snapshot_url ?? l?.snapshot_path ?? null;
  async function addDump(file: File | undefined) {
    if (!file) return;
    setSaving(true);
    try { await api(`/api/material-logs/${load.id}/dump-proof`, "PATCH", { dumpSnapshotBase64: await photoToJpeg(file) }); toast("Dump photo saved on the challan"); await reload(); }
    catch (e) { toast((e as Error).message, "error"); } finally { setSaving(false); }
  }
  return (
    <Modal title={`Challan ${load.challan_no}`} wide open onClose={onClose}>
      {!l ? <Waiting error={error} retry={reload} /> : <>
        <dl className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          <div><dt className="sr-only">Vehicle</dt><dd><Plate big>{l.plate}</Plate></dd></div>
          <div><dt className="text-xs text-muted">Entry</dt><dd>{fmtDateTime(l.entry_at)}</dd></div>
          <div><dt className="text-xs text-muted">Material</dt><dd className="flex items-center gap-2"><MaterialTag>{l.material}</MaterialTag> {n1(l.brass)} brass</dd></div>
          {site && <div className="min-w-0"><dt className="text-xs text-muted">Site</dt><dd>{site}</dd></div>}
        </dl>
        <div className="grid gap-4 sm:grid-cols-2">
          <Proof title={PROOF_TITLES.in[0]} path={entry} />
          <Proof title={PROOF_TITLES.in[1]} path={l.dump_snapshot_url}>
            <label className={`${btnClass("plain", true)} cursor-pointer focus-within:outline-2 focus-within:outline-accent`}><Camera size={16} /> {saving ? "Saving…" : "Add photo"}
              <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={saving} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void addDump(f); }} /></label>
          </Proof>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <a href={`/api/loads/${l.id}/challan`} target="_blank" rel="noreferrer" className={`${btnClass("primary")} flex-1`}><Eye size={18} /> Open challan PDF</a>
          <a href={`/api/loads/${l.id}/challan?download`} className={btnClass()}><Download size={18} /> Download</a>
        </div>
      </>}
    </Modal>
  );
}

export function Proof({ title, path, children }: { title: string; path: string | null; children?: React.ReactNode }) {
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1.5 text-sm font-medium">{title}</figcaption>
      {path ? (
        <a href={fileUrl(path)} target="_blank" rel="noreferrer" aria-label={`Open ${title}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- private file behind a signed link */}
          <img src={fileUrl(path)} alt={title} className="max-h-80 w-full rounded-sm border border-line bg-black object-contain" />
        </a>
      ) : <div className="flex aspect-video flex-col items-center justify-center gap-3 rounded-sm border border-dashed border-line text-muted">Pending Capture{children}</div>}
    </figure>
  );
}

"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import { Download, ExternalLink, Eye, FileUp, RefreshCw } from "lucide-react";
import { daysUntil, vehicleAlerts } from "@/lib/domain";
import { fmtDate, inDays } from "@/lib/format";
import { fileUrl, photoToJpeg } from "@/lib/photo";
import type { DocType, Vehicle, VehicleDocument } from "@/lib/types";
import { useToast } from "./providers";
import { Badge, btnClass, Button, Field, Form, Input, Modal, Plate } from "./ui";

const PdfPages = dynamic(() => import("./pdf-pages"), { ssr: false });
const NAME: Record<DocType, string> = { puc: "PUC", insurance: "Insurance", passing: "Passing / Fitness" };
const ACCEPT = "application/pdf,image/jpeg,image/png,image/*";
const MAX_BYTES = 8_000_000;
const tomorrow = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(Date.now() + 86_400_000);

/** PDFs go as they are. Large photos are made smaller first, and other picture types become JPG. */
async function prepare(file: File): Promise<Blob> {
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (pdf && file.size > MAX_BYTES) throw new Error("The PDF is larger than 8 MB. Use a smaller PDF, or a photo of the certificate.");
  if (pdf || (/^image\/(jpeg|png)$/.test(file.type) && file.size < 1_500_000)) return file;
  return (await fetch(await photoToJpeg(file, 2400))).blob();
}
async function send(vehicle: string, type: DocType, file: File, expiry?: string, renew?: boolean) {
  const body = new FormData();
  body.set("type", type); body.set("file", await prepare(file), "certificate");
  if (expiry) body.set("expiry", expiry);
  if (renew) body.set("renew", "1");
  const r = await fetch(`/api/vehicles/${vehicle}/documents`, { method: "POST", body });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error ?? (r.status === 413 ? "The file is too large for the server. Use a smaller file or a photo." : `Upload failed (${r.status}). Try again.`));
}

/** PUC, insurance and passing of one truck: expiry alert, certificate, renewal and history. `docs` is newest first. */
export function VehicleDocs({ vehicle, docs, onSaved }: { vehicle: Vehicle; docs: VehicleDocument[] | undefined; onSaved: () => void }) {
  const toast = useToast();
  const [viewing, setViewing] = useState<VehicleDocument | null>(null);
  const [form, setForm] = useState<{ type: DocType; renew: boolean } | null>(null);
  const [history, setHistory] = useState<DocType | null>(null);
  const [busy, setBusy] = useState<DocType | null>(null);

  async function upload(type: DocType, file: File | undefined) {
    if (!file) return;
    setBusy(type);
    try { await send(vehicle.id, type, file); toast(`${NAME[type]} certificate saved`); onSaved(); } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(null); }
  }

  return (
    <div className="mt-4 divide-y divide-line border-t border-line">
      {vehicleAlerts(vehicle).map((a) => {
        const mine = docs?.filter((d) => d.doc_type === a.kind) ?? [], active = mine.find((d) => d.is_active), past = mine.filter((d) => !d.is_active);
        const name = `${NAME[a.kind]} of ${vehicle.plate}`, due = a.level === "critical" || a.level === "warning", open = history === a.kind && past.length > 0;
        return (
          <section key={a.kind} aria-label={name} className="py-3 last:pb-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="font-sans text-base font-medium">{NAME[a.kind]}</h3><span className="text-muted">{a.date ? fmtDate(a.date) : "No date"}</span>
              <span className="ml-auto"><Badge tone={a.level}>{a.level === "critical" ? "Critical: " : a.level === "warning" ? "Warning: " : ""}{a.days === null ? "Add date" : inDays(a.days)}</Badge></span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button small disabled={!active} onClick={() => setViewing(active!)} aria-label={`View ${name}`}><Eye size={16} /> View</Button>
              {a.date
                ? <label className={`${btnClass("plain", true)} cursor-pointer focus-within:outline-2 focus-within:outline-accent ${busy === a.kind ? "opacity-50" : ""}`}><FileUp size={16} /> {busy === a.kind ? "Saving…" : "Upload"}
                    <input type="file" accept={ACCEPT} aria-label={`Upload ${name}`} className="sr-only" disabled={!!busy || !docs} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void upload(a.kind, f); }} /></label>
                : <Button small disabled={!docs} onClick={() => setForm({ type: a.kind, renew: false })} aria-label={`Upload ${name}`}><FileUp size={16} /> Upload</Button>}
              <Button small kind={due ? "primary" : "plain"} disabled={!docs} onClick={() => setForm({ type: a.kind, renew: true })} aria-label={`Renew ${name}`}><RefreshCw size={16} /> Renew</Button>
              {past.length > 0 && <button type="button" aria-expanded={open} onClick={() => setHistory(open ? null : a.kind)} aria-label={`History of ${name}`} className="ml-auto min-h-9 text-sm text-muted underline-offset-4 hover:text-ink hover:underline">{open ? "Hide history" : `History (${past.length})`}</button>}
            </div>
            {active && a.date && active.expiry_date !== a.date && <p className="mt-2 text-sm text-warn">The certificate on file is the one valid until {fmtDate(active.expiry_date)}.</p>}
            {open && (
              <ul className="mt-2 rounded-sm bg-sunk px-3 py-1 text-sm">{past.map((d) => (
                <li key={d.id} className="flex items-center gap-3"><span className="min-w-0 flex-1 text-muted">Valid until {fmtDate(d.expiry_date)} · uploaded {fmtDate(d.uploaded_at)}</span>
                  <Button small kind="quiet" onClick={() => setViewing(d)} aria-label={`View old ${name}, valid until ${fmtDate(d.expiry_date)}`}><Eye size={16} /> View</Button></li>
              ))}</ul>
            )}
          </section>
        );
      })}

      {viewing && <Certificate doc={viewing} plate={vehicle.plate} onClose={() => setViewing(null)} />}
      {form && (
        <Modal title={`${form.renew ? "Renew" : "Upload"} ${NAME[form.type]}`} open onClose={() => setForm(null)}>
          <p className="mb-4"><Plate>{vehicle.plate}</Plate></p>
          <Form submit={form.renew ? "Save renewal" : "Save certificate"} onSubmit={async (f) => {
            await send(vehicle.id, form.type, f.get("file") as File, String(f.get("expiry")), form.renew);
            toast(form.renew ? `${NAME[form.type]} renewed until ${fmtDate(String(f.get("expiry")))}` : `${NAME[form.type]} certificate saved`);
            setForm(null); onSaved();
          }}>
            <Field label={form.renew ? "New expiry date" : "Expiry date"}><Input type="date" name="expiry" required min={form.renew ? tomorrow() : undefined} /></Field>
            <Field label={form.renew ? "New certificate" : "Certificate"} hint="PDF, JPG or PNG"><Input type="file" name="file" required accept={ACCEPT} /></Field>
          </Form>
        </Modal>
      )}
    </div>
  );
}

function Certificate({ doc, plate, onClose }: { doc: VehicleDocument; plate: string; onClose: () => void }) {
  const url = fileUrl(doc.file_path), label = `${NAME[doc.doc_type]} certificate of ${plate}`, days = daysUntil(doc.expiry_date);
  return (
    <Modal title={NAME[doc.doc_type]} wide open onClose={onClose}>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Plate big>{plate}</Plate>
        <span className="text-lg">{days < 0 ? "Expired on" : "Valid until"} <b>{fmtDate(doc.expiry_date)}</b></span>
        {!doc.is_active && <Badge icon={false}>Old certificate</Badge>}
      </div>
      {doc.file_path.endsWith(".pdf") ? <PdfPages url={url} label={label} />
        // eslint-disable-next-line @next/next/no-img-element -- private file behind a signed link
        : <img src={url} alt={label} className="w-full rounded-sm border border-line bg-white" />}
      <div className="mt-4 flex flex-wrap gap-2">
        <a href={url} target="_blank" rel="noreferrer" className={btnClass()}><ExternalLink size={18} /> Open in new tab</a>
        <a href={`${url}&download`} className={btnClass("quiet")}><Download size={18} /> Download</a>
      </div>
    </Modal>
  );
}

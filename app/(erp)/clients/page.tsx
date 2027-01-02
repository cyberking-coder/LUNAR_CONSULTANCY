"use client";
import { useState } from "react";
import { Payments } from "./payments";
import Link from "next/link";
import { Mail, MapPin, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { q, qWrite, useData } from "@/components/hooks";
import { Badge, Button, Confirm, Empty, Field, Form, Input, Modal, PageShell, Waiting } from "@/components/ui";
import type { Level } from "@/lib/domain";
import { db } from "@/lib/supabase/client";
import type { OpenBill } from "@/components/record-payment";
import type { Client, ClientSummary, Payment, PaymentStatus, Site } from "@/lib/types";

const TONE: Record<PaymentStatus, Level> = { Paid: "ok", Partial: "warning", Pending: "critical", "No bills": "unknown" };

export type Row = Payment & { bills: { bill_no: string } | null };

export default function ClientsPage() {
  const [editing, setEditing] = useState<Client | "new" | null>(null);
  const [deleting, setDeleting] = useState<Client | null>(null);
  const { data, error, reload } = useData("clients", async () => {
    const [clients, summary, sites, bills, payments] = await Promise.all([
      q<Client[]>(db().from("clients").select("*").order("name")),
      q<ClientSummary[]>(db().from("client_summary").select("*")),
      q<Pick<Site, "id" | "name" | "client_id">[]>(db().from("sites").select("id, name, client_id").order("created_at")),
      q<OpenBill[]>(db().from("bills").select("id, bill_no, client_id, month, total, paid_amount, status").neq("status", "Paid").order("bill_date").order("created_at").limit(1000)),
      q<Row[]>(db().from("payments").select("*, bills(bill_no)").order("payment_date", { ascending: false }).order("created_at", { ascending: false }).limit(1000)),
    ]);
    return { clients, summary, sites, bills, payments };
  });
  const c = editing === "new" ? undefined : editing ?? undefined;
  return (
    <PageShell title="Clients" action={<Button kind="primary" onClick={() => setEditing("new")}><Plus size={18} /> Add client</Button>}>
      {!data ? <Waiting error={error} retry={reload} /> : !data.clients.length ? <Empty>No clients yet. Add one, then link it to a site.</Empty> : (
        <ul className="space-y-3">
          {data.clients.map((x) => {
            const s = data.summary.find((y) => y.client_id === x.id);
            const sites = data.sites.filter((y) => y.client_id === x.id);
            return (
              <li key={x.id} className="bracket rounded-sm border border-line bg-card p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-2xl">{x.name}</h2>{s && <Badge tone={TONE[s.payment_status]}>{s.payment_status}</Badge>}
                  <span className="ml-auto flex"><Button small kind="quiet" onClick={() => setEditing(x)} aria-label={`Edit ${x.name}`}><Pencil size={17} /></Button><Button small kind="quiet" onClick={() => setDeleting(x)} aria-label={`Delete ${x.name}`}><Trash2 size={17} /></Button></span>
                </div>
                <div className="mt-2 space-y-1 text-muted">
                    {x.contact_person && <p className="text-ink">{x.contact_person}</p>}
                    {x.phone && <p><a href={`tel:${x.phone.replace(/\s/g, "")}`} className="inline-flex items-center gap-2 hover:text-ink"><Phone size={15} /> {x.phone}</a></p>}
                    {x.email && <p><a href={`mailto:${x.email}`} className="inline-flex items-center gap-2 break-all hover:text-ink"><Mail size={15} className="shrink-0" /> {x.email}</a></p>}
                    {x.address && <p className="flex items-start gap-2"><MapPin size={15} className="mt-1 shrink-0" /> {x.address}</p>}
                    {x.gstin && <p>GSTIN <span className="font-mono text-sm text-ink">{x.gstin}</span></p>}
                </div>
                <Payments client={x} summary={s} bills={data.bills.filter((b) => b.client_id === x.id)} payments={data.payments.filter((p) => p.client_id === x.id)} onChange={() => void reload()} />
                <p className="mt-3 border-t border-line pt-3 text-sm"><span className="text-muted">{sites.length} linked {sites.length === 1 ? "site" : "sites"}{sites.length > 0 && ": "}</span>
                  {sites.map((y, i) => <span key={y.id}>{i > 0 && ", "}<Link href={`/sites/${y.id}`} className="font-medium underline underline-offset-2">{y.name}</Link></span>)}</p>
              </li>
            );
          })}
        </ul>
      )}
      <Modal title={c ? "Edit client" : "Add client"} open={!!editing} onClose={() => setEditing(null)}>
        <Form submit={c ? "Save changes" : "Add client"} onSubmit={async (f) => {
          const row = Object.fromEntries(["name", "contact_person", "phone", "email", "address"].map((k) => [k, String(f.get(k) ?? "").trim()]));
          row.gstin = String(f.get("gstin") ?? "").trim().toUpperCase();
          if (row.gstin && !/^[0-9A-Z]{15}$/.test(row.gstin)) throw new Error("A GSTIN has 15 letters and numbers.");
          if (c) await qWrite(db().from("clients").update(row).eq("id", c.id).select("id")); else await q(db().from("clients").insert(row));
          setEditing(null); reload();
        }}>
          <Field label="Company / name" wide><Input name="name" required defaultValue={c?.name} /></Field>
          <Field label="Contact person"><Input name="contact_person" defaultValue={c?.contact_person} /></Field>
          <Field label="Phone"><Input name="phone" type="tel" defaultValue={c?.phone} /></Field>
          <Field label="Email" wide><Input name="email" type="email" defaultValue={c?.email} /></Field>
          <Field label="Address" wide><Input name="address" defaultValue={c?.address} /></Field>
          <Field label="GSTIN" wide hint="Printed on this client's invoices"><Input name="gstin" maxLength={15} defaultValue={c?.gstin} autoCapitalize="characters" spellCheck={false} className="font-mono uppercase" /></Field>
          <p className="text-sm text-muted sm:col-span-2">Link a client to a site from the site&apos;s Edit form. Billed and balance figures come from its bills.</p>
        </Form>
      </Modal>
      {deleting && <Confirm title={`Delete ${deleting.name}?`} label="Delete client" onClose={() => setDeleting(null)} body="This works only if the client has no linked sites or bills."
        onConfirm={async () => { await qWrite(db().from("clients").delete().eq("id", deleting.id).select("id")); setDeleting(null); reload(); }} />}
    </PageShell>
  );
}

"use client";
import { useState } from "react";
import { Download, Eye, IndianRupee, Plus, Trash2 } from "lucide-react";
import { fmtDate, inr, n1 } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Bill, Client, Rate, Site, SiteProgress } from "@/lib/types";
import { api, q, qWrite, useData } from "./hooks";
import { useProfile, useToast } from "./providers";
import { Badge, btnClass, Button, Card, Confirm, Empty, Field, Form, Modal, NumberInput, Select, Table, Waiting } from "./ui";

const LIMIT = 200;

export function BillsTab() {
  const admin = useProfile().role === "Admin";
  const toast = useToast();
  const [open, setOpen] = useState<"new" | "rates" | null>(null);
  const [paying, setPaying] = useState<Bill | null>(null);
  const [cancelling, setCancelling] = useState<Bill | null>(null);
  const [siteId, setSiteId] = useState("");
  const { data, error, reload } = useData("bills", async () => {
    const [bills, clients, sites, progress, rates] = await Promise.all([
      q<Bill[]>(db().from("bills").select("*").order("created_at", { ascending: false }).limit(LIMIT)),
      q<Client[]>(db().from("clients").select("*")),
      q<Site[]>(db().from("sites").select("*").order("created_at")),
      q<SiteProgress[]>(db().from("site_progress").select("*")),
      q<Rate[]>(db().from("material_rates").select("*").order("material")),
    ]);
    return { bills, clients, sites, progress, rates };
  });
  if (!data) return <Waiting error={error} retry={reload} />;
  const ready = data.sites.map((s) => ({ s, p: data.progress.find((p) => p.site_id === s.id)! })).filter(({ s, p }) => s.client_id && p.unbilled_loads + p.unbilled_excavation > 0);
  const chosen = ready.find((r) => r.s.id === siteId) ?? ready[0];

  return (
    <Card title="Bills / Invoices" action={admin && <span className="flex gap-2"><Button small onClick={() => setOpen("rates")}>Rates & GST</Button><Button small kind="primary" onClick={() => setOpen("new")}><Plus size={16} /> Create bill</Button></span>}>
      {!data.bills.length ? <Empty>No bills yet. Create one from a site&apos;s unbilled loads.</Empty> : (
        <Table head={["Bill", "Date", "Client", "Site", "Total", "Balance", "Status", ""]}>
          {data.bills.map((b) => (
            <tr key={b.id}>
              <td className="font-medium whitespace-nowrap">{b.bill_no}</td>
              <td className="whitespace-nowrap">{fmtDate(b.bill_date)}</td>
              <td className="min-w-44">{data.clients.find((c) => c.id === b.client_id)?.name}</td>
              <td className="min-w-40">{data.sites.find((s) => s.id === b.site_id)?.name}</td>
              <td className="whitespace-nowrap tabular-nums">{inr(b.total)}</td>
              <td className="whitespace-nowrap tabular-nums">{inr(b.total - b.paid_amount)}</td>
              <td><Badge tone={b.status === "Paid" ? "ok" : b.status === "Partial" ? "warning" : "critical"}>{b.status}</Badge></td>
              <td><span className="flex justify-end">
                <a className={btnClass("quiet", true)} href={`/api/bills/${b.id}/pdf`} target="_blank" rel="noreferrer" aria-label={`View ${b.bill_no}`}><Eye size={17} /></a>
                <a className={btnClass("quiet", true)} href={`/api/bills/${b.id}/pdf?download`} aria-label={`Download ${b.bill_no}`}><Download size={17} /></a>
                {admin && <Button small kind="quiet" onClick={() => setPaying(b)} aria-label={`Record payment for ${b.bill_no}`}><IndianRupee size={17} /></Button>}
                {admin && b.paid_amount === 0 && <Button small kind="quiet" onClick={() => setCancelling(b)} aria-label={`Cancel ${b.bill_no}`}><Trash2 size={17} /></Button>}
              </span></td>
            </tr>
          ))}
        </Table>
      )}
      {data.bills.length === LIMIT && <p className="mt-3 text-sm text-muted">Showing the latest {LIMIT} bills.</p>}

      <Modal title="Create bill" open={open === "new"} onClose={() => setOpen(null)}>
        {!chosen ? <p className="text-muted">Every load is already billed, or the remaining sites have no client linked.</p> : (
          <Form submit="Create bill" onSubmit={async (f) => {
            const material = f.has("material"), exc = f.has("exc");
            if (!material && !exc) throw new Error("Choose what to bill.");
            const r = await api<{ billId: string; warning?: string }>("/api/bills", "POST", { siteId: chosen.s.id, includeMaterial: material, includeExcavation: exc });
            setOpen(null); await reload();
            if (r.warning) toast(r.warning, "error"); else toast("Bill created and saved");
          }}>
            <Field label="Site and client" wide><Select value={chosen.s.id} onChange={(e) => setSiteId(e.target.value)} options={ready.map(({ s }) => ({ value: s.id, label: `${s.name} (${data.clients.find((c) => c.id === s.client_id)?.name})` }))} /></Field>
            <fieldset key={chosen.s.id} className="space-y-1 sm:col-span-2">
              <label className="flex min-h-11 items-center gap-3"><input type="checkbox" name="material" className="size-5 accent-[var(--accent)]" defaultChecked={chosen.p.unbilled_loads > 0} disabled={!chosen.p.unbilled_loads} /> {chosen.p.unbilled_loads} unbilled material loads</label>
              <label className="flex min-h-11 items-center gap-3"><input type="checkbox" name="exc" className="size-5 accent-[var(--accent)]" disabled={!chosen.p.unbilled_excavation} defaultChecked={!chosen.p.unbilled_loads} /> {chosen.p.unbilled_excavation} unbilled murrum / mud trips</label>
            </fieldset>
          </Form>
        )}
      </Modal>
      <Modal title="Rates & GST" open={open === "rates"} onClose={() => setOpen(null)}>
        <Form submit="Save rates" onSubmit={async (f) => {
          for (const r of data.rates) await qWrite(db().from("material_rates").update({ rate_per_brass: Number(f.get(`${r.material}-rate`)), gst_percent: Number(f.get(`${r.material}-gst`)) }).eq("material", r.material).select("material"));
          setOpen(null); await reload(); toast("Rates saved. They apply to new bills.");
        }}>
          {data.rates.map((r) => <div key={r.material} className="grid grid-cols-2 gap-4 sm:col-span-2"><Field label={`${r.material}, ₹ per brass`}><NumberInput name={`${r.material}-rate`} required defaultValue={r.rate_per_brass} /></Field><Field label="GST %"><NumberInput name={`${r.material}-gst`} max={100} required defaultValue={r.gst_percent} /></Field></div>)}
          <p className="text-sm text-muted sm:col-span-2">The starting values are examples. Confirm rates and GST with your accountant before sending real bills.</p>
        </Form>
      </Modal>
      <Modal title={`Payment for ${paying?.bill_no}`} open={!!paying} onClose={() => setPaying(null)}>
        {paying && <Form submit="Save payment" onSubmit={async (f) => { await api(`/api/bills/${paying.id}`, "PATCH", { paidAmount: Number(f.get("paid")) }); setPaying(null); await reload(); toast("Payment saved and bill PDF updated"); }}>
          <Field label="Total received so far (₹)" wide hint={`Bill total is ${inr(paying.total)}`}><NumberInput name="paid" required max={paying.total} defaultValue={paying.paid_amount} /></Field>
        </Form>}
      </Modal>
      {cancelling && <Confirm title={`Cancel ${cancelling.bill_no}?`} label="Cancel bill" onClose={() => setCancelling(null)} body={`The bill and its PDF will be deleted. Its ${n1(cancelling.lines.reduce((a, l) => a + l.trips, 0))} loads can then be billed again.`}
        onConfirm={async () => { await api(`/api/bills/${cancelling.id}`, "DELETE"); setCancelling(null); await reload(); }} />}
    </Card>
  );
}

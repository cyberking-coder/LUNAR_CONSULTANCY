"use client";
import { useState } from "react";
import Link from "next/link";
import { Download, Eye, FileText, IndianRupee, Pencil, Trash2 } from "lucide-react";
import { fmtDate, inr, thisMonth } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Bill, Client, Site } from "@/lib/types";
import { api, q, useData } from "./hooks";
import { useToast } from "./providers";
import { Badge, btnClass, Button, Card, Confirm, Empty, Field, Form, Input, Modal, NumberInput, Select, Table, Waiting } from "./ui";

const LIMIT = 200;

export function BillsTab() {
  const toast = useToast();
  const [paying, setPaying] = useState<Bill | null>(null);
  const [cancelling, setCancelling] = useState<Bill | null>(null);
  const [siteId, setSiteId] = useState("");
  const [month, setMonth] = useState(thisMonth);
  const { data, error, reload } = useData("bills", async () => {
    const [bills, clients, sites] = await Promise.all([
      q<Bill[]>(db().from("bills").select("*").order("created_at", { ascending: false }).limit(LIMIT)),
      q<Client[]>(db().from("clients").select("*")),
      q<Site[]>(db().from("sites").select("*").order("created_at")),
    ]);
    return { bills, clients, sites };
  });
  if (!data) return <Waiting error={error} retry={reload} />;
  const site = siteId || data.sites.find((s) => s.status === "Active")?.id || data.sites[0]?.id || "";

  return (
    <div className="space-y-4">
    <Card title="Monthly Bill Generator" action={<Link href="/company" className={btnClass("plain", true)}>Logo, bank & tax</Link>}>
      {!data.sites.length ? <p className="text-muted">Add a site first.</p> : (
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_13rem_auto]">
          <Field label="Site"><Select value={site} onChange={(e) => setSiteId(e.target.value)} options={data.sites.map((s) => ({ value: s.id, label: s.name }))} /></Field>
          <Field label="Month"><Input type="month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} /></Field>
          <Link href={`/documents/invoice?site=${site}&month=${month || thisMonth()}`} className={btnClass("primary")}><FileText size={18} /> Generate bill</Link>
        </div>)}
    </Card>
    <Card title="Bills / Invoices">
      {!data.bills.length ? <Empty>No bills yet. Choose a site and month above.</Empty> : (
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
                <Link className={btnClass("quiet", true)} href={`/documents/invoice?bill=${b.id}`} aria-label={`Edit ${b.bill_no}`}><Pencil size={17} /></Link>
                <Button small kind="quiet" onClick={() => setPaying(b)} aria-label={`Record payment for ${b.bill_no}`}><IndianRupee size={17} /></Button>
                {b.paid_amount === 0 && <Button small kind="quiet" onClick={() => setCancelling(b)} aria-label={`Cancel ${b.bill_no}`}><Trash2 size={17} /></Button>}
              </span></td>
            </tr>
          ))}
        </Table>
      )}
      {data.bills.length === LIMIT && <p className="mt-3 text-sm text-muted">Showing the latest {LIMIT} bills.</p>}

      <Modal title={`Payment for ${paying?.bill_no}`} open={!!paying} onClose={() => setPaying(null)}>
        {paying && <Form submit="Save payment" onSubmit={async (f) => { await api(`/api/bills/${paying.id}`, "PATCH", { paidAmount: Number(f.get("paid")) }); setPaying(null); await reload(); toast("Payment saved"); }}>
          <Field label="Total received so far (₹)" wide hint={`Bill total is ${inr(paying.total)}`}><NumberInput name="paid" required max={paying.total} defaultValue={paying.paid_amount} /></Field>
        </Form>}
      </Modal>
      {cancelling && <Confirm title={`Cancel ${cancelling.bill_no}?`} label="Cancel bill" onClose={() => setCancelling(null)} body={`The bill and its PDF will be deleted. Its trips can then be billed again.`}
        onConfirm={async () => { await api(`/api/bills/${cancelling.id}`, "DELETE"); setCancelling(null); await reload(); }} />}
    </Card>
    </div>
  );
}

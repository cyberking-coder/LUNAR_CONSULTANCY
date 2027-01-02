"use client";
import { useState } from "react";
import Link from "next/link";
import { Download, Eye, FileText, IndianRupee, Pencil, Trash2 } from "lucide-react";
import { fmtDate, fmtMonth, fmtPeriod, inr, thisMonth } from "@/lib/format";
import { db } from "@/lib/supabase/client";
import type { Bill, Client, Site } from "@/lib/types";
import { api, q, useData } from "./hooks";
import { useLatestMonth } from "./latest-month";
import { RecordPayment } from "./record-payment";
import { Badge, btnClass, Button, Card, Confirm, Empty, Field, Input, Select, Table, Waiting } from "./ui";

const LIMIT = 500;
type Row = Omit<Bill, "items" | "lines">;
/** A bill belongs to the month it was made for; older bills without one go by their date. */
const monthOf = (b: Row) => (b.month ?? b.bill_date).slice(0, 7);

export function BillsTab() {
  const [paying, setPaying] = useState<Row | null>(null);
  const [cancelling, setCancelling] = useState<Row | null>(null);
  const [siteId, setSiteId] = useState("");
  const [chosen, setMonth] = useState("");
  const [filter, setFilter] = useState({ month: "", site: "", status: "" });
  const latest = useLatestMonth();
  const month = chosen || latest || thisMonth();
  const { data, error, reload } = useData("bills", async () => {
    const [bills, clients, sites] = await Promise.all([
      q<Row[]>(db().from("bills").select("id, bill_no, client_id, site_id, bill_date, month, total, paid_amount, status").order("bill_date", { ascending: false }).order("created_at", { ascending: false }).limit(LIMIT)),
      q<Client[]>(db().from("clients").select("*")),
      q<Site[]>(db().from("sites").select("*").order("created_at")),
    ]);
    return { bills, clients, sites };
  });
  if (!data) return <Waiting error={error} retry={reload} />;
  const site = siteId || data.sites.find((s) => s.status === "Active")?.id || data.sites[0]?.id || "";
  const months = [...new Set(data.bills.map(monthOf))].sort().reverse();
  const shown = data.bills.filter((b) => (!filter.month || monthOf(b) === filter.month) && (!filter.site || b.site_id === filter.site) && (!filter.status || b.status === filter.status));
  const pick = (k: keyof typeof filter) => (e: React.ChangeEvent<HTMLSelectElement>) => setFilter({ ...filter, [k]: e.target.value });

  return (
    <div className="space-y-4">
    <Card title="Monthly Bill Generator" action={<Link href="/company" className={btnClass("plain", true)}>Logo, bank & tax</Link>}>
      {!data.sites.length ? <p className="text-muted">Add a site first.</p> : <>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_13rem_auto]">
          <Field label="Site"><Select value={site} onChange={(e) => setSiteId(e.target.value)} options={data.sites.map((s) => ({ value: s.id, label: s.name }))} /></Field>
          <Field label="Month"><Input type="month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} /></Field>
          <Link href={`/documents/invoice?site=${site}&month=${month}`} className={btnClass("primary")}><FileText size={18} /> Generate monthly bill</Link>
        </div>
        <p className="mt-3 text-sm text-muted">{fmtPeriod(month)}: all deliveries, outgoing murrum and excavator hours of this site on one invoice.</p>
      </>}
    </Card>
    <Card title="Bills / Invoices">
      {!data.bills.length ? <Empty>No bills yet. Choose a site and month above.</Empty> : <>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Field label="Billed month"><Select value={filter.month} onChange={pick("month")} options={[{ value: "", label: "All months" }, ...months.map((m) => ({ value: m, label: fmtMonth(m) }))]} /></Field>
          <Field label="Billed site"><Select value={filter.site} onChange={pick("site")} options={[{ value: "", label: "All sites" }, ...data.sites.map((s) => ({ value: s.id, label: s.name }))]} /></Field>
          <Field label="Status"><Select value={filter.status} onChange={pick("status")} options={[{ value: "", label: "All" }, "Pending", "Partial", "Paid"]} /></Field>
        </div>
        {!shown.length ? <Empty>No bills match these filters.</Empty> : (
        <Table head={["Bill", "Month", "Client", "Site", "Total", "Balance", "Status", ""]}>
          {shown.map((b) => (
            <tr key={b.id}>
              <td className="whitespace-nowrap"><span className="font-medium">{b.bill_no}</span><span className="block text-sm text-muted">{fmtDate(b.bill_date)}</span></td>
              <td className="whitespace-nowrap">{fmtMonth(monthOf(b))}</td>
              <td className="min-w-40">{data.clients.find((c) => c.id === b.client_id)?.name}</td>
              <td className="min-w-36">{data.sites.find((s) => s.id === b.site_id)?.name}</td>
              <td className="whitespace-nowrap tabular-nums">{inr(b.total)}</td>
              <td className="whitespace-nowrap tabular-nums">{inr(b.total - b.paid_amount)}</td>
              <td><Badge tone={b.status === "Paid" ? "ok" : b.status === "Partial" ? "warning" : "critical"}>{b.status}</Badge></td>
              <td><span className="flex justify-end">
                <a className={btnClass("quiet", true)} href={`/api/bills/${b.id}/pdf`} target="_blank" rel="noreferrer" aria-label={`View ${b.bill_no}`}><Eye size={17} /></a>
                <a className={btnClass("quiet", true)} href={`/api/bills/${b.id}/pdf?download`} aria-label={`Download ${b.bill_no}`}><Download size={17} /></a>
                <Link className={btnClass("quiet", true)} href={`/documents/invoice?bill=${b.id}`} aria-label={`Edit ${b.bill_no}`}><Pencil size={17} /></Link>
                {b.status !== "Paid" && <Button small kind="quiet" onClick={() => setPaying(b)} aria-label={`Record payment for ${b.bill_no}`}><IndianRupee size={17} /></Button>}
                {b.paid_amount === 0 && <Button small kind="quiet" onClick={() => setCancelling(b)} aria-label={`Cancel ${b.bill_no}`}><Trash2 size={17} /></Button>}
              </span></td>
            </tr>
          ))}
        </Table>)}
      </>}
      {data.bills.length === LIMIT && <p className="mt-3 text-sm text-muted">Showing the latest {LIMIT} bills.</p>}

      {paying && <RecordPayment client={data.clients.find((c) => c.id === paying.client_id)!} bills={data.bills.filter((b) => b.client_id === paying.client_id)} bill={paying.id} onClose={() => setPaying(null)} onSaved={() => void reload()} />}
      {cancelling && <Confirm title={`Cancel ${cancelling.bill_no}?`} label="Cancel bill" onClose={() => setCancelling(null)} body={`The bill and its PDF will be deleted. Its trips can then be billed again.`}
        onConfirm={async () => { await api(`/api/bills/${cancelling.id}`, "DELETE"); setCancelling(null); await reload(); }} />}
    </Card>
    </div>
  );
}

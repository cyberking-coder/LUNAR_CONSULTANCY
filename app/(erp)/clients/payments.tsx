"use client";
import { useState } from "react";
import { ChevronDown, Download, Eye, IndianRupee, Pencil, Trash2 } from "lucide-react";
import { api } from "@/components/hooks";
import { RecordPayment, type OpenBill } from "@/components/record-payment";
import { Badge, btnClass, Button, Confirm, Stat, Table } from "@/components/ui";
import { fmtDate, fmtMonth, inr } from "@/lib/format";
import type { Client, ClientSummary } from "@/lib/types";
import type { Row } from "./page";

const FIRST = 5;

/** Money side of one client card: what is billed, what is pending, and every payment received. */
export function Payments({ client, summary: s, bills, payments, onChange }: { client: Client; summary?: ClientSummary; bills: OpenBill[]; payments: Row[]; onChange: () => void }) {
  const [paying, setPaying] = useState<{ bill?: string; payment?: Row } | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [all, setAll] = useState(false);
  const summary = "flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-medium [&::-webkit-details-marker]:hidden";
  return (
    <div className="mt-4">
      <div className="grid gap-3 lg:grid-cols-[1fr_auto] lg:items-center">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Total Billed" value={inr(s?.total_billed ?? 0)} />
          <Stat label="Pending Balance" value={inr(s?.balance ?? 0)} />
          <Stat label="Pending Bills" value={s?.pending_bills ?? 0} />
        </dl>
        <Button kind="primary" disabled={!bills.length} onClick={() => setPaying({})}><IndianRupee size={18} /> Record Payment</Button>
      </div>
      {bills.length > 0 && <details open className="group mt-3 border-t border-line pt-1">
        <summary className={summary}>Pending Bills ({bills.length}) <ChevronDown size={18} className="text-muted group-open:rotate-180" /></summary>
        <ul className="divide-y divide-line">{bills.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
            <span className="min-w-0 flex-1 basis-52"><b className="font-medium">{b.bill_no}</b>{b.month && <span className="text-muted"> {fmtMonth(b.month.slice(0, 7))}</span>}<span className="block text-sm text-muted tabular-nums">{inr(b.total)} billed, {inr(b.total - b.paid_amount)} pending</span></span>
            <Badge tone={b.status === "Partial" ? "warning" : "critical"}>{b.status}</Badge>
            <span className="flex">
              <a className={btnClass("quiet", true)} href={`/api/bills/${b.id}/pdf`} target="_blank" rel="noreferrer" aria-label={`View ${b.bill_no}`}><Eye size={17} /></a>
              <a className={btnClass("quiet", true)} href={`/api/bills/${b.id}/pdf?download`} aria-label={`Download ${b.bill_no}`}><Download size={17} /></a>
              <Button small onClick={() => setPaying({ bill: b.id })} aria-label={`Record payment for ${b.bill_no}`}>Pay</Button>
            </span>
          </li>))}</ul>
      </details>}
      {payments.length > 0 && <details className="group mt-1 border-t border-line pt-1">
        <summary className={summary}>Payment History ({payments.length}) <ChevronDown size={18} className="text-muted group-open:rotate-180" /></summary>
        <Table head={["Date", "Amount", "Mode", "Reference", "For", ""]}>
          {payments.slice(0, all ? undefined : FIRST).map((p) => (
            <tr key={p.id}>
              <td className="whitespace-nowrap">{fmtDate(p.payment_date)}</td>
              <td className="font-medium whitespace-nowrap tabular-nums">{inr(p.amount)}</td>
              <td className="whitespace-nowrap">{p.mode === "Earlier" ? "Recorded earlier" : p.mode}</td>
              <td className="min-w-36">{p.reference_number && <span className="font-mono text-sm break-all">{p.reference_number}</span>}{p.bank_name && <span className="block text-sm text-muted">{p.bank_name}</span>}{p.mode !== "Earlier" && p.notes && <span className="block text-sm text-muted">{p.notes}</span>}</td>
              <td className="whitespace-nowrap">{p.bills?.bill_no ?? "Total balance"}</td>
              <td><span className="flex justify-end">
                <Button small kind="quiet" onClick={() => setPaying({ payment: p })} aria-label={`Edit payment of ${inr(p.amount)}`}><Pencil size={16} /></Button>
                <Button small kind="quiet" onClick={() => setDeleting(p)} aria-label={`Delete payment of ${inr(p.amount)}`}><Trash2 size={16} /></Button>
              </span></td>
            </tr>))}
        </Table>
        {payments.length > FIRST && <Button small kind="quiet" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${payments.length}`}</Button>}
      </details>}
      {paying && <RecordPayment client={client} bills={paying.payment ? withPaid(bills, paying.payment) : bills} bill={paying.bill} payment={paying.payment} onClose={() => setPaying(null)} onSaved={onChange} />}
      {deleting && <Confirm title="Delete this payment?" label="Delete payment" onClose={() => setDeleting(null)} body={`${inr(deleting.amount)} received on ${fmtDate(deleting.payment_date)} will be added back to the pending balance.`}
        onConfirm={async () => { await api(`/api/payments/${deleting.id}`, "DELETE"); setDeleting(null); onChange(); }} />}
    </div>
  );
}

/** A payment being corrected may belong to a bill that is fully paid, so it isn't in the pending list. */
const withPaid = (bills: OpenBill[], p: Row): OpenBill[] => !p.invoice_id || bills.some((b) => b.id === p.invoice_id) ? bills
  : [...bills, { id: p.invoice_id, bill_no: p.bills?.bill_no ?? "Bill", client_id: p.client_id, month: null, total: p.amount, paid_amount: p.amount, status: "Paid" }];

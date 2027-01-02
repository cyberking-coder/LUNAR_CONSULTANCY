"use client";
import { useState } from "react";
import { fmtMonth, inr, todayIst } from "@/lib/format";
import { PAYMENT_MODES, type Bill, type Payment } from "@/lib/types";
import { api } from "./hooks";
import { useToast } from "./providers";
import { Field, Form, Input, Modal, NumberInput, Select } from "./ui";

export type OpenBill = Pick<Bill, "id" | "bill_no" | "client_id" | "month" | "total" | "paid_amount" | "status">;

/** Records money received from one client, for one bill or for the whole balance. With `payment` it corrects one. */
export function RecordPayment({ client, bills, bill, payment, onClose, onSaved }: {
  client: { id: string; name: string }; bills: OpenBill[]; bill?: string; payment?: Payment; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const pending = (b: OpenBill) => b.total - b.paid_amount;
  const balance = Math.round(bills.reduce((a, b) => a + pending(b), 0) * 100) / 100;
  // What was already paid by the payment being corrected can be used again.
  const own = payment?.amount ?? 0;
  const open = bills.filter((b) => b.status !== "Paid" || b.id === payment?.invoice_id);
  const [target, setTarget] = useState(payment ? payment.invoice_id ?? "" : bill ?? open[0]?.id ?? "");
  const limitOf = (id: string) => { const b = bills.find((x) => x.id === id); return Math.round(((b ? pending(b) : balance) + (payment && (payment.invoice_id ?? "") === id ? own : 0)) * 100) / 100; };
  const [amount, setAmount] = useState(String(payment ? own : limitOf(target) || ""));
  const [mode, setMode] = useState<string>(payment && payment.mode !== "Earlier" ? payment.mode : "Cash");
  const limit = limitOf(target);
  return (
    <Modal title={payment ? "Correct payment" : "Record Payment"} open onClose={onClose}>
      <Form submit={payment ? "Save changes" : "Save payment"} onSubmit={async (f) => {
        await api(payment ? `/api/payments/${payment.id}` : "/api/payments", payment ? "PUT" : "POST", { ...Object.fromEntries(f), clientId: client.id, invoiceId: target || null, amount, mode });
        toast(`${inr(Number(amount))} saved for ${client.name}`);
        onSaved(); onClose();
      }}>
        <p className="text-muted sm:col-span-2">{client.name}</p>
        <Field label="Pending bill" wide hint={target ? undefined : "The oldest bills are paid first."}>
          <Select value={target} onChange={(e) => { setTarget(e.target.value); if (!payment) setAmount(String(limitOf(e.target.value))); }}
            options={[...open.map((b) => ({ value: b.id, label: `${b.bill_no}${b.month ? `, ${fmtMonth(b.month.slice(0, 7))}` : ""}: ${inr(pending(b))} pending` })), { value: "", label: `Total balance: ${inr(balance)}` }]} />
        </Field>
        <Field label="Amount received (₹)" hint={`Up to ${inr(limit)}`}><NumberInput required min={0.01} max={limit} value={amount} onChange={(e) => setAmount(e.target.value)} className="font-mono" /></Field>
        <Field label="Payment date"><Input type="date" name="paymentDate" required max={todayIst()} defaultValue={payment?.payment_date ?? todayIst()} /></Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium">Payment mode</legend>
          <div className="grid grid-cols-3 gap-2">{PAYMENT_MODES.map((m) => (
            <label key={m} className={`grid min-h-11 cursor-pointer place-items-center rounded border px-2 font-medium focus-within:outline-2 focus-within:outline-accent ${mode === m ? "border-accent bg-sunk" : "border-edge text-muted"}`}>
              <input type="radio" name="modeChoice" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />{m}</label>))}</div>
        </fieldset>
        {mode === "RTGS" && <Field label="RTGS / UTR number" wide><Input key="utr" name="referenceNumber" required maxLength={60} defaultValue={payment?.mode === "RTGS" ? payment.reference_number : ""} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono" /></Field>}
        {mode === "Cheque" && <>
          <Field label="Cheque number"><Input key="cheque" name="referenceNumber" required maxLength={60} defaultValue={payment?.mode === "Cheque" ? payment.reference_number : ""} inputMode="numeric" autoComplete="off" className="font-mono" /></Field>
          <Field label="Bank name (optional)"><Input name="bankName" maxLength={80} defaultValue={payment?.bank_name} /></Field>
        </>}
        <Field label="Note (optional)" wide><Input name="notes" maxLength={300} defaultValue={payment?.mode === "Earlier" ? "" : payment?.notes} /></Field>
      </Form>
    </Modal>
  );
}

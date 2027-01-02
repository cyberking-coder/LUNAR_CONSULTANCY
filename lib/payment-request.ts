import "server-only";
import { isUuid } from "./auth";
import { todayIst } from "./format";
import { PAYMENT_MODES } from "./types";

/** Checks a payment sent by the Record Payment window and turns it into a row. */
export function paymentRow(b: Record<string, unknown> | null) {
  if (!b || !isUuid(b.clientId)) return { error: "Choose a client." };
  if (b.invoiceId && !isUuid(b.invoiceId)) return { error: "Choose a bill." };
  const amount = Math.round(Number(b.amount) * 100) / 100;
  if (!(amount > 0)) return { error: "Enter the amount received." };
  const date = String(b.paymentDate ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { error: "Enter the payment date." };
  if (date > todayIst()) return { error: "The payment date can't be in the future." };
  const mode = PAYMENT_MODES.find((m) => m === b.mode);
  if (!mode) return { error: "Choose how the money was paid." };
  const text = (k: string, max: number) => String(b[k] ?? "").trim().slice(0, max);
  const reference = mode === "Cash" ? "" : text("referenceNumber", 60);
  if (mode === "RTGS" && !reference) return { error: "Enter the RTGS / UTR number." };
  if (mode === "Cheque" && !reference) return { error: "Enter the cheque number." };
  return { row: { client_id: b.clientId, invoice_id: (b.invoiceId as string) || null, amount, payment_date: date, mode, reference_number: reference, bank_name: mode === "Cheque" ? text("bankName", 80) : "", notes: text("notes", 300) } };
}

export const paymentError = (e: { code?: string; message: string }): [number, string] =>
  e.code === "23514" ? [409, "The amount is more than what is still pending. Check the amount."] : e.code === "P0001" || e.code === "23503" ? [409, e.message] : [500, e.message];

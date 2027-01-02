import "server-only";
import { isUuid } from "./auth";
import { groupItems } from "./invoice";
import type { BillItem } from "./types";

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const validDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** Checks an invoice sent by the editor and turns it into save_invoice() arguments. */
export function invoiceArgs(b: Record<string, unknown> | null) {
  if (!b || !isUuid(b.siteId)) return { error: "Choose a site." };
  const no = String(b.billNo ?? "").trim();
  if (!no || no.length > 40) return { error: "Enter an invoice number of up to 40 characters." };
  if (!validDate(b.billDate)) return { error: "Enter the invoice date." };
  const cgst = Number(b.cgstPercent), sgst = Number(b.sgstPercent);
  if (![cgst, sgst].every((v) => Number.isFinite(v) && v >= 0 && v <= 50)) return { error: "CGST and SGST must be between 0 and 50%." };
  if (!Array.isArray(b.items) || !b.items.length) return { error: "Add at least one row." };
  if (b.items.length > 3000) return { error: "An invoice can have at most 3,000 rows." };
  const items: BillItem[] = [];
  for (const [n, r] of (b.items as Record<string, unknown>[]).entries()) {
    const description = String(r?.description ?? "").trim().slice(0, 120), quantity = Number(r?.quantity), rate = Number(r?.rate);
    if (!description) return { error: `Row ${n + 1}: enter a description.` };
    if (!validDate(r.date)) return { error: `Row ${n + 1}: enter a date.` };
    if (!(quantity > 0 && quantity <= 100_000)) return { error: `Row ${n + 1}: the quantity must be more than 0.` };
    if (r.rate === "" || r.rate == null || !(rate >= 0 && rate <= 10_000_000)) return { error: `Row ${n + 1}: enter a rate.` };
    items.push({ load_id: isUuid(r.load_id) ? r.load_id : null, exc_id: isUuid(r.exc_id) ? r.exc_id : null, hour_id: isUuid(r.hour_id) ? r.hour_id : null, unit: r.unit === "HRS" ? "HRS" : "BRASS", description, date: r.date, challan_no: String(r.challan_no ?? "").trim().slice(0, 40), quantity: Math.round(quantity * 1000) / 1000, rate: Math.round(rate * 100) / 100 });
  }
  const month = typeof b.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(b.month) ? `${b.month}-01` : null;
  return { args: { p_site: b.siteId, p_no: no, p_date: b.billDate, p_month: month, p_items: groupItems(items).map((g) => g.item), p_cgst: cgst, p_sgst: sgst } };
}

export const invoiceError = (e: { code?: string; message: string }): [number, string] =>
  e.code === "23505" ? [409, "That invoice number is already used. Choose another one."]
  : e.code === "23514" ? [409, "The new total is less than the money already received on this invoice. Correct the payment on the Clients page first."]
  : e.code === "P0001" ? [409, e.message] : [500, e.message];

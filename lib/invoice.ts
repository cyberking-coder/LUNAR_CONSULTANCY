import type { BillItem } from "./types";

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** Puts rows of one material together, in the order materials first appear, and marks the first of each. */
export function groupItems<T extends Pick<BillItem, "description">>(items: T[]): { item: T; first: boolean }[] {
  const groups: T[][] = [];
  for (const i of items) {
    const g = groups.find((x) => same(x[0].description, i.description));
    if (g) g.push(i); else groups.push([i]);
  }
  return groups.flatMap((g) => g.map((item, n) => ({ item, first: n === 0 })));
}

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
export const rowAmount = (i: Pick<BillItem, "quantity" | "rate">) => round2(i.quantity * i.rate);
/** Same rounding as save_invoice() in the database, which has the final word. */
export function invoiceTotals(items: Pick<BillItem, "quantity" | "rate">[], cgstPct: number, sgstPct: number) {
  const taxable = round2(items.reduce((a, i) => a + rowAmount(i), 0));
  const cgst = round2((taxable * cgstPct) / 100), sgst = round2((taxable * sgstPct) / 100);
  return { taxable, cgst, sgst, total: round2(taxable + cgst + sgst) };
}

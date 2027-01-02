import { InvoiceEditor } from "./invoice-editor";

/** ?site=&month= for a monthly bill, ?load= for one trip, ?bill= to edit a saved invoice. */
export default async function InvoicePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? sp[k] : "");
  return <InvoiceEditor key={one("bill") || one("load") || "new"} bill={one("bill")} load={one("load")} site={one("site")} month={one("month")} />;
}

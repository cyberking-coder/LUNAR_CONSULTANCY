"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronsDown, Download, Plus, Printer, Save, Trash2 } from "lucide-react";
import { api, q, useData } from "@/components/hooks";
import { useToast } from "@/components/providers";
import { Banner, btnClass, Button, Card, Empty, Field, Input, NumberInput, PageShell, Select, Waiting } from "@/components/ui";
import { amount2, amountInWords, qty, thisMonth, todayIst } from "@/lib/format";
import { groupItems, invoiceTotals, rowAmount } from "@/lib/invoice";
import { db } from "@/lib/supabase/client";
import type { Bill, BillItem, Site } from "@/lib/types";

type Draft = {
  site: { id: string; name: string; clients: { name: string } | null }; month: string; billNo: string; billDate: string; cgstPercent: number; sgstPercent: number;
  items: BillItem[]; billed: { items: BillItem[]; bills: { id: string; bill_no: string }[] }; excavation: BillItem[]; waitingToday?: number;
};
/** `group` is the description the row is sorted under. It follows `description` once typing stops. */
type Row = Omit<BillItem, "quantity" | "rate"> & { key: number; group: string; quantity: string; rate: string };
let nextKey = 1;
const toRow = (i: BillItem): Row => ({ ...i, key: nextKey++, group: i.description, quantity: qty(i.quantity), rate: String(i.rate) });
const numbers = (r: Row) => ({ quantity: Number(r.quantity) || 0, rate: Number(r.rate) || 0 });
const sorted = (rows: Row[]) => groupItems(rows.map((r) => ({ description: r.group, r }))).map((g) => g.item.r);

export function InvoiceEditor({ bill, load, site: siteParam, month: monthParam }: { bill: string; load: string; site: string; month: string }) {
  const router = useRouter();
  const [dirty, setDirty] = useState(false);
  const fixed = !!(bill || load);
  const sites = useData("invoice-sites", () => q<Pick<Site, "id" | "name" | "status">[]>(db().from("sites").select("id, name, status").order("created_at")));
  const site = siteParam || sites.data?.find((s) => s.status === "Active")?.id || sites.data?.[0]?.id || "";
  const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : thisMonth();
  const key = bill ? `bill-${bill}` : load ? `load-${load}` : `${site}-${month}`;
  const { data, error, reload } = useData<Draft | null>(`invoice-${key}`, async () => {
    if (bill) {
      const b = await q<(Bill & { sites: Draft["site"]; clients: { name: string } }) | null>(db().from("bills").select("*, clients(name), sites(id, name)").eq("id", bill).maybeSingle());
      if (!b) throw new Error("This invoice was cancelled or doesn't exist.");
      return { site: { ...b.sites, clients: b.clients }, month: b.month?.slice(0, 7) ?? "", billNo: b.bill_no, billDate: b.bill_date, cgstPercent: b.cgst_percent, sgstPercent: b.sgst_percent, items: b.items, billed: { items: [], bills: [] }, excavation: [] };
    }
    if (!load && !site) return null;
    const d = await api<Omit<Draft, "month" | "billDate">>(`/api/bills/draft?${load ? `load=${load}` : `site=${site}&month=${month}`}`);
    return { ...d, month: load ? "" : month, billDate: todayIst() };
  });
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const go = (s: string, m: string) => {
    if (dirty && !window.confirm("Leave this invoice without saving your changes?")) return;
    setDirty(false); router.replace(`/documents/invoice?site=${s}&month=${m}`);
  };

  return (
    <PageShell title={bill ? "Edit invoice" : load ? "Bill one trip" : "Monthly bill"} wide sub={data && `${data.site.name}, ${data.site.clients?.name ?? "no client linked"}`}
      action={<Link href="/documents" className={btnClass("plain")}>All bills</Link>}>
      {!fixed && <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Field label="Site"><Select value={site} onChange={(e) => go(e.target.value, month)} options={(sites.data ?? []).map((s) => ({ value: s.id, label: s.name }))} /></Field>
        <Field label="Month"><Input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && go(site, e.target.value)} /></Field>
      </div>}
      {data ? <Editor key={key} billId={bill} draft={data} dirty={dirty} setDirty={setDirty} reload={reload} />
        : data === null && sites.data ? <Empty>Add a site first.</Empty> : <Waiting error={error ?? sites.error} retry={reload} />}
    </PageShell>
  );
}

function Editor({ billId, draft, dirty, setDirty, reload }: { billId: string; draft: Draft; dirty: boolean; setDirty: (v: boolean) => void; reload: () => Promise<void> }) {
  const router = useRouter();
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(() => sorted(draft.items.map(toRow)));
  const [billNo, setBillNo] = useState(draft.billNo);
  const [billDate, setBillDate] = useState(draft.billDate);
  const [cgst, setCgst] = useState(String(draft.cgstPercent));
  const [sgst, setSgst] = useState(String(draft.sgstPercent));
  const [withPit, setWithPit] = useState(false);
  const [busy, setBusy] = useState("");
  const change = (f: (r: Row[]) => Row[]) => { setDirty(true); setRows(f); };
  const set = (key: number, patch: Partial<Row>) => change((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const groups = groupItems(rows.map((r) => ({ description: r.group, r }))).map(({ item, first }) => ({ r: item.r, first }));
  const totals = invoiceTotals(rows.map(numbers), Number(cgst) || 0, Number(sgst) || 0);

  async function save(then: "print" | "download" | "stay") {
    // Browsers block a window that is opened after waiting, so it is opened first.
    const tab = then === "print" ? window.open("", "_blank") : null;
    setBusy(then);
    try {
      let id = billId;
      if (!billId || dirty) {
        const body = { siteId: draft.site.id, month: draft.month, billNo, billDate, cgstPercent: cgst, sgstPercent: sgst, items: rows };
        const r = await api<{ billId: string; warning?: string }>(billId ? `/api/bills/${billId}` : "/api/bills", billId ? "PUT" : "POST", body);
        id = r.billId; setDirty(false);
        if (r.warning) toast(r.warning, "error"); else toast(`${billNo} saved`);
      }
      if (tab) tab.location.href = `/api/bills/${id}/pdf?print`;
      else if (then === "print") toast("Allow pop-ups for this page to print, or use Download PDF.", "error");
      if (then === "download") { const a = document.createElement("a"); a.href = `/api/bills/${id}/pdf?download`; a.click(); }
      if (billId) await reload(); else router.replace(`/documents/invoice?bill=${id}`);
    } catch (e) { tab?.close(); toast((e as Error).message, "error"); } finally { setBusy(""); }
  }

  let sr = 0;
  return (
    <div className="space-y-4">
      {!draft.site.clients && <Banner tone="critical" action={<Link href={`/sites/${draft.site.id}`} className={btnClass("plain", true)}>Open site</Link>}>This site has no client. Link one with Edit site before billing.</Banner>}
      {draft.billed.items.length > 0 && <Banner tone="warning">{draft.billed.items.length} {draft.billed.items.length === 1 ? "challan is" : "challans are"} left out because {draft.billed.items.length === 1 ? "it is" : "they are"} already on {draft.billed.bills.map((b, i) => <span key={b.id}>{i > 0 && ", "}<Link href={`/documents/invoice?bill=${b.id}`} className="font-semibold underline">{b.bill_no}</Link></span>)}.</Banner>}
      {!!draft.waitingToday && <Banner tone="unknown">Today&apos;s excavator hours are still being counted. They can be billed from tomorrow.</Banner>}
      {rows.some((r) => !Number(r.rate)) && <Banner tone="warning">Some rows have no rate. Enter it in the table. Hourly rates for excavators are saved on the site&apos;s Excavator tab.</Banner>}
      <Card>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Invoice number"><Input value={billNo} maxLength={40} onChange={(e) => { setBillNo(e.target.value); setDirty(true); }} className="font-mono" /></Field>
          <Field label="Invoice date"><Input type="date" value={billDate} onChange={(e) => { setBillDate(e.target.value); setDirty(true); }} className="font-mono" /></Field>
        </div>
      </Card>
      <Card title="Challans" action={draft.excavation.length > 0 && <label className="flex min-h-9 items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-5 accent-[var(--accent)]" checked={withPit} onChange={(e) => {
        const on = e.target.checked, ids = new Set(draft.excavation.map((x) => x.exc_id));
        setWithPit(on); change((all) => (on ? sorted([...all, ...draft.excavation.map(toRow)]) : all.filter((r) => !r.exc_id || !ids.has(r.exc_id))));
      }} /> Add {draft.excavation.length} murrum truck trips</label>}>
        {!rows.length ? <Empty>{draft.billed.items.length ? "Every challan this month is already billed." : "No challans at this site in this month."}</Empty> : (
          <div className="-mx-4 overflow-x-auto sm:-mx-5">
            <table className="w-full min-w-[60rem] border-y border-line text-left [&_td]:border [&_td]:border-line [&_td]:p-1 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-2">
              <thead className="font-mono text-xs text-muted"><tr>{["SR. NO.", "DESCRIPTION", "DATE", "CHALLAN NO.", "QUANTITY", "RATE", "AMOUNT"].map((h) => <th key={h} className="font-semibold whitespace-nowrap">{h}</th>)}<th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody className="[&_.input]:min-h-9 [&_.input]:border-transparent [&_.input]:bg-transparent [&_.input]:px-2 [&_.input]:py-1 [&_.input:focus]:border-edge [&_.input:hover]:border-edge">
                {groups.map(({ r, first }, n) => {
                  if (first) sr++;
                  const more = first && groups[n + 1] && !groups[n + 1].first;
                  const label = `row ${n + 1}`;
                  return (
                    <tr key={r.key}>
                      <td className="w-16 text-center font-mono">{first ? sr : ""}</td>
                      <td className="min-w-48"><Input aria-label={`Description, ${label}`} value={r.description} maxLength={120} className={first ? "font-medium" : "text-muted"}
                        // The first row names the whole material group, as on the printed invoice.
                        onChange={(e) => { const v = e.target.value; change((all) => all.map((x) => (x.key === r.key || (first && x.group === r.group) ? { ...x, description: v } : x))); }}
                        onBlur={() => setRows((all) => sorted(all.map((x) => ({ ...x, group: x.description }))))} /></td>
                      <td className="w-40"><Input aria-label={`Date, ${label}`} type="date" value={r.date} onChange={(e) => set(r.key, { date: e.target.value })} className="font-mono text-sm" /></td>
                      <td className="w-36"><Input aria-label={`Challan number, ${label}`} value={r.challan_no} maxLength={40} onChange={(e) => set(r.key, { challan_no: e.target.value })} className="font-mono text-sm" /></td>
                      <td className="w-40"><span className="flex"><NumberInput aria-label={`Quantity, ${label}`} value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value })} className="text-right font-mono" /><Select aria-label={`Unit, ${label}`} value={r.unit ?? "BRASS"} onChange={(e) => set(r.key, { unit: e.target.value as BillItem["unit"] })} className="w-24! shrink-0 text-sm" options={["BRASS", "HRS"]} /></span></td>
                      <td className="w-40"><span className="flex"><NumberInput aria-label={`Rate, ${label}`} value={r.rate} onChange={(e) => set(r.key, { rate: e.target.value })} className="text-right font-mono" />
                        {more && <Button small kind="quiet" className="px-2" title="Use this rate for every row of this material" aria-label={`Use this rate for every row of ${r.group}`} onClick={() => change((all) => all.map((x) => (x.group === r.group ? { ...x, rate: r.rate } : x)))}><ChevronsDown size={16} /></Button>}</span></td>
                      <td className="w-32 pr-2! text-right font-mono tabular-nums">{amount2(rowAmount(numbers(r)))}</td>
                      <td className="w-11"><Button small kind="quiet" className="px-2" aria-label={`Delete ${label}`} onClick={() => change((all) => all.filter((x) => x.key !== r.key))}><Trash2 size={16} /></Button></td>
                    </tr>);
                })}
              </tbody>
            </table>
          </div>
        )}
        <Button small className="mt-4" onClick={() => change((all) => { const last = all[all.length - 1]; return [...all, toRow({ load_id: null, exc_id: null, unit: last?.unit, description: last?.group ?? "", date: last?.date ?? (draft.month ? `${draft.month}-01` : todayIst()), challan_no: "", quantity: 0, rate: Number(last?.rate) || 0 })]; })}><Plus size={16} /> Add row</Button>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Amount in words"><p className="font-mono text-sm">{amountInWords(totals.total)}</p></Card>
        <Card>
          <dl className="grid grid-cols-[1fr_auto] items-center gap-y-2 font-mono [&_dd]:text-right [&_dd]:tabular-nums">
            <dt className="text-sm text-muted">TOTAL TAXABLE AMOUNT</dt><dd>{amount2(totals.taxable)}</dd>
            <dt className="flex items-center gap-2 text-sm text-muted">CGST <NumberInput aria-label="CGST percent" max={50} value={cgst} onChange={(e) => { setCgst(e.target.value); setDirty(true); }} className="min-h-9 w-20! py-1 text-right" /> %</dt><dd>{amount2(totals.cgst)}</dd>
            <dt className="flex items-center gap-2 text-sm text-muted">SGST <NumberInput aria-label="SGST percent" max={50} value={sgst} onChange={(e) => { setSgst(e.target.value); setDirty(true); }} className="min-h-9 w-20! py-1 text-right" /> %</dt><dd>{amount2(totals.sgst)}</dd>
            <dt className="border-t border-line pt-3 font-semibold">GRAND TOTAL</dt><dd className="border-t border-line pt-3 text-xl font-semibold">{amount2(totals.total)}</dd>
          </dl>
        </Card>
      </div>
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap gap-2 border-t border-line bg-bg px-4 py-3">
        <Button kind="primary" className="flex-1 sm:flex-none" busy={!!busy} disabled={!rows.length || !draft.site.clients} onClick={() => void save("print")}><Printer size={18} /> {busy === "print" ? "Saving…" : "Save & Print"}</Button>
        <Button className="flex-1 sm:flex-none" busy={!!busy} disabled={!rows.length || !draft.site.clients} onClick={() => void save("download")}><Download size={18} /> Download PDF</Button>
        <Button busy={!!busy} disabled={!rows.length || !draft.site.clients || (!!billId && !dirty)} onClick={() => void save("stay")}><Save size={18} /> Save</Button>
      </div>
    </div>
  );
}

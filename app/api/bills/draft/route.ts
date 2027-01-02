import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { adminDb } from "@/lib/supabase/server";
import type { BillItem, Company, ExcavationLoad, ExcavatorDay, Load } from "@/lib/types";

const PAGE = 1000;
type Query = { range: (a: number, b: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> };
async function all<T>(make: () => Query): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data as T[]));
    if (data!.length < PAGE) return rows;
  }
}
const day = (t: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(t));

/**
 * Rows for a new invoice: ?site=<id>&month=2026-12, or ?load=<id> for a single trip.
 * Nothing is saved. Trips that are already on an invoice come back separately.
 */
export async function GET(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const query = new URL(request.url).searchParams;
  const one = query.get("load"), month = query.get("month") ?? "";
  let siteId = query.get("site");
  const db = adminDb();
  try {
    let loads: Load[], exc: ExcavationLoad[] = [], days: ExcavatorDay[] = [];
    if (one) {
      if (!isUuid(one)) return fail(404, "Load not found.");
      const { data } = await db.from("material_loads").select("*").eq("id", one).eq("company_id", p.company_id);
      if (!data?.length) return fail(404, "Load not found.");
      loads = data as Load[]; siteId = loads[0].site_id;
    } else {
      if (!isUuid(siteId)) return fail(400, "Choose a site.");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail(400, "Choose a month.");
      const mine = await db.from("sites").select("id").eq("id", siteId).eq("company_id", p.company_id).maybeSingle();
      if (!mine.data) return fail(404, "Site not found.");
      await db.rpc("sync_excavator_days", { p_site: siteId });
      const [y, m] = month.split("-").map(Number);
      const from = `${month}-01T00:00:00+05:30`, to = `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}-01T00:00:00+05:30`;
      const trips = (table: string, at: string) => () => db.from(table).select("*").eq("company_id", p.company_id).eq("site_id", siteId!).gte(at, from).lt(at, to).order(at).order("id") as unknown as Query;
      [loads, exc] = await Promise.all([all<Load>(trips("material_loads", "entry_at")), all<ExcavationLoad>(trips("excavation_loads", "exit_at"))]);
      const found = await db.from("excavator_challans").select("*, machines(hourly_rate)").eq("site_id", siteId).gt("hours_worked", 0).gte("work_date", `${month}-01`).lt("work_date", to.slice(0, 10)).order("work_date").order("machine_name");
      if (found.error) throw new Error(found.error.message);
      // Days worked before the machine had a rate are billed at today's rate.
      days = (found.data as (ExcavatorDay & { machines: { hourly_rate: number } | null })[]).map((d) => ({ ...d, hourly_rate: Number(d.hourly_rate) || Number(d.machines?.hourly_rate) || 0 }));
    }
    const [site, company, rates, next] = await Promise.all([
      db.from("sites").select("id, name, clients(name, gstin)").eq("id", siteId!).eq("company_id", p.company_id).maybeSingle(),
      db.from("company_settings").select("*").eq("id", p.company_id).maybeSingle<Company>(),
      db.from("material_rates").select("material, rate_per_brass, kind").eq("company_id", p.company_id),
      db.rpc("next_invoice_no", { p_company: p.company_id }),
    ]);
    if (!site.data) return fail(404, "Site not found.");
    const problem = company.error ?? rates.error ?? next.error;
    if (problem || !company.data) return fail(500, `${problem?.message ?? "Company Profile is missing"}. Run supabase/schema.sql again in the Supabase SQL Editor.`);
    const rate = new Map(rates.data!.map((r) => [r.material as string, Number(r.rate_per_brass)]));
    const murrum = rates.data!.find((r) => r.kind === "excavation")?.material ?? "Excavation";
    const fromLoad = (l: Load): BillItem => ({ load_id: l.bill_id ? null : l.id, exc_id: null, description: l.material, date: day(l.entry_at), challan_no: l.challan_no, quantity: Number(l.brass), rate: rate.get(l.material) ?? 0 });

    const fromDay = (d: ExcavatorDay): BillItem => ({ load_id: null, exc_id: null, hour_id: d.bill_id ? null : d.id, unit: "HRS", description: `Poclain ${d.poclain_size} (${d.attachment})`, date: d.work_date, challan_no: d.challan_no, quantity: Number(d.hours_worked), rate: Number(d.hourly_rate) });
    // Today's hours are still running, so they wait until tomorrow unless they were set by hand.
    const openDays = days.filter((d) => !d.bill_id), ready = openDays.filter((d) => d.hours_is_manual || d.work_date < day(new Date().toISOString()));

    const billedDays = days.filter((d) => d.bill_id), billed = loads.filter((l) => l.bill_id);
    const { data: bills } = billed.length + billedDays.length ? await db.from("bills").select("id, bill_no").in("id", [...new Set([...billed, ...billedDays].map((l) => l.bill_id!))]) : { data: [] };
    return NextResponse.json({
      site: site.data, billNo: next.data, cgstPercent: company.data.cgst_percent, sgstPercent: company.data.sgst_percent,
      items: [...loads.filter((l) => !l.bill_id).map(fromLoad), ...ready.map(fromDay)],
      waitingToday: openDays.length - ready.length,
      billed: { items: [...billed.map(fromLoad), ...billedDays.map(fromDay)], bills },
      excavation: exc.filter((e) => !e.bill_id).map((e): BillItem => ({ load_id: null, exc_id: e.id, description: murrum, date: day(e.exit_at), challan_no: "", quantity: Number(e.brass), rate: rate.get(murrum) ?? 0 })),
    });
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

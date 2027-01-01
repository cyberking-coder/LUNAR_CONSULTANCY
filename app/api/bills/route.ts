import { NextResponse } from "next/server";
import { fail, isUuid, requireRole } from "@/lib/auth";
import { generateBill } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Body: { siteId, loadIds?, includeExcavation? }. Without loadIds, bills every unbilled load at the site. */
export async function POST(request: Request) {
  const p = await requireRole("Admin");
  if (p instanceof NextResponse) return p;
  const b = await request.json().catch(() => null);
  if (!b || !isUuid(b.siteId)) return fail(400, "Choose a site.");
  const db = adminDb();

  const unbilled = async (table: "material_loads" | "excavation_loads") => {
    const ids: string[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from(table).select("id").eq("site_id", b.siteId).is("bill_id", null).order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      ids.push(...data.map((r) => r.id as string));
      if (data.length < 1000) return ids;
    }
  };
  try {
    const loads = Array.isArray(b.loadIds) ? b.loadIds.filter(isUuid) : b.includeMaterial === false ? [] : await unbilled("material_loads");
    const exc = b.includeExcavation ? await unbilled("excavation_loads") : [];
    const { data: billId, error } = await db.rpc("create_bill", { p_site: b.siteId, p_loads: loads, p_exc: exc });
    if (error) return fail(error.code === "P0001" ? 409 : 500, error.message);
    let warning: string | undefined;
    await generateBill(db, billId).catch((e: Error) => { warning = e.message; });
    return NextResponse.json({ ok: true, billId, warning }, { status: 201 });
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

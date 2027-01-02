import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { reportPdf } from "@/lib/pdf";
import { filePath, getIssuer, saveFile } from "@/lib/storage";
import { fmtMonth } from "@/lib/format";
import { adminDb, userDb } from "@/lib/supabase/server";

/** Body: { month: "2026-12", siteId? } */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const b = await request.json().catch(() => ({}));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month ?? "")) return fail(400, "Choose a month.");
  const db = adminDb();
  try {
    let site: { name: string; code: string } | null = null;
    if (b.siteId) {
      if (!isUuid(b.siteId)) return fail(400, "Unknown site.");
      site = (await db.from("sites").select("name, code").eq("id", b.siteId).eq("company_id", p.company_id).maybeSingle()).data;
      if (!site) return fail(404, "Site not found.");
    }
    const { data, error } = await (await userDb()).rpc("monthly_report", { p_month: `${b.month}-01`, p_site: b.siteId || null });
    if (error) throw new Error(error.message);
    const mats = await db.from("material_rates").select("material, color").eq("company_id", p.company_id);
    const colors = Object.fromEntries((mats.data ?? []).map((m) => [m.material, m.color]));
    const slug = site ? `-${site.code.replace(/[^\w-]/g, "_")}` : "";
    const path = filePath(p.company_id, "monthly-reports", `Monthly-Report-${b.month}${slug}.pdf`);
    await saveFile(db, p.company_id, "monthly-report", path, `${fmtMonth(b.month)} · ${site?.name ?? "All sites"}`, reportPdf(await getIssuer(db, p.company_id), b.month, site?.name ?? "All sites", data, colors));
    return NextResponse.json({ ok: true, path }, { status: 201 });
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

import { after, NextResponse } from "next/server";
import { fail, isUuid, requireDevice } from "@/lib/auth";
import { restampDump } from "@/lib/proof";
import { generateChallan } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** The bridge recognised the pile a truck left behind. Body: { loadId, material }. Loads set by hand or billed are left alone. */
export async function POST(request: Request) {
  const company = await requireDevice(request);
  if (company instanceof NextResponse) return company;
  const b = await request.json().catch(() => ({}));
  if (!isUuid(b.loadId) || typeof b.material !== "string") return fail(400, "Send loadId and material.");
  const db = adminDb();
  const { data, error } = await db.from("material_loads").update({ material: b.material, material_source: "camera" })
    .eq("id", b.loadId).eq("company_id", company).is("bill_id", null).neq("material_source", "manual").eq("is_override", false).select("id");
  if (error) return error.code === "23503" ? fail(400, "Unknown material.") : fail(500, error.message);
  if (!data.length) return fail(409, "This load was set by hand, billed or deleted.");
  after(() => restampDump(db, company, b.loadId).then(() => generateChallan(db, company, b.loadId)).then(() => {}, (e: Error) => console.error("Challan not saved:", e.message)));
  return NextResponse.json({ ok: true });
}

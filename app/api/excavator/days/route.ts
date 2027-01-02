import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { adminDb } from "@/lib/supabase/server";

/** Save one machine's hours for a day by hand. Body: { machineId, date, hours } */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const b = await request.json().catch(() => ({}));
  const hours = Number(b.hours);
  if (!isUuid(b.machineId)) return fail(400, "Choose an excavator.");
  if (typeof b.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || Number.isNaN(Date.parse(b.date))) return fail(400, "Enter a date.");
  if (!(hours > 0 && hours <= 24)) return fail(400, "Hours must be more than 0 and at most 24.");
  const db = adminDb();
  const { data: m } = await db.from("machines").select("*").eq("id", b.machineId).eq("company_id", p.company_id).maybeSingle();
  if (!m) return fail(404, "Excavator not found.");
  const row = { hours_worked: Math.round(hours * 100) / 100, hours_is_manual: true };
  const old = await db.from("excavator_challans").update(row).eq("machine_id", m.id).eq("work_date", b.date).is("bill_id", null).select("id");
  if (old.error) return fail(500, old.error.message);
  if (old.data.length) return NextResponse.json({ ok: true });
  const { error } = await db.from("excavator_challans").insert({ ...row, site_id: m.site_id, machine_id: m.id, work_date: b.date, machine_name: m.name, operator: m.operator, poclain_size: m.poclain_size, attachment: m.attachment, hourly_rate: m.hourly_rate });
  if (error) return error.code === "23505" ? fail(409, "That day is already on an invoice. Change the invoice instead.") : fail(500, error.message);
  return NextResponse.json({ ok: true }, { status: 201 });
}

import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { adminDb } from "@/lib/supabase/server";

/** Set a day's hours by hand, or { auto: true } to follow the timer again. Billed days are locked. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  const b = await request.json().catch(() => ({}));
  if (!isUuid(id)) return fail(404, "Excavator challan not found.");
  const hours = Number(b.hours);
  if (!b.auto && !(b.hours !== "" && b.hours != null && hours >= 0 && hours <= 24)) return fail(400, "Hours must be between 0 and 24.");
  const db = adminDb();
  const { data, error } = await db.from("excavator_challans").update(b.auto ? { hours_is_manual: false } : { hours_worked: Math.round(hours * 100) / 100, hours_is_manual: true })
    .eq("id", id).eq("company_id", p.company_id).is("bill_id", null).select("site_id");
  if (error) return fail(500, error.message);
  if (!data.length) return fail(409, "This day is already on an invoice (or was deleted), so its hours can't be changed here.");
  if (b.auto) await db.rpc("sync_excavator_days", { p_site: data[0].site_id });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Excavator challan not found.");
  // A day the timer recorded would come straight back, so only hand-made days are deleted; others can be set to 0 hours.
  const { data, error } = await adminDb().from("excavator_challans").delete().eq("id", id).eq("company_id", p.company_id).is("bill_id", null).eq("hours_is_manual", true).select("id");
  if (error) return fail(500, error.message);
  return data.length ? NextResponse.json({ ok: true }) : fail(409, "This day is on an invoice or comes from the timer. Set its hours to 0 instead.");
}

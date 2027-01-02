import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { gpsToken, LINK_ID } from "@/lib/gps";
import { adminDb } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/** Body: { replace? }. Link that makes a phone this truck's GPS. The same link is returned until the phone is disconnected. */
export async function POST(request: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Vehicle not found.");
  const db = adminDb();
  const { data } = await db.from("vehicles").select("tracker_device_id").eq("id", id).eq("company_id", p.company_id).maybeSingle();
  if (!data) return fail(404, "Vehicle not found.");
  let tracker = data.tracker_device_id as string;
  if (!tracker.startsWith(LINK_ID)) {
    const { replace } = (await request.json().catch(() => ({}))) as { replace?: boolean };
    if (tracker && !tracker.startsWith("PHONE-") && replace !== true) return fail(409, `GPS device ${tracker} is fitted in this truck.`);
    tracker = LINK_ID + randomBytes(6).toString("hex").toUpperCase();
    const { error } = await db.from("vehicles").update({ tracker_device_id: tracker }).eq("id", id).eq("company_id", p.company_id);
    if (error) return fail(500, error.message);
  }
  return NextResponse.json({ path: `/gps/${gpsToken(id, tracker)}` });
}

/** Disconnects the phone or device. Its link stops working at once. */
export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Vehicle not found.");
  const { data, error } = await adminDb().from("vehicles").update({ tracker_device_id: "" }).eq("id", id).eq("company_id", p.company_id).select("id");
  if (error) return fail(500, error.message);
  return data.length ? NextResponse.json({ ok: true }) : fail(404, "Vehicle not found.");
}

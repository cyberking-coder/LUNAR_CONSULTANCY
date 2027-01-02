import { NextResponse } from "next/server";
import { fail, requireDevice, requireUser } from "@/lib/auth";
import { savePing } from "@/lib/gps";
import { adminDb } from "@/lib/supabase/server";

/**
 * Body: { vehicleId, lat, lng, speedKmh?, accuracy? } from a signed-in phone,
 * or { deviceId, lat, lng, ... } with x-api-key from a GPS device paired with a truck.
 */
export async function POST(request: Request) {
  const device = request.headers.has("x-api-key");
  const who = device ? await requireDevice(request) : await requireUser();
  if (who instanceof NextResponse) return who;
  const company = typeof who === "number" ? who : who.company_id;
  const b = await request.json().catch(() => null);
  let vehicleId = b?.vehicleId;
  if (device && typeof b?.deviceId === "string" && b.deviceId.trim()) {
    const { data } = await adminDb().from("vehicles").select("id").eq("company_id", company).eq("tracker_device_id", b.deviceId.trim()).maybeSingle();
    if (!data) return fail(404, "No vehicle has this Tracker Device ID.");
    vehicleId = data.id;
  }
  const problem = await savePing(company, vehicleId, b);
  return problem ? fail(...problem) : NextResponse.json({ ok: true });
}

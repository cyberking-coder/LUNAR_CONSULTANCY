import { NextResponse } from "next/server";
import { fail, isUuid, requireDevice, requireUser } from "@/lib/auth";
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
  if (device && b && typeof b.deviceId === "string" && b.deviceId.trim()) {
    const { data } = await adminDb().from("vehicles").select("id").eq("company_id", company).eq("tracker_device_id", b.deviceId.trim()).maybeSingle();
    if (!data) return fail(404, "No vehicle has this Tracker Device ID.");
    b.vehicleId = data.id;
  }
  const ok = b && isUuid(b.vehicleId) && Number.isFinite(b.lat) && Math.abs(b.lat) <= 90 && Number.isFinite(b.lng) && Math.abs(b.lng) <= 180;
  if (!ok) return fail(400, "Send vehicleId, lat and lng.");
  const { error } = await adminDb().rpc("record_ping", {
    p_company: company, p_vehicle: b.vehicleId, p_lat: b.lat, p_lng: b.lng,
    p_speed: Math.min(200, Math.max(0, Number(b.speedKmh) || 0)),
    p_accuracy: Number.isFinite(b.accuracy) ? Math.min(999999, Math.max(0, b.accuracy)) : null,
  });
  if (error) return error.code === "23503" ? fail(404, "Vehicle not found.") : fail(500, error.message);
  return NextResponse.json({ ok: true });
}

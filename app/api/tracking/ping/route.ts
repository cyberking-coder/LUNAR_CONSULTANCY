import { NextResponse } from "next/server";
import { fail, isUuid, requireRole } from "@/lib/auth";
import { adminDb } from "@/lib/supabase/server";

/** Body: { vehicleId, lat, lng, speedKmh?, accuracy? } */
export async function POST(request: Request) {
  const p = await requireRole("Admin", "Site Manager", "Operator");
  if (p instanceof NextResponse) return p;
  const b = await request.json().catch(() => null);
  const ok = b && isUuid(b.vehicleId) && Number.isFinite(b.lat) && Math.abs(b.lat) <= 90 && Number.isFinite(b.lng) && Math.abs(b.lng) <= 180;
  if (!ok) return fail(400, "Send vehicleId, lat and lng.");
  const { error } = await adminDb().rpc("record_ping", {
    p_vehicle: b.vehicleId, p_lat: b.lat, p_lng: b.lng,
    p_speed: Math.min(200, Math.max(0, Number(b.speedKmh) || 0)),
    p_accuracy: Number.isFinite(b.accuracy) ? Math.min(999999, Math.max(0, b.accuracy)) : null,
  });
  if (error) return error.code === "23503" ? fail(404, "Vehicle not found.") : fail(500, error.message);
  return NextResponse.json({ ok: true });
}

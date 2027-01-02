import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { adminDb } from "@/lib/supabase/server";
import { isUuid } from "./auth";

/** Trucks connected by link have a tracker ID that starts with this. A new ID makes every older link stop working. */
export const LINK_ID = "LINK-";
const sign = (vehicleId: string, trackerId: string) => createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!).update(`gps:${vehicleId}:${trackerId}`).digest("base64url");
export const gpsToken = (vehicleId: string, trackerId: string) => `${vehicleId}.${sign(vehicleId, trackerId)}`;

/** The truck a phone link belongs to, or null if the link is wrong or was disconnected. It allows sending this truck's position, nothing else. */
export async function vehicleOfToken(token: string) {
  const [id, mac] = token.split(".");
  if (!isUuid(id) || !mac) return null;
  const { data } = await adminDb().from("vehicles").select("id, plate, company_id, tracker_device_id").eq("id", id).maybeSingle();
  if (!data?.tracker_device_id.startsWith(LINK_ID)) return null;
  const want = Buffer.from(sign(data.id, data.tracker_device_id)), got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got) ? (data as { id: string; plate: string; company_id: number }) : null;
}

/** Saves one position. Returns [status, message] when it can't. */
export async function savePing(company: number, vehicleId: unknown, b: Record<string, unknown> | null): Promise<[number, string] | null> {
  const lat = b?.lat as number, lng = b?.lng as number, accuracy = b?.accuracy as number;
  if (!isUuid(vehicleId) || !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) return [400, "Send vehicleId, lat and lng."];
  const { error } = await adminDb().rpc("record_ping", {
    p_company: company, p_vehicle: vehicleId, p_lat: lat, p_lng: lng,
    p_speed: Math.min(200, Math.max(0, Number(b!.speedKmh) || 0)),
    p_accuracy: Number.isFinite(accuracy) ? Math.min(999999, Math.max(0, accuracy)) : null,
  });
  return !error ? null : error.code === "23503" ? [404, "Vehicle not found."] : [500, error.message];
}

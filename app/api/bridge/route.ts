import { NextResponse } from "next/server";
import { fail, isUuid, requireDevice } from "@/lib/auth";
import { adminDb } from "@/lib/supabase/server";

/** What the camera bridge should watch: this company's active sites that have a saved camera. */
export async function GET(request: Request) {
  const company = await requireDevice(request);
  if (company instanceof NextResponse) return company;
  const db = adminDb();
  const [sites, samples] = await Promise.all([
    db.from("sites").select("id, name, code, site_type, camera_id, camera_label, camera_stream_url").eq("company_id", company).eq("status", "Active").neq("camera_stream_url", "").order("created_at"),
    db.from("material_samples").select("material, features").eq("company_id", company),
  ]);
  const error = sites.error ?? samples.error;
  return error ? fail(500, error.message) : NextResponse.json({ sites: sites.data, samples: samples.data });
}

/** Heartbeat. Body: { online: [siteId, ...] }, the cameras that are sending a picture right now. */
export async function POST(request: Request) {
  const company = await requireDevice(request);
  if (company instanceof NextResponse) return company;
  const b = await request.json().catch(() => ({}));
  if (!Array.isArray(b.online) || b.online.length > 200 || !b.online.every(isUuid)) return fail(400, "online must be a list of site ids.");
  if (b.online.length) {
    const { error } = await adminDb().from("sites").update({ camera_seen_at: new Date().toISOString() }).eq("company_id", company).in("id", b.online);
    if (error) return fail(500, error.message);
  }
  return NextResponse.json({ ok: true });
}

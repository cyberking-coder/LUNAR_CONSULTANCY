import { NextResponse } from "next/server";
import { fail, isUuid, requireDevice } from "@/lib/auth";
import { adminDb } from "@/lib/supabase/server";

const STATE = { WORKING: "Working", IDLE: "Idle", OFF: "Off" } as const;

/** Called by the camera bridge when an excavator starts or stops. Body: { siteId, state: "WORKING" | "IDLE" | "OFF" } */
export async function POST(request: Request) {
  const company = await requireDevice(request);
  if (company instanceof NextResponse) return company;
  const b = await request.json().catch(() => ({}));
  const state = STATE[String(b.state).toUpperCase() as keyof typeof STATE];
  if (!isUuid(b.siteId) || !state) return fail(400, "Send siteId and state: WORKING, IDLE or OFF.");
  const db = adminDb();
  const { data: machines, error } = await db.from("machines").select("id, sites!inner(site_type, status)").eq("site_id", b.siteId).eq("company_id", company).order("name").limit(1);
  if (error) return fail(500, error.message);
  const site = machines[0]?.sites as unknown as { site_type: string; status: string } | undefined;
  if (!site) return fail(404, "No excavator at this site.");
  if (site.site_type === "Material Supply Only" || site.status !== "Active") return fail(422, "This site has no active excavation work.");
  const seen = await db.from("sites").update({ camera_seen_at: new Date().toISOString() }).eq("id", b.siteId);
  const set = seen.error ? seen : await db.rpc("set_machine_state", { p_machine: machines[0].id, p_state: state, p_source: "camera" });
  return set.error ? fail(500, set.error.message) : NextResponse.json({ ok: true, state });
}

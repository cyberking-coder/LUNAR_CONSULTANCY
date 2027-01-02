import { after, NextResponse } from "next/server";
import { fail, isUuid, requireDevice, requireUser } from "@/lib/auth";
import { findSite, normalizePlate } from "@/lib/domain";
import { readPhoto, saveDump, saveEntry, saveUnregistered, takenAt } from "@/lib/proof";
import { generateChallan } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";
import type { Load } from "@/lib/types";

/**
 * Gate scan. Called by the phone-camera bridge (x-api-key) or by a signed-in user.
 * Body: { plateNumber, materialType?, siteId?, site?, cameraId?, confidence?,
 *         entrySnapshotBase64?, dumpSnapshotBase64?, ageSeconds? }
 * `site` is a name or code ("Site A"); without it the camera ID decides the site.
 * The dump photo is usually sent a little later: PATCH /api/material-logs/<loadId>/dump-proof.
 * ageSeconds: how long ago the plate was read. snapshotBase64, the older name of the entry photo, still works.
 * A plate that isn't in Vehicle Details answers 422 with a scanId and raises a pop-up in the ERP.
 * Signed-in users may also send { brass, source, entryAt }. entryAt is for a truck that was missed earlier, up to 62 days back.
 */
export async function POST(request: Request) {
  const key = request.headers.get("x-api-key");
  let userId: string | null = null, company: number, demo = false;
  if (key !== null) {
    const c = await requireDevice(request);
    if (c instanceof NextResponse) return c;
    company = c;
  } else {
    const p = await requireUser();
    if (p instanceof NextResponse) return p;
    userId = p.id; company = p.company_id; demo = p.is_demo;
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail(400, "Send a JSON body.");
  const plate = typeof body.plateNumber === "string" ? normalizePlate(body.plateNumber) : null;
  if (!plate) return fail(400, "plateNumber is not a valid number plate. Example: MH 12 CT 0705", { code: "BAD_PLATE" });
  const material = body.materialType || null;
  if (material !== null && typeof material !== "string") return fail(400, "materialType must be text.");
  if (body.siteId && !isUuid(body.siteId)) return fail(400, "siteId is not valid.");
  const confidence = typeof body.confidence === "number" && body.confidence >= 0 && body.confidence <= 1 ? body.confidence : null;
  const brass = userId && Number(body.brass) > 0 && Number(body.brass) <= 50 ? Number(body.brass) : null;

  const entry = readPhoto(body.entrySnapshotBase64 ?? body.snapshotBase64, "entrySnapshotBase64"), dump = readPhoto(body.dumpSnapshotBase64, "dumpSnapshotBase64");
  if (typeof entry === "string") return fail(400, entry);
  if (typeof dump === "string") return fail(400, dump);
  let at = takenAt(body.ageSeconds);
  if (userId && body.entryAt) {
    const t = Date.parse(String(body.entryAt));
    if (!(t <= Date.now() + 60_000 && t > Date.now() - 62 * 86_400_000)) return fail(400, "The entry time must be in the last 62 days.");
    at = new Date(Math.min(t, Date.now())).toISOString();
  }

  const db = adminDb();
  if (material) {
    const list = await db.from("material_rates").select("material").eq("company_id", company).eq("kind", "supply").eq("active", true);
    if (list.error) return fail(500, list.error.message);
    const names = list.data.map((m) => m.material as string);
    if (!names.includes(material)) return fail(400, `materialType must be one of: ${names.join(", ")}`);
  }
  let siteId: string | null = body.siteId || null;
  if (!siteId && typeof body.site === "string" && body.site.trim()) {
    const { data: sites, error } = await db.from("sites").select("id, name, code").eq("company_id", company);
    if (error) return fail(500, error.message);
    siteId = findSite(sites, body.site)?.id ?? null;
    if (!siteId) return fail(422, `No single site matches "${body.site}". Sites: ${sites.map((s) => s.name).join(", ")}`, { code: "UNKNOWN_SITE" });
  }
  const auto = !!userId && body.source === "auto-camera";
  const { data: result, error } = await db.rpc("record_gate_scan", {
    p_company: company, p_plate: plate, p_material: material, p_site: siteId,
    p_camera: typeof body.cameraId === "string" && body.cameraId ? body.cameraId.slice(0, 60) : null,
    p_confidence: confidence, p_brass: brass, p_user: userId,
    p_source: !userId ? "anpr" : auto ? "auto-camera" : body.source === "gate-camera" ? "gate-camera" : "simulator",
    p_by_camera: auto, p_at: at,
    p_bypass: demo && !auto, // only the live demo may repeat a truck straight away
  });
  if (error) return fail(500, error.message);

  switch (result.status) {
    case "duplicate":
      return fail(409, `${plate} was already scanned. Try again in ${result.retry_after}s.`, { code: "DUPLICATE", plateNumber: plate, retryAfter: result.retry_after });
    case "unknown_vehicle":
      // The office gets a pop-up with this photo. The dump photo can be sent to the same scanId.
      try {
        if (entry && !result.repeat) await saveUnregistered(db, company, result.scan_id, "entry", entry);
        if (dump && !result.repeat) await saveUnregistered(db, company, result.scan_id, "dump", dump, new Date().toISOString());
      } catch (e) { console.error("Unregistered truck:", (e as Error).message); }
      return fail(422, `${plate} is not in Vehicle Details. Add or ignore it in the ERP.`, { code: "UNKNOWN_VEHICLE", plateNumber: plate, scanId: result.scan_id });
    case "unknown_camera":
      return fail(422, `Camera "${body.cameraId}" is not linked to any site.`, { code: "UNKNOWN_CAMERA" });
    case "camera_mismatch":
      return fail(422, `Camera "${body.cameraId}" belongs to a different site. Check the camera ID in that site's settings.`, { code: "CAMERA_MISMATCH" });
    case "excavation_site":
      return fail(422, "This site is Excavation Only, so no material is received there. Change its type with Edit site.", { code: "EXCAVATION_SITE" });
    case "no_active_site":
      return fail(422, "This site is not Active, so its gate is closed. Change its status under Ongoing Sites.", { code: "NO_ACTIVE_SITE" });
  }

  // The load is saved. A file problem from here on is a warning, not a failed scan.
  const load = result.load as Load;
  const warnings: string[] = [];
  try {
    if (entry) await saveEntry(db, company, load, entry);
    if (dump) await saveDump(db, company, load, dump, new Date().toISOString());
  } catch (e) { warnings.push((e as Error).message); }
  // The challan is filed in the background. Opening it prints it again, so a failure here loses nothing.
  after(() => generateChallan(db, company, load.id).then(() => {}, (e: Error) => console.error("Challan not saved:", e.message)));
  return NextResponse.json({ ok: true, loadId: load.id, challanNo: load.challan_no, plateNumber: load.plate, material: load.material, brass: load.brass, siteId: load.site_id, entryAt: load.entry_at, warnings }, { status: 201 });
}

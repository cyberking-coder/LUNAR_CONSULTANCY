import { after, NextResponse } from "next/server";
import { fail, isUuid, requireDevice, requireUser } from "@/lib/auth";
import { adoptPhotos, readPhoto, restampDump, saveDump, saveUnregistered, takenAt } from "@/lib/proof";
import { generateChallan } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";
import type { Load, UnregisteredScan } from "@/lib/types";

/**
 * Second photo of a delivery, taken once the truck has dumped.
 * Body: { dumpSnapshotBase64, ageSeconds?, materialType? }, from a signed-in user or a device with x-api-key.
 * The id is the load's, or the scanId of a truck still waiting for "Add Vehicle": its photo is kept and moves to the load later.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const device = request.headers.has("x-api-key");
  const who = device ? await requireDevice(request) : await requireUser();
  if (who instanceof NextResponse) return who;
  const company = typeof who === "number" ? who : who.company_id;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Load not found.");
  const b = await request.json().catch(() => null);
  const photo = readPhoto(b?.dumpSnapshotBase64 ?? b?.snapshotBase64, "dumpSnapshotBase64");
  if (typeof photo === "string") return fail(400, photo);
  if (!photo) return fail(400, "Send dumpSnapshotBase64.");
  const at = takenAt(b.ageSeconds), db = adminDb();
  const material = typeof b.materialType === "string" && b.materialType ? (b.materialType as string) : null;
  if (material) {
    const { data } = await db.from("material_rates").select("material").eq("company_id", company).eq("material", material).eq("kind", "supply").maybeSingle();
    if (!data) return fail(400, "Unknown materialType.");
  }

  try {
    const find = (loadId: string) => db.from("material_loads").select("*").eq("id", loadId).eq("company_id", company).maybeSingle<Load>();
    let { data: load } = await find(id);
    if (!load) {
      const { data: u } = await db.from("unregistered_scans").select("*").eq("id", id).eq("company_id", company).maybeSingle<UnregisteredScan>();
      if (!u) return fail(404, "Load not found.");
      if (u.status === "ignored") return fail(410, "This truck was ignored, so no photo is needed.", { code: "IGNORED" });
      if (u.status === "pending") {
        if (u.dump_snapshot_url) return fail(409, "This delivery already has its dump photo.", { code: "HAS_PHOTO" });
        if (material) await db.from("unregistered_scans").update({ material }).eq("id", id).eq("status", "pending");
        await saveUnregistered(db, company, id, "dump", photo, at);
        // "Add Vehicle" may have been pressed while this was being saved.
        const { data: now } = await db.from("unregistered_scans").select("load_id").eq("id", id).maybeSingle();
        if (now?.load_id) await adoptPhotos(db, company, id, now.load_id);
        return NextResponse.json({ ok: true, pending: true });
      }
      load = u.load_id ? (await find(u.load_id)).data : null;
      if (!load) return fail(404, "Load not found.");
    }
    if (load.dump_snapshot_url) return fail(409, "This delivery already has its dump photo.", { code: "HAS_PHOTO" });
    const loadId = load.id;
    if (material && material !== load.material) {
      // Same rule as the camera's pile recognition: never over a choice made by hand, never after billing.
      const { data } = await db.from("material_loads").update({ material, material_source: "camera" })
        .eq("id", loadId).is("bill_id", null).neq("material_source", "manual").eq("is_override", false).select("*").maybeSingle<Load>();
      if (data) load = data;
    }
    await saveDump(db, company, load, photo, at);
    after(async () => {
      try {
        await restampDump(db, company, loadId); // in case the material was changed while the photo was being saved
        await generateChallan(db, company, loadId);
      } catch (e) { console.error("Challan not saved:", (e as Error).message); }
    });
    return NextResponse.json({ ok: true, loadId, challanNo: load.challan_no, material: load.material, dumpAt: at });
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

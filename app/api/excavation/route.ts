import { after, NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { normalizePlate } from "@/lib/domain";
import { readPhoto, saveExcavationPhoto, takenAt } from "@/lib/proof";
import { generateExcavationChallan } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";
import type { ExcavationLoad } from "@/lib/types";

/**
 * One truck of murrum leaving a site. Makes its challan (CH-EX-00001).
 * Body: { siteId, machineId?, plateNumber, brass?, loadingSnapshotBase64?, loadingAgeSeconds?, exitSnapshotBase64?, exitAgeSeconds? }
 * Without brass, the truck's capacity from Vehicle Details is used.
 */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const b = await request.json().catch(() => null);
  const plate = typeof b?.plateNumber === "string" ? normalizePlate(b.plateNumber) : null;
  if (!plate) return fail(400, "Enter a full number plate, for example MH 12 CT 0705.");
  if (!isUuid(b.siteId) || (b.machineId && !isUuid(b.machineId))) return fail(400, "Choose a site.");
  const loading = readPhoto(b.loadingSnapshotBase64, "The loading photo"), exit = readPhoto(b.exitSnapshotBase64, "The exit photo");
  if (typeof loading === "string") return fail(400, loading);
  if (typeof exit === "string") return fail(400, exit);
  const db = adminDb();
  const [site, vehicle, machine] = await Promise.all([
    db.from("sites").select("site_type, status").eq("id", b.siteId).eq("company_id", p.company_id).maybeSingle(),
    db.from("vehicles").select("plate, capacity_brass").eq("company_id", p.company_id).eq("plate_key", plate.replace(/ /g, "")).maybeSingle(),
    b.machineId ? db.from("machines").select("id").eq("id", b.machineId).eq("site_id", b.siteId).maybeSingle() : null,
  ]);
  if (!site.data) return fail(404, "Site not found.");
  if (site.data.site_type === "Material Supply Only") return fail(409, "No excavation is done at this site. Change its type with Edit site.");
  if (site.data.status !== "Active") return fail(409, "This site is not Active. Change its status with Edit site.");
  if (b.machineId && !machine?.data) return fail(404, "Excavator not found.");
  const brass = Number(b.brass) || Number(vehicle.data?.capacity_brass) || 0;
  if (!(brass > 0 && brass <= 50)) return fail(400, "Enter how many brass this truck carries.");
  const { data: trip, error } = await db.from("excavation_loads").insert({ site_id: b.siteId, machine_id: b.machineId || null, plate: vehicle.data?.plate ?? plate, brass }).select("*").single<ExcavationLoad>();
  if (error) return fail(500, error.message);
  // The trip is saved. A photo problem from here on is a warning.
  const warnings: string[] = [];
  for (const [kind, photo, age] of [["loading", loading, b.loadingAgeSeconds], ["exit", exit, b.exitAgeSeconds]] as const) {
    if (photo) await saveExcavationPhoto(db, p.company_id, trip, kind, photo, takenAt(age)).catch((e: Error) => warnings.push(e.message));
  }
  after(() => generateExcavationChallan(db, p.company_id, trip.id).then(() => {}, (e: Error) => console.error("Challan not saved:", e.message)));
  return NextResponse.json({ ok: true, id: trip.id, challanNo: trip.challan_no, warnings }, { status: 201 });
}

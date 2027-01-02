import { after, NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { normalizePlate } from "@/lib/domain";
import { readPhoto, saveExcavationPhoto, takenAt } from "@/lib/proof";
import { generateExcavationChallan, removeFiles } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";
import type { ExcavationLoad } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

/** Add a photo, or correct the plate or quantity while the trip isn't billed. Body: { photo?: "loading" | "exit", snapshotBase64?, ageSeconds?, plateNumber?, brass? } */
export async function PATCH(request: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  const b = await request.json().catch(() => ({}));
  if (!isUuid(id)) return fail(404, "Trip not found.");
  const db = adminDb();
  const { data: trip } = await db.from("excavation_loads").select("*").eq("id", id).eq("company_id", p.company_id).maybeSingle<ExcavationLoad>();
  if (!trip) return fail(404, "Trip not found.");
  const patch: { plate?: string; brass?: number } = {};
  if (b.plateNumber !== undefined) {
    const plate = normalizePlate(String(b.plateNumber));
    if (!plate) return fail(400, "Enter a full number plate, for example MH 12 CT 0705.");
    patch.plate = plate;
  }
  if (b.brass !== undefined) {
    if (!(Number(b.brass) > 0 && Number(b.brass) <= 50)) return fail(400, "Brass must be between 0 and 50.");
    patch.brass = Number(b.brass);
  }
  if (Object.keys(patch).length) {
    const { data, error } = await db.from("excavation_loads").update(patch).eq("id", id).is("bill_id", null).select("id");
    if (error) return fail(500, error.message);
    if (!data.length) return fail(409, "This trip is already billed, so it can't be changed.");
  }
  if (b.photo !== undefined) {
    if (b.photo !== "loading" && b.photo !== "exit") return fail(400, "photo must be loading or exit.");
    const photo = readPhoto(b.snapshotBase64, "The photo");
    if (!photo || typeof photo === "string") return fail(400, photo || "Choose a photo.");
    try { await saveExcavationPhoto(db, p.company_id, { ...trip, ...patch }, b.photo, photo, takenAt(b.ageSeconds)); } catch (e) { return fail(500, (e as Error).message); }
  }
  after(() => generateExcavationChallan(db, p.company_id, id).then(() => {}, (e: Error) => console.error("Challan not saved:", e.message)));
  return NextResponse.json({ ok: true });
}

/** Remove a trip counted by mistake. Unbilled trips only. */
export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Trip not found.");
  const db = adminDb();
  const { data, error } = await db.from("excavation_loads").delete().eq("id", id).eq("company_id", p.company_id).is("bill_id", null).select("challan_path, loading_snapshot_url, exit_snapshot_url");
  if (error) return fail(500, error.message);
  if (!data.length) return fail(409, "This trip is already billed, so it can't be deleted.");
  const paths = Object.values(data[0]).filter(Boolean) as string[];
  if (paths.length) await removeFiles(db, paths);
  return NextResponse.json({ ok: true });
}

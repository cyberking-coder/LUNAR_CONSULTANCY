import { NextResponse } from "next/server";
import { fail, isUuid, requireRole } from "@/lib/auth";
import { BUCKET, generateChallan } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/** Manual override of material / quantity. Reprints the challan. Billed loads are locked. */
export async function PATCH(request: Request, { params }: Ctx) {
  const p = await requireRole("Admin", "Site Manager");
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  const b = await request.json().catch(() => ({}));
  if (!isUuid(id)) return fail(404, "Load not found.");
  const patch: Record<string, unknown> = { is_override: true };
  if (b.material !== undefined) {
    if (typeof b.material !== "string") return fail(400, "Unknown material.");
    patch.material = b.material;
    patch.material_source = "manual";
  }
  if (b.brass !== undefined) {
    if (!(Number(b.brass) > 0 && Number(b.brass) <= 50)) return fail(400, "Brass must be between 0 and 50.");
    patch.brass = Number(b.brass);
  }
  const db = adminDb();
  const { data, error } = await db.from("material_loads").update(patch).eq("id", id).is("bill_id", null).select("id");
  if (error) return error.code === "23503" ? fail(400, "Unknown material.") : fail(500, error.message);
  if (!data.length) return fail(409, "This load is already billed (or was deleted), so it can't be changed.");
  try {
    await generateChallan(db, id);
  } catch (e) {
    return NextResponse.json({ ok: true, warnings: [(e as Error).message] });
  }
  return NextResponse.json({ ok: true, warnings: [] });
}

/** Remove a wrong scan. Unbilled loads only. */
export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireRole("Admin");
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Load not found.");
  const db = adminDb();
  const { data, error } = await db.from("material_loads").delete().eq("id", id).is("bill_id", null).select("challan_path, snapshot_path");
  if (error) return fail(500, error.message);
  if (!data.length) return fail(409, "This load is already billed, so it can't be deleted.");
  const paths = [data[0].challan_path, data[0].snapshot_path].filter(Boolean) as string[];
  if (paths.length) {
    await db.storage.from(BUCKET).remove(paths);
    await db.from("documents").delete().in("path", paths);
  }
  return NextResponse.json({ ok: true });
}

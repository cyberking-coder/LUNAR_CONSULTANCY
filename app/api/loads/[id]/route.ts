import { after, NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { restampDump } from "@/lib/proof";
import { generateChallan, removeFiles } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/** Manual override of material / quantity. Reprints the challan. Billed loads are locked. */
export async function PATCH(request: Request, { params }: Ctx) {
  const p = await requireUser();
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
  const { data, error } = await db.from("material_loads").update(patch).eq("id", id).eq("company_id", p.company_id).is("bill_id", null).select("id");
  if (error) return error.code === "23503" ? fail(400, "Unknown material.") : fail(500, error.message);
  if (!data.length) return fail(409, "This load is already billed (or was deleted), so it can't be changed.");
  after(() => restampDump(db, p.company_id, id).then(() => generateChallan(db, p.company_id, id)).then(() => {}, (e: Error) => console.error("Challan not saved:", e.message)));
  return NextResponse.json({ ok: true });
}

/** Remove a wrong scan. Unbilled loads only. */
export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Load not found.");
  const db = adminDb();
  const { data, error } = await db.from("material_loads").delete().eq("id", id).eq("company_id", p.company_id).is("bill_id", null).select("challan_path, snapshot_path, entry_snapshot_url, dump_snapshot_url");
  if (error) return fail(500, error.message);
  if (!data.length) return fail(409, "This load is already billed, so it can't be deleted.");
  const paths = [...new Set(Object.values(data[0]).filter(Boolean))] as string[];
  if (paths.length) await removeFiles(db, paths);
  return NextResponse.json({ ok: true });
}

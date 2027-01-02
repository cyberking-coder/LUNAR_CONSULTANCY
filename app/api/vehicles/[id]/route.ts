import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { BUCKET } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Deletes a truck together with its certificate files. Loads, challans and bills stay. */
export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Vehicle not found.");
  const db = adminDb();
  const docs = await db.from("vehicle_documents").select("file_path").eq("vehicle_id", id).eq("company_id", p.company_id);
  const { data, error } = await db.from("vehicles").delete().eq("id", id).eq("company_id", p.company_id).select("id");
  if (error) return fail(500, error.message);
  if (!data.length) return fail(404, "This vehicle was already deleted.");
  const files = (docs.data ?? []).map((d) => d.file_path as string);
  if (files.length) await db.storage.from(BUCKET).remove(files);
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { fail, isUuid, requireRole } from "@/lib/auth";
import { BUCKET, generateBill } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/** Record the total amount received so far. Body: { paidAmount } */
export async function PATCH(request: Request, { params }: Ctx) {
  const p = await requireRole("Admin");
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  const b = await request.json().catch(() => ({}));
  const paid = Number(b.paidAmount);
  if (!isUuid(id)) return fail(404, "Bill not found.");
  if (b.paidAmount == null || !Number.isFinite(paid) || paid < 0) return fail(400, "Enter the amount received.");
  const db = adminDb();
  const { data, error } = await db.from("bills").update({ paid_amount: paid }).eq("id", id).select("id");
  if (error) return error.code === "23514" ? fail(400, "The amount received can't be more than the bill total.") : fail(500, error.message);
  if (!data.length) return fail(404, "Bill not found.");
  let warning: string | undefined;
  await generateBill(db, id).catch((e: Error) => { warning = e.message; });
  return NextResponse.json({ ok: true, warning });
}

/** Cancel a bill raised by mistake. Its loads become unbilled again. */
export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireRole("Admin");
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Bill not found.");
  const db = adminDb();
  const { data, error } = await db.from("bills").delete().eq("id", id).eq("paid_amount", 0).select("pdf_path");
  if (error) return fail(500, error.message);
  if (!data.length) return fail(409, "A bill with money received against it can't be cancelled.");
  if (data[0].pdf_path) {
    await db.storage.from(BUCKET).remove([data[0].pdf_path]);
    await db.from("documents").delete().eq("path", data[0].pdf_path);
  }
  return NextResponse.json({ ok: true });
}

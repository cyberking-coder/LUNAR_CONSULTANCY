import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { invoiceArgs, invoiceError } from "@/lib/invoice-request";
import { generateBill, removeFiles } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/** Rewrite an invoice from the editor. Same body as POST /api/bills. */
export async function PUT(request: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Invoice not found.");
  const r = invoiceArgs(await request.json().catch(() => null));
  if (!r.args) return fail(400, r.error);
  const db = adminDb();
  const { error } = await db.rpc("save_invoice", { p_company: p.company_id, p_bill: id, ...r.args });
  if (error) return fail(...invoiceError(error));
  let warning: string | undefined;
  await generateBill(db, p.company_id, id).catch((e: Error) => { warning = e.message; });
  return NextResponse.json({ ok: true, billId: id, warning });
}

/** Cancel a bill raised by mistake. Its loads become unbilled again. */
export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Bill not found.");
  const db = adminDb();
  const { data, error } = await db.from("bills").delete().eq("id", id).eq("company_id", p.company_id).eq("paid_amount", 0).select("pdf_path");
  if (error) return fail(500, error.message);
  if (!data.length) return fail(409, "This bill has money received against it. Delete that payment on the Clients page first.");
  if (data[0].pdf_path) await removeFiles(db, [data[0].pdf_path]);
  return NextResponse.json({ ok: true });
}

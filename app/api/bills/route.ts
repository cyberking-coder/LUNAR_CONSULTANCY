import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { invoiceArgs, invoiceError } from "@/lib/invoice-request";
import { generateBill } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Save a new invoice. Body: { siteId, month?, billNo, billDate, cgstPercent, sgstPercent, items } */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const r = invoiceArgs(await request.json().catch(() => null));
  if (!r.args) return fail(400, r.error);
  const db = adminDb();
  const { data: billId, error } = await db.rpc("save_invoice", { p_company: p.company_id, p_bill: null, ...r.args });
  if (error) return fail(...invoiceError(error));
  let warning: string | undefined;
  await generateBill(db, p.company_id, billId).catch((e: Error) => { warning = e.message; });
  return NextResponse.json({ ok: true, billId, warning }, { status: 201 });
}

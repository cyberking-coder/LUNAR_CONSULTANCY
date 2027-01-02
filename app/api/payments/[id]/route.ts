import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { paymentError, paymentRow } from "@/lib/payment-request";
import { adminDb } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/** Correct a payment. Same body as POST /api/payments. */
export async function PUT(request: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  const r = paymentRow(await request.json().catch(() => null));
  if (!r.row) return fail(400, r.error);
  if (!isUuid(id)) return fail(404, "Payment not found.");
  const { data, error } = await adminDb().from("payments").update(r.row).eq("id", id).eq("company_id", p.company_id).eq("client_id", r.row.client_id).select("id");
  if (error) return fail(...paymentError(error));
  return data.length ? NextResponse.json({ ok: true }) : fail(404, "Payment not found.");
}

/** Delete a payment entered by mistake. The balance goes up again. */
export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Payment not found.");
  const { data, error } = await adminDb().from("payments").delete().eq("id", id).eq("company_id", p.company_id).select("id");
  if (error) return fail(...paymentError(error));
  return data.length ? NextResponse.json({ ok: true }) : fail(404, "Payment not found.");
}

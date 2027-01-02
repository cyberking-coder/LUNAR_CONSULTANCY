import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { paymentError, paymentRow } from "@/lib/payment-request";
import { adminDb } from "@/lib/supabase/server";

/**
 * Record money received. Body: { clientId, invoiceId?, amount, paymentDate, mode, referenceNumber?, bankName?, notes? }
 * Without invoiceId it pays the client's oldest bills first. The database then updates the balance and the status of every bill.
 */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const r = paymentRow(await request.json().catch(() => null));
  if (!r.row) return fail(400, r.error);
  const db = adminDb();
  const mine = await db.from("clients").select("id").eq("id", r.row.client_id).eq("company_id", p.company_id).maybeSingle();
  if (!mine.data) return fail(404, "Client not found.");
  const { data, error } = await db.from("payments").insert(r.row).select("id").single();
  return error ? fail(...paymentError(error)) : NextResponse.json({ ok: true, id: data.id }, { status: 201 });
}

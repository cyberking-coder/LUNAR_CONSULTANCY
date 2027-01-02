import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { generateBill, signedUrl } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Opens the invoice PDF, always printed from the current data. ?print opens the print window too. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Bill not found.");
  const db = adminDb();
  try {
    const { data } = await db.from("bills").select("id").eq("id", id).eq("company_id", p.company_id).maybeSingle();
    if (!data) return fail(404, "Bill not found.");
    const url = new URL(request.url);
    if (url.searchParams.has("print")) return new Response(new Uint8Array(await generateBill(db, p.company_id, id, true)), { headers: { "content-type": "application/pdf", "content-disposition": "inline", "cache-control": "no-store" } });
    const path = await generateBill(db, p.company_id, id);
    return NextResponse.redirect(await signedUrl(db, path, url.searchParams.has("download")));
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

import { NextResponse } from "next/server";
import { fail, isUuid, requireRole } from "@/lib/auth";
import { generateBill, signedUrl } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Opens the bill PDF, creating it first if it does not exist yet. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireRole("Admin", "Site Manager");
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Bill not found.");
  const db = adminDb();
  try {
    const { data } = await db.from("bills").select("pdf_path").eq("id", id).maybeSingle();
    if (!data) return fail(404, "Bill not found.");
    const path = data.pdf_path ?? (await generateBill(db, id));
    const url = new URL(request.url);
    if (url.searchParams.has("prepare")) return NextResponse.json({ ok: true });
    return NextResponse.redirect(await signedUrl(db, path, url.searchParams.has("download")));
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { currentChallan, signedUrl } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Opens the challan PDF, creating it first if it does not exist yet. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Load not found.");
  const db = adminDb();
  try {
    const path = await currentChallan(db, id);
    if (!path) return fail(404, "Load not found.");
    const url = new URL(request.url);
    if (url.searchParams.has("prepare")) return NextResponse.json({ ok: true });
    return NextResponse.redirect(await signedUrl(db, path, url.searchParams.has("download")));
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

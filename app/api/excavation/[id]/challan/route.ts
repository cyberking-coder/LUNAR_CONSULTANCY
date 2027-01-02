import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { generateExcavationChallan, signedUrl } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Opens the challan of a truck of murrum, printed from the current data. ?download saves it instead. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Trip not found.");
  const db = adminDb();
  try {
    const path = await generateExcavationChallan(db, p.company_id, id);
    if (!path) return fail(404, "Trip not found.");
    return NextResponse.redirect(await signedUrl(db, path, new URL(request.url).searchParams.has("download")));
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

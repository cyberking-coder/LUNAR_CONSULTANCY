import { NextResponse } from "next/server";
import { fail, requireRole } from "@/lib/auth";
import { signedUrl } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

/** Opens a stored file (snapshot, monthly report, archive) through a 5-minute signed link. */
export async function GET(request: Request) {
  const p = await requireRole("Admin", "Site Manager");
  if (p instanceof NextResponse) return p;
  const url = new URL(request.url);
  const path = url.searchParams.get("path") ?? "";
  if (!/^(challans|bills|monthly-reports|snapshots)\/[\w./-]+$/.test(path) || path.includes("..")) return fail(404, "File not found.");
  try {
    return NextResponse.redirect(await signedUrl(adminDb(), path, url.searchParams.has("download")));
  } catch (e) {
    return fail(404, (e as Error).message);
  }
}

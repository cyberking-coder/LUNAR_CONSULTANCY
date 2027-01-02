import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { signedUrl } from "@/lib/storage";
import { adminDb, userDb } from "@/lib/supabase/server";

/** Opens a stored file (snapshot, monthly report, archive) through a 5-minute signed link. */
export async function GET(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const url = new URL(request.url);
  const path = url.searchParams.get("path") ?? "";
  if (!/^(challans|bills|monthly-reports|snapshots)\/[\w./-]+$/.test(path) || path.includes("..")) return fail(404, "File not found.");
  // Signed in as this company's user, so security rules decide whether the file is theirs.
  const mine = await userDb(), table = path.startsWith("snapshots/") ? "material_loads" : "documents";
  const { data } = await mine.from(table).select("id").eq(table === "documents" ? "path" : "snapshot_path", path).limit(1);
  if (!data?.length) return fail(404, "File not found.");
  try {
    return NextResponse.redirect(await signedUrl(adminDb(), path, url.searchParams.has("download")));
  } catch (e) {
    return fail(404, (e as Error).message);
  }
}

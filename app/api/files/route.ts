import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { signedUrl } from "@/lib/storage";
import { adminDb, userDb } from "@/lib/supabase/server";

/** Opens a stored file (snapshot, certificate, monthly report, archive) through a 5-minute signed link. */
export async function GET(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const url = new URL(request.url);
  const path = url.searchParams.get("path") ?? "";
  if (!/^(challans|bills|monthly-reports|snapshots|vehicle-docs)\/[\w./-]+$/.test(path) || path.includes("..")) return fail(404, "File not found.");
  // Signed in as this company's user, so security rules decide whether the file is theirs.
  const mine = await userDb(), is = (...columns: string[]) => columns.map((c) => `${c}.eq."${path}"`).join(",");
  const found = path.startsWith("snapshots/")
    ? await Promise.all([mine.from("material_loads").select("id").or(is("entry_snapshot_url", "dump_snapshot_url", "snapshot_path")).limit(1), mine.from("unregistered_scans").select("id").or(is("entry_snapshot_url", "dump_snapshot_url")).limit(1), mine.from("excavation_loads").select("id").or(is("loading_snapshot_url", "exit_snapshot_url")).limit(1)])
    : path.startsWith("vehicle-docs/") ? [await mine.from("vehicle_documents").select("id").eq("file_path", path).limit(1)]
    : [await mine.from("documents").select("id").eq("path", path).limit(1)];
  if (!found.some((f) => f.data?.length)) return fail(404, "File not found.");
  try {
    return NextResponse.redirect(await signedUrl(adminDb(), path, url.searchParams.has("download")));
  } catch (e) {
    return fail(404, (e as Error).message);
  }
}

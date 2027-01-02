import { gzipSync } from "node:zlib";
import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { BUCKET, filePath, saveFile } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

const cutoffFor = (days: unknown) => {
  const d = Number(days);
  return Number.isInteger(d) && d >= 1 && d <= 3650 ? new Date(Date.now() - d * 86_400_000).toISOString() : null;
};

/** What a purge would remove: ?days=7 */
export async function GET(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const cutoff = cutoffFor(new URL(request.url).searchParams.get("days"));
  if (!cutoff) return fail(400, "days must be 1 or more.");
  const { data, error } = await adminDb().rpc("raw_log_stats", { p_company: p.company_id, p_cutoff: cutoff });
  return error ? fail(500, error.message) : NextResponse.json({ cutoff, ...data });
}

/**
 * Body: { days, includeSnapshots }. Saves a compressed copy of GPS pings and scan logs
 * to Storage, then deletes them. Loads, challans, bills and reports are never touched.
 */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const b = await request.json().catch(() => ({}));
  const cutoff = cutoffFor(b.days);
  if (!cutoff) return fail(400, "days must be 1 or more.");
  const db = adminDb();
  try {
    const { data: stats, error: sErr } = await db.rpc("raw_log_stats", { p_company: p.company_id, p_cutoff: cutoff });
    if (sErr) throw new Error(sErr.message);

    const archive: Record<string, unknown[]> = { gps_pings: [], anpr_scans: [] };
    for (const table of Object.keys(archive)) {
      for (let after = 0; ; ) {
        const { data, error } = await db.rpc("export_raw_logs", { p_company: p.company_id, p_table: table, p_cutoff: cutoff, p_after: after });
        if (error) throw new Error(error.message);
        if (!data.length) break;
        for (const row of data) archive[table].push(row);
        after = data[data.length - 1].id;
      }
    }
    const rows = archive.gps_pings.length + archive.anpr_scans.length;
    let archivePath: string | null = null;
    let archiveBytes = 0;
    if (rows) {
      const gz = gzipSync(JSON.stringify({ cutoff, ...archive }));
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      archivePath = filePath(p.company_id, "monthly-reports", `archive/raw-logs-${stamp}.json.gz`);
      archiveBytes = gz.length;
      // If this throws, nothing has been deleted.
      await saveFile(db, p.company_id, "archive", archivePath, `Raw logs before ${cutoff.slice(0, 10)} (${rows} rows)`, gz, "application/gzip");
      const { error } = await db.rpc("purge_raw_logs", { p_company: p.company_id, p_cutoff: cutoff });
      if (error) throw new Error(error.message);
    }

    let snapshots = 0;
    while (b.includeSnapshots === true) {
      const { data, error } = await db.from("material_loads").select("id, snapshot_path").eq("company_id", p.company_id).not("snapshot_path", "is", null).lt("entry_at", cutoff).limit(100);
      if (error) throw new Error(error.message);
      if (!data.length) break;
      const rm = await db.storage.from(BUCKET).remove(data.map((r) => r.snapshot_path as string));
      if (rm.error) throw new Error(rm.error.message);
      const up = await db.from("material_loads").update({ snapshot_path: null }).in("id", data.map((r) => r.id));
      if (up.error) throw new Error(up.error.message);
      snapshots += data.length;
    }
    const freed = (rows ? stats.bytes : 0) + (snapshots ? stats.snapshot_bytes : 0) - archiveBytes;
    return NextResponse.json({ ok: true, rows, snapshots, freedBytes: Math.max(0, freed), archivePath });
  } catch (e) {
    return fail(500, (e as Error).message);
  }
}

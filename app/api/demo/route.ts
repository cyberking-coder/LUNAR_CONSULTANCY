import { randomBytes } from "node:crypto";
import { after, NextResponse } from "next/server";
import { currentProfile, fail } from "@/lib/auth";
import { loginToEmail } from "@/lib/domain";
import { missingEnv } from "@/lib/env";
import { BUCKET } from "@/lib/storage";
import { adminDb, userDb } from "@/lib/supabase/server";

const KEEP_MS = 24 * 3_600_000;
const MAX_DEMOS = 100;

/** Live Demo: a private sample workspace for this visitor, removed after a day. Real companies are never touched. */
export async function POST() {
  const missing = missingEnv().filter((k) => k !== "ANPR_WEBHOOK_SECRET");
  if (missing.length) return fail(503, `The server is missing settings: ${missing.join(", ")}`);
  if ((await currentProfile())?.is_demo) return NextResponse.json({ ok: true }); // this visitor's demo is still open
  const db = adminDb();
  const open = await db.from("company_settings").select("id", { count: "exact", head: true }).eq("is_demo", true);
  if (open.error) return fail(500, "The database needs an update. Run supabase/schema.sql again in the Supabase SQL Editor.");
  after(() => removeOld());
  if ((open.count ?? 0) >= MAX_DEMOS) return fail(429, "The demo is busy. Try again in a few minutes.");

  const made = await db.rpc("new_company", { p_name: "Orbit Build Supplies", p_demo: true });
  if (made.error) return fail(500, made.error.message);
  const company = made.data as number, loginId = `DEMO-${randomBytes(5).toString("hex").toUpperCase()}`, password = randomBytes(24).toString("base64url");
  const seeded = await db.rpc("seed_demo", { p_company: company });
  const user = seeded.error ? seeded : await db.auth.admin.createUser({ email: loginToEmail(loginId), password, email_confirm: true, app_metadata: { role: "Admin", company_id: company }, user_metadata: { full_name: "Demo visitor" } });
  // Supabase adds app_metadata only after the login exists, so the profile is filled in here.
  const linked = user.error ? user : await db.from("profiles").update({ login_id: loginId, role: "Admin", company_id: company }).eq("id", user.data.user!.id);
  const signed = linked.error ? linked : await (await userDb()).auth.signInWithPassword({ email: loginToEmail(loginId), password });
  if (signed.error) return fail(500, `The demo could not start: ${signed.error.message}`);
  return NextResponse.json({ ok: true }, { status: 201 });
}

async function removeOld() {
  const db = adminDb();
  const { data: old } = await db.from("company_settings").select("id, logo_url").eq("is_demo", true).lt("created_at", new Date(Date.now() - KEEP_MS).toISOString()).limit(5);
  for (const c of old ?? []) {
    const [docs, snaps, trips, waiting, certificates, users] = await Promise.all([
      db.from("documents").select("path").eq("company_id", c.id), db.from("material_loads").select("snapshot_path, entry_snapshot_url, dump_snapshot_url").eq("company_id", c.id),
      db.from("excavation_loads").select("loading_snapshot_url, exit_snapshot_url").eq("company_id", c.id).or("loading_snapshot_url.not.is.null,exit_snapshot_url.not.is.null"),
      db.from("unregistered_scans").select("entry_snapshot_url, dump_snapshot_url").eq("company_id", c.id),
      db.from("vehicle_documents").select("file_path").eq("company_id", c.id),
      db.from("profiles").select("id").eq("company_id", c.id),
    ]);
    const files = [...(docs.data ?? []).map((d) => d.path as string), ...(certificates.data ?? []).map((d) => d.file_path as string), ...new Set([...(snaps.data ?? []), ...(trips.data ?? []), ...(waiting.data ?? [])].flatMap((s) => Object.values(s) as (string | null)[]).filter((s) => s !== null)), ...(c.logo_url ? [c.logo_url as string] : [])];
    for (let i = 0; i < files.length; i += 100) await db.storage.from(BUCKET).remove(files.slice(i, i + 100));
    for (const u of users.data ?? []) await db.auth.admin.deleteUser(u.id);
    await db.rpc("drop_demo", { p_company: c.id });
  }
}

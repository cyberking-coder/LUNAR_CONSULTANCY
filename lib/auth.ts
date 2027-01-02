import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { missingEnv } from "@/lib/env";
import { adminDb, userDb } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";

export const fail = (status: number, error: string, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });

/** A login that belongs to a company. */
export type Member = Profile & { company_id: number };

/** The signed-in user's profile, verified against Supabase, or null. */
export async function currentProfile(): Promise<Profile | null> {
  const db = await userDb();
  const { data } = await db.auth.getClaims();
  if (!data?.claims.sub) return null;
  const { data: row } = await db.from("profiles").select("id, login_id, full_name, role, company_id, company_settings(is_demo, company_name)").eq("id", data.claims.sub).maybeSingle();
  if (!row) return null;
  const { company_settings, ...p } = row as unknown as Profile & { company_settings: { is_demo: boolean; company_name: string } | null };
  return { ...p, is_demo: !!company_settings?.is_demo, company_name: company_settings?.company_name ?? "" };
}

const notReady = () => {
  const missing = missingEnv().filter((k) => k !== "ANPR_WEBHOOK_SECRET");
  return missing.length ? fail(503, `The server is missing settings: ${missing.join(", ")}`) : null;
};

/** API guard: returns the profile, or the error response to send. Every query after it must use its company_id. */
export async function requireUser(): Promise<Member | NextResponse> {
  const problem = notReady();
  if (problem) return problem;
  const p = await currentProfile();
  if (!p) return fail(401, "Please sign in.");
  if (!p.role || !p.company_id) return fail(403, "This login has no access yet.");
  return p as Member;
}

const sha = (s: string) => createHash("sha256").update(s).digest();
/** Company that a device's x-api-key belongs to. ANPR_WEBHOOK_SECRET is the first company's key. */
export async function requireDevice(request: Request): Promise<number | NextResponse> {
  const problem = notReady();
  if (problem) return problem;
  const key = request.headers.get("x-api-key") ?? "", own = process.env.ANPR_WEBHOOK_SECRET ?? "";
  if (!missingEnv().includes("ANPR_WEBHOOK_SECRET") && timingSafeEqual(sha(key), sha(own))) return 1;
  if (!/^[0-9a-f]{64}$/.test(key)) return fail(401, "Wrong x-api-key.");
  const { data, error } = await adminDb().from("company_settings").select("id").eq("bridge_key", key).eq("is_demo", false).maybeSingle();
  if (error) return fail(500, error.message);
  return data?.id ?? fail(401, "Wrong x-api-key.");
}

/** True when the ERP was opened on this computer or its own network, not through a public address. */
export const isLocalVisit = (request: Request) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])[\d.]*(:\d+)?$/i.test(request.headers.get("host") ?? "");

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);

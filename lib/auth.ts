import "server-only";
import { NextResponse } from "next/server";
import { missingEnv } from "@/lib/env";
import { userDb } from "@/lib/supabase/server";
import type { Profile, Role } from "@/lib/types";

export const fail = (status: number, error: string, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });

/** The signed-in user's profile, verified against Supabase, or null. */
export async function currentProfile(): Promise<Profile | null> {
  const db = await userDb();
  const { data } = await db.auth.getClaims();
  if (!data?.claims.sub) return null;
  const { data: profile } = await db.from("profiles").select("id, login_id, full_name, role").eq("id", data.claims.sub).maybeSingle();
  return profile;
}

/** API guard: returns the profile, or the error response to send. */
export async function requireRole(...roles: Role[]): Promise<Profile | NextResponse> {
  const missing = missingEnv().filter((k) => k !== "ANPR_WEBHOOK_SECRET");
  if (missing.length) return fail(503, `The server is missing settings: ${missing.join(", ")}`);
  const p = await currentProfile();
  if (!p) return fail(401, "Please sign in.");
  if (!p.role || !roles.includes(p.role)) return fail(403, "Your role does not allow this.");
  return p;
}

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);

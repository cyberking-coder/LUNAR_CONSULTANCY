import { NextResponse } from "next/server";
import { fail } from "@/lib/auth";
import { loginToEmail } from "@/lib/domain";
import { missingEnv } from "@/lib/env";
import { adminDb } from "@/lib/supabase/server";
import { checkUser } from "@/lib/users";

const PER_DAY = 50; // keeps a script from filling the database

/** Create Account: a new company with its own empty workspace and its first login. Body: { companyName, fullName?, loginId, password } */
export async function POST(request: Request) {
  const missing = missingEnv().filter((k) => k !== "ANPR_WEBHOOK_SECRET");
  if (missing.length) return fail(503, `The server is missing settings: ${missing.join(", ")}`);
  const b = await request.json().catch(() => ({}));
  const company = String(b.companyName ?? "").trim().slice(0, 120);
  if (!company) return fail(400, "Enter your company name.");
  const u = checkUser(b, true);
  if ("error" in u) return fail(400, u.error);
  const db = adminDb();
  const today = await db.from("company_settings").select("id", { count: "exact", head: true }).eq("is_demo", false).gt("created_at", new Date(Date.now() - 86_400_000).toISOString());
  if (today.error) return fail(500, "The database needs an update. Run supabase/schema.sql again in the Supabase SQL Editor.");
  if ((today.count ?? 0) >= PER_DAY) return fail(429, "Too many accounts were created today. Try again tomorrow.");
  // The login comes first: a taken User ID must not leave an empty company behind.
  const user = await db.auth.admin.createUser({ email: loginToEmail(u.loginId!), password: u.password, email_confirm: true, user_metadata: { full_name: u.fullName } });
  if (user.error) return fail(400, /already/i.test(user.error.message) ? "That User ID is already in use. Choose another one." : user.error.message);
  const id = user.data.user.id;
  const made = await db.rpc("new_company", { p_name: company });
  const meta = made.error ? made : await db.auth.admin.updateUserById(id, { app_metadata: { role: "Admin", company_id: made.data } });
  const saved = meta.error ? meta : await db.from("profiles").update({ login_id: u.loginId, full_name: u.fullName, role: "Admin", company_id: made.data }).eq("id", id);
  if (saved.error) { await db.auth.admin.deleteUser(id); return fail(500, saved.error.message); }
  return NextResponse.json({ ok: true }, { status: 201 });
}

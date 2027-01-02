import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { loginToEmail } from "@/lib/domain";
import { adminDb } from "@/lib/supabase/server";
import { checkUser } from "@/lib/users";

/** Create a login. Body: { loginId, password, fullName } */
export async function POST(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  if (p.is_demo) return fail(403, "Logins can't be added in the live demo.");
  const u = checkUser(await request.json().catch(() => ({})), true);
  if ("error" in u) return fail(400, u.error);
  const db = adminDb();
  const { data, error } = await db.auth.admin.createUser({ email: loginToEmail(u.loginId!), password: u.password, email_confirm: true, app_metadata: { role: "Admin", company_id: p.company_id }, user_metadata: { full_name: u.fullName } });
  if (error) return fail(400, /already/i.test(error.message) ? "That User ID is already in use." : error.message);
  const saved = await db.from("profiles").update({ login_id: u.loginId, full_name: u.fullName, role: "Admin", company_id: p.company_id }).eq("id", data.user.id).select("id");
  if (saved.error || !saved.data.length) return fail(500, saved.error?.message ?? "The login was created but it has no access yet. Run supabase/schema.sql again.");
  return NextResponse.json({ ok: true }, { status: 201 });
}

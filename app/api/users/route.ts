import { NextResponse } from "next/server";
import { fail, requireRole } from "@/lib/auth";
import { loginToEmail } from "@/lib/domain";
import { adminDb } from "@/lib/supabase/server";
import { checkUser } from "@/lib/users";

/** Create a login. Body: { loginId, password, fullName, role } */
export async function POST(request: Request) {
  const p = await requireRole("Admin");
  if (p instanceof NextResponse) return p;
  const u = checkUser(await request.json().catch(() => ({})), true);
  if ("error" in u) return fail(400, u.error);
  const db = adminDb();
  const { data, error } = await db.auth.admin.createUser({ email: loginToEmail(u.loginId!), password: u.password, email_confirm: true, app_metadata: { role: u.role }, user_metadata: { full_name: u.fullName } });
  if (error) return fail(400, /already/i.test(error.message) ? "That User ID is already in use." : error.message);
  const saved = await db.from("profiles").update({ login_id: u.loginId, full_name: u.fullName, role: u.role }).eq("id", data.user.id).select("id");
  if (saved.error || !saved.data.length) return fail(500, saved.error?.message ?? "The login was created but its role wasn't saved. Run supabase/schema.sql again.");
  return NextResponse.json({ ok: true }, { status: 201 });
}

import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { loginToEmail } from "@/lib/domain";
import { adminDb } from "@/lib/supabase/server";
import { checkUser } from "@/lib/users";

type Ctx = { params: Promise<{ id: string }> };

/** Change a login. Body: any of { loginId, password, fullName }. */
export async function PATCH(request: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "User not found.");
  if (p.is_demo) return fail(403, "Logins can't be changed in the live demo.");
  const u = checkUser(await request.json().catch(() => ({})), false);
  if ("error" in u) return fail(400, u.error);
  const db = adminDb();
  const { data: own } = await db.from("profiles").select("id").eq("id", id).eq("company_id", p.company_id).maybeSingle();
  if (!own) return fail(404, "User not found.");
  const { error } = await db.auth.admin.updateUserById(id, {
    ...(u.loginId && { email: loginToEmail(u.loginId), email_confirm: true }), ...(u.password && { password: u.password }),
    ...(u.fullName !== undefined && { user_metadata: { full_name: u.fullName } }),
  });
  if (error) return fail(400, /already/i.test(error.message) ? "That User ID is already in use." : error.message);
  const patch = { ...(u.loginId && { login_id: u.loginId }), ...(u.fullName !== undefined && { full_name: u.fullName }) };
  const saved = await db.from("profiles").update(patch).eq("id", id);
  if (saved.error) return fail(500, saved.error.message);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "User not found.");
  if (id === p.id) return fail(409, "You can't delete the login you are using.");
  const db = adminDb();
  const { data: own } = await db.from("profiles").select("id").eq("id", id).eq("company_id", p.company_id).maybeSingle();
  if (!own) return fail(404, "User not found.");
  const { error } = await db.auth.admin.deleteUser(id);
  return error ? fail(400, error.message) : NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { fail, isUuid, requireRole } from "@/lib/auth";
import { loginToEmail } from "@/lib/domain";
import { adminDb } from "@/lib/supabase/server";
import { checkUser } from "@/lib/users";

type Ctx = { params: Promise<{ id: string }> };

/** Change a login. Body: any of { loginId, password, fullName, role } */
export async function PATCH(request: Request, { params }: Ctx) {
  const p = await requireRole("Admin");
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "User not found.");
  const u = checkUser(await request.json().catch(() => ({})), false);
  if ("error" in u) return fail(400, u.error);
  // Keeping your own Admin role means there is always at least one Admin.
  if (id === p.id && u.role && u.role !== "Admin") return fail(409, "You can't remove your own Admin role. Ask another Admin.");
  const db = adminDb();
  const { error } = await db.auth.admin.updateUserById(id, {
    ...(u.loginId && { email: loginToEmail(u.loginId), email_confirm: true }), ...(u.password && { password: u.password }),
    ...(u.role && { app_metadata: { role: u.role } }), ...(u.fullName !== undefined && { user_metadata: { full_name: u.fullName } }),
  });
  if (error) return fail(400, /already/i.test(error.message) ? "That User ID is already in use." : error.message);
  const patch = { ...(u.loginId && { login_id: u.loginId }), ...(u.fullName !== undefined && { full_name: u.fullName }), ...(u.role && { role: u.role }) };
  if (Object.keys(patch).length) {
    const saved = await db.from("profiles").update(patch).eq("id", id);
    if (saved.error) return fail(500, saved.error.message);
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(_: Request, { params }: Ctx) {
  const p = await requireRole("Admin");
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "User not found.");
  if (id === p.id) return fail(409, "You can't delete the login you are using.");
  const { error } = await adminDb().auth.admin.deleteUser(id);
  return error ? fail(400, error.message) : NextResponse.json({ ok: true });
}

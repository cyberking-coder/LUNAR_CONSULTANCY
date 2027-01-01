import "server-only";
import type { Role } from "./types";

const ROLES: Role[] = ["Admin", "Site Manager", "Operator"];
type Checked = { loginId?: string; password?: string; fullName?: string; role?: Role };

/** Validates the fields that were sent. With `all`, every field is required. */
export function checkUser(b: Record<string, unknown>, all: boolean): Checked | { error: string } {
  const out: Checked = {};
  if (all || b.loginId !== undefined) {
    const id = String(b.loginId ?? "").trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$/.test(id) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id)) return { error: "User ID must be 3 to 30 letters, numbers, dots or dashes, or an email address." };
    out.loginId = id.includes("@") ? id.toLowerCase() : id.toUpperCase();
  }
  if (all || b.password) {
    const pw = String(b.password ?? "");
    if (pw.length < 8 || pw.length > 72) return { error: "The password must be 8 to 72 characters." };
    out.password = pw;
  }
  if (all || b.fullName !== undefined) out.fullName = String(b.fullName ?? "").trim().slice(0, 80);
  if (all || b.role !== undefined) {
    if (!ROLES.includes(b.role as Role)) return { error: "Choose a role." };
    out.role = b.role as Role;
  }
  return out;
}

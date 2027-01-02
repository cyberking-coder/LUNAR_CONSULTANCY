import { NextResponse } from "next/server";
import { fail, requireUser } from "@/lib/auth";
import { BUCKET, filePath, imageType } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

const MAX_LOGO = 2 * 1024 * 1024;
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** Save the Company Profile. `logo` is a PNG/JPEG data URL to replace it, null to remove it, or left out to keep it. */
export async function PUT(request: Request) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object") return fail(400, "Send a JSON body.");
  const row: Record<string, unknown> = {
    company_name: text(b.company_name, 120), tagline: text(b.tagline, 160), address: text(b.address, 300), phone: text(b.phone, 60), email: text(b.email, 120),
    gstin: text(b.gstin, 15).toUpperCase(), invoice_prefix: text(b.invoice_prefix, 20), cgst_percent: Number(b.cgst_percent), sgst_percent: Number(b.sgst_percent),
    bank_details: { bank_name: text(b.bank_name, 80), account_no: text(b.account_no, 40), ifsc: text(b.ifsc, 11).toUpperCase(), branch: text(b.branch, 80) },
    updated_at: new Date().toISOString(),
  };
  if (!row.company_name) return fail(400, "Enter your company name.");
  if (row.gstin && !/^[0-9A-Z]{15}$/.test(row.gstin as string)) return fail(400, "A GSTIN has 15 letters and numbers.");
  if (![row.cgst_percent, row.sgst_percent].every((v) => Number.isFinite(v) && (v as number) >= 0 && (v as number) <= 50)) return fail(400, "CGST and SGST must be between 0 and 50%.");

  const db = adminDb();
  const { data: old, error: missing } = await db.from("company_settings").select("logo_url").eq("id", p.company_id).maybeSingle();
  if (missing || !old) return fail(500, "The Company Profile table is missing. Run supabase/schema.sql again in the Supabase SQL Editor.");
  if (b.logo === null) row.logo_url = "";
  else if (typeof b.logo === "string") {
    const data = Buffer.from(b.logo.replace(/^data:[^,]*,/, ""), "base64"), type = imageType(data);
    if (!type) return fail(400, "The logo must be a PNG or JPG picture.");
    if (data.length > MAX_LOGO) return fail(413, "The logo is larger than 2 MB.");
    row.logo_url = filePath(p.company_id, "branding", `logo-${Date.now()}.${type.ext}`);
    const up = await db.storage.from(BUCKET).upload(row.logo_url as string, data, { contentType: type.mime });
    if (up.error) return fail(500, `Logo not saved: ${up.error.message}`);
  }
  const { error } = await db.from("company_settings").update(row).eq("id", p.company_id);
  if (error) return fail(500, error.message);
  if (row.logo_url !== undefined && old.logo_url) await db.storage.from(BUCKET).remove([old.logo_url]);
  return NextResponse.json({ ok: true });
}

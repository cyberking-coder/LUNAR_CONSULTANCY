import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { daysUntil } from "@/lib/domain";
import { BUCKET, certificateType, filePath } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

const MAX_BYTES = 8_000_000;
const TYPES = ["puc", "insurance", "passing"];

/**
 * Saves a certificate. Form fields: type (puc | insurance | passing), file (PDF, JPG or PNG),
 * expiry (YYYY-MM-DD) and renew=1. A renewal needs a future date; without renew the truck may keep its date.
 * The certificate before it moves to the history.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "Vehicle not found.");
  const form = await request.formData().catch(() => null);
  const type = String(form?.get("type") ?? ""), expiry = String(form?.get("expiry") ?? ""), file = form?.get("file");
  if (!TYPES.includes(type)) return fail(400, "type must be puc, insurance or passing.");
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(expiry) ? new Date(`${expiry}T00:00:00Z`) : null;
  if (expiry && (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== expiry)) return fail(400, "Enter a valid expiry date.");
  if (form?.get("renew") && !(expiry && daysUntil(expiry) > 0)) return fail(400, "The new expiry date must be after today.");
  if (!(file instanceof File) || !file.size) return fail(400, "Choose the certificate file.");
  if (file.size > MAX_BYTES) return fail(413, "The file is larger than 8 MB.");
  const data = Buffer.from(await file.arrayBuffer()), kind = certificateType(data);
  if (!kind) return fail(400, "The certificate must be a PDF, JPG or PNG.");

  const db = adminDb();
  const { data: vehicle } = await db.from("vehicles").select("plate_key").eq("id", id).eq("company_id", p.company_id).maybeSingle();
  if (!vehicle) return fail(404, "Vehicle not found.");
  const path = filePath(p.company_id, "vehicle-docs", `${vehicle.plate_key}-${type}-${Date.now()}-${randomBytes(3).toString("hex")}.${kind.ext}`);
  const up = await db.storage.from(BUCKET).upload(path, data, { contentType: kind.mime });
  if (up.error) return fail(500, `Certificate not saved: ${up.error.message}`);
  const { data: date, error } = await db.rpc("save_vehicle_document", { p_company: p.company_id, p_vehicle: id, p_type: type, p_expiry: expiry || null, p_path: path });
  if (error) {
    await db.storage.from(BUCKET).remove([path]);
    return error.code === "P0001" ? fail(422, error.message) : fail(500, error.code === "PGRST202" ? "The database needs an update. Run the new SQL in the Supabase SQL Editor." : error.message);
  }
  return NextResponse.json({ ok: true, expiryDate: date, filePath: path }, { status: 201 });
}

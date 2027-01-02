import { after, NextResponse } from "next/server";
import { fail, isUuid, requireUser } from "@/lib/auth";
import { normalizePlate } from "@/lib/domain";
import { adoptPhotos } from "@/lib/proof";
import { generateChallan } from "@/lib/storage";
import { adminDb } from "@/lib/supabase/server";

const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

/**
 * Decision on a plate that isn't in Vehicle Details.
 * Body: { action: "ignore" } or { action: "add", plate, capacityBrass, defaultMaterial, pucExpiry?, insuranceExpiry?, passingExpiry? }.
 * "add" saves the truck and books the delivery it arrived with.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const p = await requireUser();
  if (p instanceof NextResponse) return p;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "This alert no longer exists.");
  const b = await request.json().catch(() => ({}));
  const db = adminDb(), company = p.company_id;

  if (b.action === "ignore") {
    const { data, error } = await db.from("unregistered_scans").update({ status: "ignored", resolved_at: new Date().toISOString() }).eq("id", id).eq("company_id", company).eq("status", "pending").select("id");
    if (error) return fail(500, error.message);
    return data.length ? NextResponse.json({ ok: true }) : fail(409, "Someone already dealt with this vehicle.", { code: "DONE" });
  }
  if (b.action !== "add") return fail(400, "action must be add or ignore.");

  const plate = typeof b.plate === "string" ? normalizePlate(b.plate) : null;
  if (!plate) return fail(400, "Enter a full plate, for example MH 12 CT 0705.");
  const known = await db.from("vehicles").select("id").eq("company_id", company).eq("plate_key", plate.replace(/ /g, "")).maybeSingle();
  const capacity = Number(b.capacityBrass);
  if (!known.data) {
    if (!(capacity > 0 && capacity <= 50)) return fail(400, "Capacity must be between 0.1 and 50 brass.");
    const { data } = await db.from("material_rates").select("material").eq("company_id", company).eq("material", String(b.defaultMaterial ?? "")).eq("kind", "supply").maybeSingle();
    if (!data) return fail(400, "Choose a material.");
  }
  const { data: r, error } = await db.rpc("add_unregistered", {
    p_company: company, p_id: id, p_plate: plate, p_capacity: known.data ? null : capacity, p_material: known.data ? null : b.defaultMaterial,
    p_puc: date(b.pucExpiry), p_insurance: date(b.insuranceExpiry), p_passing: date(b.passingExpiry), p_user: p.id,
  });
  if (error) return fail(error.code === "P0001" ? 422 : 500, error.message);
  if (r.status === "not_found") return fail(404, "This alert no longer exists.");
  if (r.status === "done") return fail(409, "Someone already dealt with this vehicle.", { code: "DONE" });

  const warnings: string[] = [];
  try { await adoptPhotos(db, company, id, r.load_id); } catch (e) { warnings.push((e as Error).message); }
  after(() => generateChallan(db, company, r.load_id).then(() => {}, (e: Error) => console.error("Challan not saved:", e.message)));
  const { data: load } = await db.from("material_loads").select("challan_no, material, brass, plate").eq("id", r.load_id).single();
  return NextResponse.json({ ok: true, loadId: r.load_id, challanNo: load?.challan_no, material: load?.material, brass: load?.brass, plateNumber: load?.plate, warnings }, { status: 201 });
}

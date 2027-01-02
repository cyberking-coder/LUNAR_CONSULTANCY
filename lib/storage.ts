import "server-only";
import { adminDb } from "@/lib/supabase/server";
import { billPdf, challanPdf, excavatorChallanPdf, type Issuer, type Picture } from "@/lib/pdf";
import type { Bill, Client, Company, Doc, ExcavationLoad, ExcavatorDay, Load, Site } from "@/lib/types";

export const BUCKET = "erp-files";
type Db = ReturnType<typeof adminDb>;

/** Each company after the first has its own sub-folder, because two companies can both have a CH-00001. */
export const filePath = (company: number, folder: string, name: string) => `${folder}/${company === 1 ? "" : `c${company}/`}${name}`;

export async function saveFile(db: Db, company: number, kind: Doc["kind"], path: string, title: string, body: Buffer, contentType = "application/pdf") {
  const up = await db.storage.from(BUCKET).upload(path, body, { contentType, upsert: true, cacheControl: "0" });
  if (up.error) throw new Error(`Could not save to Storage bucket "${BUCKET}": ${up.error.message}`);
  const { error } = await db.from("documents").upsert({ company_id: company, kind, path, title, size_bytes: body.length, created_at: new Date().toISOString() }, { onConflict: "path" });
  if (error) throw new Error(error.message);
}

/** Identify an image by its first bytes; never trust the declared type. */
export function imageType(b: Buffer): { ext: "jpg" | "png"; mime: string; pdf: "JPEG" | "PNG" } | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", mime: "image/jpeg", pdf: "JPEG" };
  if (b.length > 8 && b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return { ext: "png", mime: "image/png", pdf: "PNG" };
  return null;
}

/** A certificate: PDF, JPG or PNG, going by its content. */
export function certificateType(b: Buffer): { ext: "pdf" | "jpg" | "png"; mime: string } | null {
  return b.subarray(0, 1024).includes("%PDF-") ? { ext: "pdf", mime: "application/pdf" } : imageType(b);
}

async function readPicture(db: Db, path: string | null): Promise<Picture | null> {
  if (!path) return null;
  const { data } = await db.storage.from(BUCKET).download(path);
  const buf = data && Buffer.from(await data.arrayBuffer());
  const type = buf && imageType(buf);
  return buf && type ? { data: buf, type: type.pdf } : null;
}

/** Company Profile with its logo, for printing. */
export async function getIssuer(db: Db, company: number): Promise<Issuer> {
  const { data, error } = await db.from("company_settings").select("*").eq("id", company).single<Company>();
  if (error) throw new Error("Company Profile isn't set up. Run supabase/schema.sql again in the Supabase SQL Editor.");
  return { ...data, logo: await readPicture(db, data.logo_url) };
}

/** Prints the challan from the current data and files it. Returns its path, or null if this company has no such load. */
export async function generateChallan(db: Db, company: number, loadId: string): Promise<string | null> {
  const { data: load } = await db.from("material_loads").select("*").eq("id", loadId).eq("company_id", company).maybeSingle<Load>();
  if (!load) return null;
  const { data: site } = await db.from("sites").select("*, clients(*)").eq("id", load.site_id).single<Site & { clients: Client | null }>();
  if (!site) throw new Error("Site not found");
  const [issuer, entry, dump, vehicle] = await Promise.all([
    getIssuer(db, company), readPicture(db, load.entry_snapshot_url ?? load.snapshot_path), readPicture(db, load.dump_snapshot_url),
    load.vehicle_id ? db.from("vehicles").select("capacity_brass").eq("id", load.vehicle_id).maybeSingle() : null,
  ]);
  const path = filePath(company, "challans", `${load.challan_no}.pdf`);
  await saveFile(db, company, "challan", path, `${load.challan_no} · ${load.plate} · ${load.material}`, challanPdf(issuer, {
    way: "in", no: load.challan_no, at: load.entry_at, plate: load.plate, capacity: vehicle?.data?.capacity_brass ?? load.brass, brass: load.brass, material: load.material, photos: [entry, dump],
  }, site, site.clients));
  const up = await db.from("material_loads").update({ challan_path: path }).eq("id", loadId);
  if (up.error) throw new Error(up.error.message);
  return path;
}

/** Name of the murrum in this company's material list */
export async function murrumName(db: Db, company: number): Promise<string> {
  const { data } = await db.from("material_rates").select("material").eq("company_id", company).eq("kind", "excavation").order("material").limit(1).maybeSingle();
  return data?.material ?? "Murrum / Mud";
}

/** Challan of one truck of murrum leaving the site (CH-EX-00001), with its loading and exit photos. */
export async function generateExcavationChallan(db: Db, company: number, tripId: string): Promise<string | null> {
  const { data: t } = await db.from("excavation_loads").select("*, sites(*, clients(*))").eq("id", tripId).eq("company_id", company).maybeSingle<ExcavationLoad & { sites: Site & { clients: Client | null } }>();
  if (!t) return null;
  const [issuer, material, loading, exit, vehicle] = await Promise.all([
    getIssuer(db, company), murrumName(db, company), readPicture(db, t.loading_snapshot_url), readPicture(db, t.exit_snapshot_url),
    db.from("vehicles").select("capacity_brass").eq("company_id", company).eq("plate_key", t.plate.replace(/[^A-Z0-9]/gi, "").toUpperCase()).maybeSingle(),
  ]);
  const path = filePath(company, "challans", `${t.challan_no}.pdf`);
  await saveFile(db, company, "challan", path, `${t.challan_no} · ${t.plate} · ${material}`, challanPdf(issuer, {
    way: "out", no: t.challan_no, at: t.exit_at, plate: t.plate, capacity: vehicle.data?.capacity_brass ?? t.brass, brass: t.brass, material, photos: [loading, exit],
  }, t.sites, t.sites.clients));
  const up = await db.from("excavation_loads").update({ challan_path: path }).eq("id", tripId);
  if (up.error) throw new Error(up.error.message);
  return path;
}

/** Daily excavator challan: hours only, never the rate. */
export async function generateExcavatorChallan(db: Db, company: number, dayId: string): Promise<string | null> {
  const { data: day } = await db.from("excavator_challans").select("*, sites(*, clients(*))").eq("id", dayId).eq("company_id", company).maybeSingle<ExcavatorDay & { sites: Site & { clients: Client | null } }>();
  if (!day) return null;
  const path = filePath(company, "challans", `${day.challan_no}.pdf`);
  await saveFile(db, company, "challan", path, `${day.challan_no} · ${day.machine_name} · ${day.work_date}`, excavatorChallanPdf(await getIssuer(db, company), day, day.sites, day.sites.clients));
  const up = await db.from("excavator_challans").update({ challan_path: path }).eq("id", dayId);
  if (up.error) throw new Error(up.error.message);
  return path;
}

/** Prints the invoice and files it under bills/. With `print`, only returns a copy that opens the print window. */
export async function generateBill(db: Db, company: number, billId: string): Promise<string>;
export async function generateBill(db: Db, company: number, billId: string, print: true): Promise<Buffer>;
export async function generateBill(db: Db, company: number, billId: string, print = false) {
  const [{ data: bill }, issuer] = await Promise.all([db.from("bills").select("*, clients(*), sites(*)").eq("id", billId).eq("company_id", company).single<Bill & { clients: Client; sites: Site }>(), getIssuer(db, company)]);
  if (!bill) throw new Error("Invoice not found");
  const pdf = billPdf(issuer, bill, bill.sites, bill.clients, print);
  if (print) return pdf;
  // The number can be edited and may contain a slash (RP/26-27/001), so the file is named by both.
  const path = filePath(company, "bills", `${bill.bill_no.replace(/[^\w.-]+/g, "-")}-${billId.slice(0, 8)}.pdf`);
  await saveFile(db, company, "bill", path, `${bill.bill_no} · ${bill.clients.name}`, pdf);
  if (bill.pdf_path && bill.pdf_path !== path) await removeFiles(db, [bill.pdf_path]);
  const up = await db.from("bills").update({ pdf_path: path }).eq("id", billId);
  if (up.error) throw new Error(up.error.message);
  return path;
}

export async function removeFiles(db: Db, paths: string[]) {
  await db.storage.from(BUCKET).remove(paths);
  await db.from("documents").delete().in("path", paths);
}

export async function signedUrl(db: Db, path: string, download: boolean) {
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 300, { download: download ? path.split("/").pop() : undefined });
  if (error) throw new Error("File not found in Storage");
  return data.signedUrl;
}

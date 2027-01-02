import "server-only";
import { adminDb } from "@/lib/supabase/server";
import { billPdf, challanPdf, type Issuer, type Picture } from "@/lib/pdf";
import type { Bill, Client, Company, Doc, Load, Site } from "@/lib/types";

export const BUCKET = "erp-files";
type Db = ReturnType<typeof adminDb>;

export async function saveFile(db: Db, kind: Doc["kind"], path: string, title: string, body: Buffer, contentType = "application/pdf") {
  const up = await db.storage.from(BUCKET).upload(path, body, { contentType, upsert: true, cacheControl: "0" });
  if (up.error) throw new Error(`Could not save to Storage bucket "${BUCKET}": ${up.error.message}`);
  const { error } = await db.from("documents").upsert({ kind, path, title, size_bytes: body.length, created_at: new Date().toISOString() }, { onConflict: "path" });
  if (error) throw new Error(error.message);
}

/** Identify an image by its first bytes; never trust the declared type. */
export function imageType(b: Buffer): { ext: "jpg" | "png"; mime: string; pdf: "JPEG" | "PNG" } | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", mime: "image/jpeg", pdf: "JPEG" };
  if (b.length > 8 && b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return { ext: "png", mime: "image/png", pdf: "PNG" };
  return null;
}

async function readPicture(db: Db, path: string | null): Promise<Picture | null> {
  if (!path) return null;
  const { data } = await db.storage.from(BUCKET).download(path);
  const buf = data && Buffer.from(await data.arrayBuffer());
  const type = buf && imageType(buf);
  return buf && type ? { data: buf, type: type.pdf } : null;
}

/** Company Profile with its logo, for printing. */
export async function getIssuer(db: Db): Promise<Issuer> {
  const { data, error } = await db.from("company_settings").select("*").eq("id", 1).single<Company>();
  if (error) throw new Error("Company Profile isn't set up. Run supabase/schema.sql again in the Supabase SQL Editor.");
  return { ...data, logo: await readPicture(db, data.logo_url) };
}

/** Saved challan, printed again if the Company Profile changed after it was made. */
export async function currentChallan(db: Db, loadId: string): Promise<string | null> {
  const { data: load } = await db.from("material_loads").select("challan_path").eq("id", loadId).maybeSingle();
  if (!load) return null;
  if (load.challan_path) {
    const [doc, company] = await Promise.all([
      db.from("documents").select("created_at").eq("path", load.challan_path).maybeSingle(),
      db.from("company_settings").select("updated_at").eq("id", 1).maybeSingle(),
    ]);
    if (doc.data && (!company.data || Date.parse(doc.data.created_at) >= Date.parse(company.data.updated_at))) return load.challan_path;
  }
  return generateChallan(db, loadId);
}

export async function generateChallan(db: Db, loadId: string): Promise<string> {
  const { data: load, error } = await db.from("material_loads").select("*").eq("id", loadId).single<Load>();
  if (error) throw new Error("Load not found");
  const { data: site } = await db.from("sites").select("*, clients(*)").eq("id", load.site_id).single<Site & { clients: Client | null }>();
  if (!site) throw new Error("Site not found");
  const [issuer, snap, vehicle] = await Promise.all([
    getIssuer(db), readPicture(db, load.snapshot_path),
    load.vehicle_id ? db.from("vehicles").select("capacity_brass").eq("id", load.vehicle_id).maybeSingle() : null,
  ]);
  const path = `challans/${load.challan_no}.pdf`;
  await saveFile(db, "challan", path, `${load.challan_no} · ${load.plate} · ${load.material}`, challanPdf(issuer, load, vehicle?.data?.capacity_brass ?? load.brass, site, site.clients, snap));
  const up = await db.from("material_loads").update({ challan_path: path }).eq("id", loadId);
  if (up.error) throw new Error(up.error.message);
  return path;
}

/** Prints the invoice and files it under bills/. With `print`, only returns a copy that opens the print window. */
export async function generateBill(db: Db, billId: string): Promise<string>;
export async function generateBill(db: Db, billId: string, print: true): Promise<Buffer>;
export async function generateBill(db: Db, billId: string, print = false) {
  const [{ data: bill }, issuer] = await Promise.all([db.from("bills").select("*, clients(*), sites(*)").eq("id", billId).single<Bill & { clients: Client; sites: Site }>(), getIssuer(db)]);
  if (!bill) throw new Error("Invoice not found");
  const pdf = billPdf(issuer, bill, bill.sites, bill.clients, print);
  if (print) return pdf;
  // The number can be edited and may contain a slash (RP/26-27/001), so the file is named by both.
  const path = `bills/${bill.bill_no.replace(/[^\w.-]+/g, "-")}-${billId.slice(0, 8)}.pdf`;
  await saveFile(db, "bill", path, `${bill.bill_no} · ${bill.clients.name}`, pdf);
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

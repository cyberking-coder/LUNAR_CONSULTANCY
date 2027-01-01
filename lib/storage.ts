import "server-only";
import { adminDb } from "@/lib/supabase/server";
import { billPdf, challanPdf } from "@/lib/pdf";
import type { Bill, Client, Doc, Load, Site } from "@/lib/types";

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

export async function generateChallan(db: Db, loadId: string): Promise<string> {
  const { data: load, error } = await db.from("material_loads").select("*").eq("id", loadId).single<Load>();
  if (error) throw new Error("Load not found");
  const { data: site } = await db.from("sites").select("*, clients(*)").eq("id", load.site_id).single<Site & { clients: Client | null }>();
  if (!site) throw new Error("Site not found");
  let snap = null;
  if (load.snapshot_path) {
    const { data } = await db.storage.from(BUCKET).download(load.snapshot_path);
    const buf = data && Buffer.from(await data.arrayBuffer());
    const type = buf && imageType(buf);
    if (buf && type) snap = { data: buf, type: type.pdf };
  }
  const path = `challans/${load.challan_no}.pdf`;
  await saveFile(db, "challan", path, `${load.challan_no} · ${load.plate} · ${load.material}`, challanPdf(load, site, site.clients, snap));
  const up = await db.from("material_loads").update({ challan_path: path }).eq("id", loadId);
  if (up.error) throw new Error(up.error.message);
  return path;
}

export async function generateBill(db: Db, billId: string): Promise<string> {
  const { data: bill } = await db.from("bills").select("*, clients(*), sites(*)").eq("id", billId).single<Bill & { clients: Client; sites: Site }>();
  if (!bill) throw new Error("Bill not found");
  const loads: Load[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("material_loads").select("*").eq("bill_id", billId).order("entry_at").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    loads.push(...(data as Load[]));
    if (data.length < 1000) break;
  }
  const { count } = await db.from("excavation_loads").select("id", { count: "exact", head: true }).eq("bill_id", billId);
  const path = `bills/${bill.bill_no}.pdf`;
  await saveFile(db, "bill", path, `${bill.bill_no} · ${bill.clients.name}`, billPdf(bill, bill.sites, bill.clients, loads, count ?? 0));
  const up = await db.from("bills").update({ pdf_path: path }).eq("id", billId);
  if (up.error) throw new Error(up.error.message);
  return path;
}

export async function signedUrl(db: Db, path: string, download: boolean) {
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 300, { download: download ? path.split("/").pop() : undefined });
  if (error) throw new Error("File not found in Storage");
  return data.signedUrl;
}

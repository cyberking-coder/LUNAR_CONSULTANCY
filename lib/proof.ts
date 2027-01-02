import "server-only";
import { stampPhoto, stampText } from "@/lib/stamp";
import { BUCKET, filePath, imageType, removeFiles } from "@/lib/storage";
import type { adminDb } from "@/lib/supabase/server";
import type { ExcavationLoad, Load, UnregisteredScan } from "@/lib/types";

type Db = ReturnType<typeof adminDb>;
const MAX_PHOTO = 8 * 1024 * 1024;

/** A photo sent as base64, checked by its first bytes. null when none was sent, an error text when it is unusable. */
export function readPhoto(value: unknown, name: string): Buffer | null | string {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return `${name} must be base64 text.`;
  if (value.length > MAX_PHOTO * 1.4) return `${name} is larger than 8 MB.`;
  const data = Buffer.from(value.replace(/^data:[^,]*,/, ""), "base64");
  return imageType(data) ? data : `${name} must be a JPEG or PNG image.`;
}
/** When a photo was taken, from its age in seconds. An age, not a time, so a wrong camera or phone clock doesn't matter. */
export const takenAt = (ageSeconds: unknown) => {
  const age = Number(ageSeconds);
  return new Date(Date.now() - (age > 0 && age <= 3600 ? age * 1000 : 0)).toISOString();
};

/** Stamps and stores a photo. Returns its path. A picture that can't be decoded is refused, because it could never be stamped. */
async function store(db: Db, path: string, photo: Buffer, text: string, again = false): Promise<string> {
  let body: Buffer;
  try { body = stampPhoto(photo, text, again); } catch { throw new Error("The photo is damaged, so it was not saved."); }
  const { error } = await db.storage.from(BUCKET).upload(path, body, { contentType: "image/jpeg", upsert: true, cacheControl: "0" });
  if (error) throw new Error(`Photo not saved: ${error.message}`);
  return path;
}
async function download(db: Db, path: string) {
  const { data } = await db.storage.from(BUCKET).download(path);
  return data && Buffer.from(await data.arrayBuffer());
}
async function siteName(db: Db, id: string) {
  const { data } = await db.from("sites").select("name").eq("id", id).single();
  return (data?.name as string) ?? "";
}
const check = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); };

type Row = Pick<Load, "id" | "challan_no" | "site_id" | "plate" | "material" | "entry_at">;

export async function saveEntry(db: Db, company: number, load: Row, photo: Buffer) {
  const path = await store(db, filePath(company, "snapshots", `${load.challan_no}-entry.jpg`), photo, stampText(load.entry_at, await siteName(db, load.site_id), load.plate));
  check(await db.from("material_loads").update({ entry_snapshot_url: path, snapshot_path: path }).eq("id", load.id));
}
export async function saveDump(db: Db, company: number, load: Row, photo: Buffer, at: string) {
  const path = await store(db, filePath(company, "snapshots", `${load.challan_no}-dump.jpg`), photo, stampText(at, await siteName(db, load.site_id), load.material));
  check(await db.from("material_loads").update({ dump_snapshot_url: path, dump_at: at }).eq("id", load.id));
}
/** The material was corrected: writes the new name on the dump photo. The picture and its time stay as they were. */
export async function restampDump(db: Db, company: number, loadId: string) {
  const { data: load } = await db.from("material_loads").select("*").eq("id", loadId).eq("company_id", company).maybeSingle<Load>();
  if (!load?.dump_snapshot_url || !load.dump_at) return;
  const photo = await download(db, load.dump_snapshot_url);
  if (photo) await store(db, load.dump_snapshot_url, photo, stampText(load.dump_at, await siteName(db, load.site_id), load.material), true);
}

// ---- murrum going out
export type ExcPhoto = "loading" | "exit";
export async function saveExcavationPhoto(db: Db, company: number, trip: ExcavationLoad, kind: ExcPhoto, photo: Buffer, at: string) {
  const path = await store(db, filePath(company, "snapshots", `${trip.challan_no}-${kind}.jpg`), photo, stampText(at, await siteName(db, trip.site_id), trip.plate));
  check(await db.from("excavation_loads").update({ [`${kind}_snapshot_url`]: path }).eq("id", trip.id));
}

// ---- trucks that are not in Vehicle Details yet
export async function saveUnregistered(db: Db, company: number, id: string, kind: "entry" | "dump", photo: Buffer, at?: string) {
  const { data: u } = await db.from("unregistered_scans").select("*").eq("id", id).eq("company_id", company).single<UnregisteredScan>();
  if (!u) return;
  const path = await store(db, filePath(company, "snapshots", `UNREG-${id}-${kind}.jpg`), photo, stampText(at ?? u.scanned_at, await siteName(db, u.site_id), kind === "entry" ? u.plate : u.material ?? "MATERIAL NOT SET"));
  check(await db.from("unregistered_scans").update(kind === "entry" ? { entry_snapshot_url: path } : { dump_snapshot_url: path, dump_at: at }).eq("id", id));
}
/** Moves the photos of an approved truck to its new load, stamped with the corrected plate and the real material. */
export async function adoptPhotos(db: Db, company: number, scanId: string, loadId: string) {
  const [{ data: u }, { data: load }] = await Promise.all([
    db.from("unregistered_scans").select("*").eq("id", scanId).eq("company_id", company).single<UnregisteredScan>(),
    db.from("material_loads").select("*").eq("id", loadId).eq("company_id", company).single<Load>(),
  ]);
  if (!u || !load) return;
  const site = await siteName(db, load.site_id), old: string[] = [];
  for (const kind of ["entry", "dump"] as const) {
    const from = u[`${kind}_snapshot_url`], at = kind === "entry" ? load.entry_at : u.dump_at;
    if (!from || !at || load[`${kind}_snapshot_url`]) continue;
    const photo = await download(db, from);
    if (!photo) continue;
    const path = await store(db, filePath(company, "snapshots", `${load.challan_no}-${kind}.jpg`), photo, stampText(at, site, kind === "entry" ? load.plate : load.material), true);
    check(await db.from("material_loads").update(kind === "entry" ? { entry_snapshot_url: path, snapshot_path: path } : { dump_snapshot_url: path, dump_at: at }).eq("id", loadId));
    check(await db.from("unregistered_scans").update({ [`${kind}_snapshot_url`]: path }).eq("id", scanId));
    old.push(from);
  }
  if (old.length) await removeFiles(db, old);
}

import type { LatLng, Site, Vehicle } from "./types";

// ------------------------------------------------------------- units
/** 1 brass = 100 cubic feet */
export const M3_PER_BRASS = 2.8316846592;
export const SQFT_PER_SQM = 10.7639104;
export const m3ToBrass = (m3: number) => m3 / M3_PER_BRASS;
export const areaToBrass = (areaSqft: number, thicknessIn: number) => (areaSqft * thicknessIn) / 12 / 100;
export const pitVolumeM3 = (s: Pick<Site, "exc_length_m" | "exc_breadth_m" | "exc_depth_m">) =>
  s.exc_length_m * s.exc_breadth_m * s.exc_depth_m;

/** "Site A" finds the site with code SITE-A, or the only site with "Site A" in its name. */
export function findSite<T extends { name: string; code: string }>(sites: T[], text: string): T | undefined {
  const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const want = key(text);
  const exact = sites.find((s) => key(s.code) === want) ?? sites.find((s) => key(s.name) === want);
  const partial = sites.filter((s) => want && key(s.name).includes(want));
  return exact ?? (partial.length === 1 ? partial[0] : undefined);
}

// ------------------------------------------------------- number plates
const DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6" };
const LETTER: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "8": "B", "6": "G" };
const toDigits = (s: string) => s.replace(/[A-Z]/g, (c) => DIGIT[c] ?? c);
const toLetters = (s: string) => s.replace(/\d/g, (c) => LETTER[c] ?? c);

/**
 * Normalise an Indian number plate: "mh12ct0705" -> "MH 12 CT 0705".
 * Full-length plates also get common OCR mix-ups fixed by position (O/0, I/1, ...).
 * Returns null when the text cannot be a plate.
 */
export function normalizePlate(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const bh = s.match(/^(\d{2})BH(\d{4})([A-Z]{1,2})$/);
  if (bh) return `${bh[1]} BH ${bh[2]} ${bh[3]}`;
  let m = s.match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/);
  if (!m && s.length === 10) {
    const fixed = toLetters(s.slice(0, 2)) + toDigits(s.slice(2, 4)) + toLetters(s.slice(4, 6)) + toDigits(s.slice(6));
    m = fixed.match(/^([A-Z]{2})(\d{2})([A-Z]{2})(\d{4})$/);
  }
  if (!m) return null;
  return [m[1], m[2].padStart(2, "0"), m[3], m[4].padStart(4, "0")].filter(Boolean).join(" ");
}

const STATES = new Set("AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS TG UK UP UT WB".split(" "));
/** [district digits, series letters] of the plates that exist, most common first. The number is always 4 digits. */
const SHAPES = [[2, 2], [2, 1], [1, 3], [1, 2], [2, 3], [1, 1]] as const;
/**
 * Find a complete plate inside longer text read by a camera: "INDMH12CTO705" -> "MH 12 CT 0705".
 * Letters and digits that look alike (O/0, I/1, S/5, B/8, ...) are corrected by their position.
 */
export function findPlate(text: string): string | null {
  const s = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const bh = s.match(/\d{2}BH\d{4}[A-Z]{1,2}/);
  if (bh) return normalizePlate(bh[0]);
  const at = (i: number, [d, l]: readonly [number, number], fix: boolean) => {
    const t = s.slice(i, i + d + l + 6);
    const raw = [t.slice(0, 2), t.slice(2, 2 + d), t.slice(2 + d, 2 + d + l), t.slice(2 + d + l)];
    const [state, district, series, number] = fix ? [toLetters(raw[0]), toDigits(raw[1]), toLetters(raw[2]), toDigits(raw[3])] : raw;
    return STATES.has(state) && /^\d+$/.test(district) && /^[A-Z]+$/.test(series) && /^\d{4}$/.test(number) ? `${state} ${district.padStart(2, "0")} ${series} ${number}` : null;
  };
  const starts = [...s].map((_, i) => i);
  const search = (shape: readonly [number, number], fix: boolean) => { for (const i of starts) { const hit = at(i, shape, fix); if (hit) return hit; } return null; };
  // Usual plates first, as written and then corrected. Rarer shapes only as written, or when they are all the text there is.
  const delhi = s.match(/DL\d[A-Z]{3}\d{4}/);
  return search([2, 2], false) ?? (delhi && at(s.indexOf(delhi[0]), [1, 3], false)) ?? search([2, 2], true)
    ?? SHAPES.slice(1).reduce<string | null>((hit, shape) => hit ?? search(shape, false), null)
    ?? SHAPES.slice(1).reduce<string | null>((hit, shape) => hit ?? (s.length === shape[0] + shape[1] + 6 ? at(0, shape, true) : null), null);
}

/** Headings of the two photos on a challan: material coming in, murrum going out. */
export const PROOF_TITLES = {
  in: ["1. Entry Proof (Plate & Time)", "2. Dump Proof (Material & Time)"],
  out: ["1. Loading Proof (Excavator Loading)", "2. Exit Proof (Loaded Vehicle Exiting Gate)"],
} as const;

// ------------------------------------------------- site camera address
/** "192.168.1.5:8080" -> "http://192.168.1.5:8080/video". Throws when the text can't be a camera address. */
export function cameraUrl(raw: string): string {
  let s = raw.trim();
  if (!s) return "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) s += ":8080"; // only the phone's IP: IP Webcam's usual port
  if (!/^[a-z]+:\/\//i.test(s)) s = `http://${s}`;
  if (!/^(https?|rtsp):\/\/[^\s/]+\S*$/i.test(s)) throw new Error("Enter the camera address, for example http://192.168.1.5:8080/video");
  // IP Webcam (8080) and DroidCam (4747) both show their picture at /video.
  return s.replace(/^(http:\/\/[^/]+:(?:8080|4747))\/?$/i, "$1/video");
}
export const isWebStream = (url: string) => /^https?:\/\//i.test(url);

// --------------------------------------------------- compliance expiry
export type Level = "critical" | "warning" | "ok" | "unknown";
export const PUC_INSURANCE_CRITICAL_DAYS = 7;
export const PASSING_WARNING_DAYS = 120;

/** Whole days from today (India time) to a yyyy-mm-dd date. */
export function daysUntil(date: string, now = Date.now()): number {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  return Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
}
export function expiryLevel(kind: "puc" | "insurance" | "passing", date: string | null): Level {
  if (!date) return "unknown";
  const d = daysUntil(date);
  if (d < 0) return "critical";
  if (kind === "passing") return d <= PASSING_WARNING_DAYS ? "warning" : "ok";
  return d <= PUC_INSURANCE_CRITICAL_DAYS ? "critical" : "ok";
}
export function vehicleAlerts(v: Vehicle) {
  return ([["PUC", "puc", v.puc_expiry], ["Insurance", "insurance", v.insurance_expiry], ["Passing", "passing", v.passing_expiry]] as const)
    .map(([label, kind, date]) => ({ label, kind, date, level: expiryLevel(kind, date), days: date ? daysUntil(date) : null }));
}
export function vehicleLevel(v: Vehicle): Level {
  const levels = vehicleAlerts(v).map((a) => a.level);
  return levels.includes("critical") ? "critical" : levels.includes("warning") ? "warning" : levels.includes("unknown") ? "unknown" : "ok";
}

// ------------------------------------------------------- live thresholds
export const thresholds = (demo: boolean) => ({ haltMs: demo ? 10_000 : 600_000, idleMs: demo ? 15_000 : 600_000 });

// -------------------------------------------------------------- routes
export function haversineKm(a: LatLng, b: LatLng): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b[0] - a[0]) * r) / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
/** Where a point is along a route: how far off it, and how much of it is left, in km. */
export function alongRoute(route: LatLng[], p: LatLng): { offKm: number; leftKm: number; totalKm: number } {
  const kx = 111.32 * Math.cos((p[0] * Math.PI) / 180), ky = 111.32;
  let offKm = Infinity, at = 0, done = 0;
  for (let i = 1; i < route.length; i++) {
    const ax = (route[i - 1][1] - p[1]) * kx, ay = (route[i - 1][0] - p[0]) * ky, dx = (route[i][1] - route[i - 1][1]) * kx, dy = (route[i][0] - route[i - 1][0]) * ky;
    const len2 = dx * dx + dy * dy, f = len2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0, len = Math.sqrt(len2);
    const off = Math.hypot(ax + f * dx, ay + f * dy);
    if (off < offKm) { offKm = off; at = done + f * len; }
    done += len;
  }
  return { offKm, leftKm: done - at, totalKm: done };
}
/** Position at fraction t (0..1) along a polyline. */
export function pointAlong(route: LatLng[], t: number): LatLng {
  const legs = route.slice(1).map((p, i) => haversineKm(route[i], p));
  let left = Math.min(1, Math.max(0, t)) * legs.reduce((a, b) => a + b, 0);
  for (let i = 0; i < legs.length; i++) {
    if (left <= legs[i] || i === legs.length - 1) {
      const f = legs[i] ? Math.min(1, left / legs[i]) : 0;
      return [route[i][0] + (route[i + 1][0] - route[i][0]) * f, route[i][1] + (route[i + 1][1] - route[i][1]) * f];
    }
    left -= legs[i];
  }
  return route[0];
}

/** Compass direction from a to b, degrees clockwise from north. */
export function bearing(a: LatLng, b: LatLng): number {
  const r = Math.PI / 180, dl = (b[1] - a[1]) * r;
  const y = Math.sin(dl) * Math.cos(b[0] * r), x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}

// -------------------------------------------------------------- login
/** Short IDs such as LUNAR-01 are stored in Supabase Auth as lunar-01@lunar-erp.local */
export const loginToEmail = (id: string) => (id.includes("@") ? id.trim() : `${id.trim()}@lunar-erp.local`).toLowerCase();

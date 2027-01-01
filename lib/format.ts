const TZ = "Asia/Kolkata";
const num = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const money2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const dateTime = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const time = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit", second: "2-digit" });
const month = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, month: "long", year: "numeric" });

export const n1 = (v: number) => num.format(v);
export const inr = (v: number) => `₹${money.format(v)}`;
/** Built-in PDF fonts have no rupee sign. */
export const inrPdf = (v: number) => `Rs. ${money2.format(v)}`;
export const fmtDate = (v: string | number) => date.format(new Date(v));
export const fmtDateTime = (v: string | number) => dateTime.format(new Date(v));
export const fmtTime = (v: string | number) => time.format(new Date(v));
/** "2026-12" -> "December 2026" */
export const fmtMonth = (ym: string) => month.format(new Date(`${ym}-15T00:00:00Z`));
export const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date()).slice(0, 7);

export function duration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const p = (v: number) => String(v).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}
export function shortDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
export function bytes(b: number): string {
  if (b < 1024) return `${b} B`;
  return b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(2)} MB`;
}

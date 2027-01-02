const TZ = "Asia/Kolkata";
const num = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const money2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const dateTime = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const time = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit", second: "2-digit" });
const clock = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const month = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, month: "long", year: "numeric" });

export const n1 = (v: number) => num.format(v);
export const inr = (v: number) => `₹${money.format(v)}`;
/** 125000 -> "1,25,000.00" */
export const amount2 = (v: number) => money2.format(v);
/** Two decimals at most: 2.5, 3, 2.75 */
export const qty = (v: number) => String(Math.round(Number(v) * 100) / 100);
/** yyyy-mm-dd -> dd/mm/yyyy */
export const dmy = (v: string) => v.slice(0, 10).split("-").reverse().join("/");
export const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

const ONES = "ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN".split(" ");
const TENS = "- - TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY".split(" ");
function words(v: number): string {
  if (v < 20) return ONES[v];
  if (v < 100) return TENS[Math.floor(v / 10)] + (v % 10 ? ` ${ONES[v % 10]}` : "");
  for (const [size, name] of [[10_000_000, "CRORE"], [100_000, "LAKH"], [1000, "THOUSAND"], [100, "HUNDRED"]] as const)
    if (v >= size) return `${words(Math.floor(v / size))} ${name}${v % size ? ` ${words(v % size)}` : ""}`;
  return "";
}
/** 125000.5 -> "RUPEES ONE LAKH TWENTY FIVE THOUSAND AND FIFTY PAISE ONLY." */
export function amountInWords(v: number): string {
  const paise = Math.round(v * 100);
  return `RUPEES ${words(Math.floor(paise / 100))}${paise % 100 ? ` AND ${words(paise % 100)} PAISE` : ""} ONLY.`;
}
export const fmtDate = (v: string | number) => date.format(new Date(v));
/** Days to an expiry date, in words */
export const inDays = (d: number) => (d < 0 ? `expired ${-d} ${d === -1 ? "day" : "days"} ago` : d === 0 ? "expires today" : d > 60 ? `in ${n1(d / 30.4)} months` : `in ${d} ${d === 1 ? "day" : "days"}`);
export const fmtDateTime = (v: string | number) => dateTime.format(new Date(v));
export const fmtTime = (v: string | number) => time.format(new Date(v));
export const fmtClock = (v: string | number) => clock.format(new Date(v));
/** "2026-12" -> "December 2026" */
export const fmtMonth = (ym: string) => month.format(new Date(`${ym}-15T00:00:00Z`));
/** "2026-11" -> "1–30 November 2026" */
export const fmtPeriod = (ym: string) => { const [y, m] = ym.split("-").map(Number); return `1–${new Date(Date.UTC(y, m, 0)).getUTCDate()} ${fmtMonth(ym)}`; };
export const thisMonth = () => todayIst().slice(0, 7);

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

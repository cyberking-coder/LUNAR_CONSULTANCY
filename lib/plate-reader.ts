import { findPlate } from "./domain";

type Line = { text: string; confidence: number; x: number; y: number; w: number; h: number };
export type PlateRead = { plate: string; confidence: number; box: { x: number; y: number; w: number; h: number } };

const MAX_PARTS = 4; // "MH" "12" "CT" "0705"
const near = (a: Line, b: Line) => {
  const h = Math.max(a.h, b.h), gapX = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), gapY = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
  const sameRow = Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < h * 0.5 && gapX < h * 2.5;
  const stacked = gapY < h * 1.2 && -gapX > Math.min(a.w, b.w) * 0.3;
  return sameRow || stacked;
};
/** A plate with all its usual 10 characters beats a shorter one, which may be a part of it. */
const full = (p: PlateRead) => p.plate.replace(/ /g, "").length >= 10;
const better = (a: PlateRead, b: PlateRead | null) => !b || (full(a) === full(b) ? a.confidence > b.confidence : full(a));

/** Top row first, each row from left to right. */
function inReadingOrder(parts: Line[]): Line[] {
  const rows: Line[][] = [];
  for (const l of [...parts].sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2)) {
    const row = rows.at(-1), mid = row && row.reduce((a, r) => a + r.y + r.h / 2, 0) / row.length;
    if (row && Math.abs(l.y + l.h / 2 - mid!) < Math.max(l.h, row[0].h) * 0.5) row.push(l); else rows.push([l]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
}

/** Pick the plate out of the text found in a frame. Parts on two lines or with gaps are joined first: "MH 12" + "CT 0705". */
export function plateFromLines(lines: Line[]): PlateRead | null {
  const seen = new Set<string>();
  let groups = lines.map((_, i) => [i]), best: PlateRead | null = null;
  for (let size = 1; size <= MAX_PARTS && groups.length; size++) {
    const bigger: number[][] = [];
    for (const g of groups) {
      const parts = inReadingOrder(g.map((i) => lines[i]));
      const plate = findPlate(parts.map((l) => l.text).join("")), chars = parts.reduce((a, l) => a + l.text.length, 0);
      const confidence = Math.min(...parts.map((l) => l.confidence)) < 0.4 ? 0 : parts.reduce((a, l) => a + l.confidence * l.text.length, 0) / chars;
      if (plate && confidence > 0) {
        const x = Math.min(...parts.map((l) => l.x)), y = Math.min(...parts.map((l) => l.y));
        const found: PlateRead = { plate, confidence, box: { x, y, w: Math.max(...parts.map((l) => l.x + l.w)) - x, h: Math.max(...parts.map((l) => l.y + l.h)) - y } };
        if (better(found, best)) best = found;
        if (full(found)) continue;
      }
      lines.forEach((l, i) => {
        if (g.includes(i) || !g.some((j) => near(lines[j], l))) return;
        const next = [...g, i].sort((a, b) => a - b), key = next.join();
        if (!seen.has(key)) { seen.add(key); bigger.push(next); }
      });
    }
    groups = bigger;
  }
  return best;
}

/** How the picture is prepared: as it is, grey with even light and less noise, or pure black and white. */
type Look = "plain" | "contrast" | "binary";
const CLEAR = 0.85; // at this confidence no second look is needed

/** Runs the text reader in a background thread, one frame at a time. */
export class PlateReader {
  private worker = new Worker("/ocr-worker.mjs", { type: "module" });
  private next = 1;
  private waiting = new Map<number, { ok: (l: Line[]) => void; fail: (e: Error) => void }>();
  constructor() {
    this.worker.onmessage = ({ data }) => {
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.error) w?.fail(new Error(data.error)); else w?.ok(data.lines);
    };
    this.worker.onerror = () => { this.waiting.forEach((w) => w.fail(new Error("The plate reader could not start. Run npm install again, then reload."))); this.waiting.clear(); };
  }
  private ask(image?: ImageBitmap, look: Look = "plain") {
    return new Promise<Line[]>((ok, fail) => { const id = this.next++; this.waiting.set(id, { ok, fail }); this.worker.postMessage({ id, image, look }, image ? [image] : []); });
  }
  warmUp() { return this.ask(); }
  private turn = 0;
  /** Looks at the picture as it is. If no plate is clear, looks again at versions prepared for dim, uneven or handwritten plates. */
  async read(source: ImageBitmapSource): Promise<PlateRead | null> {
    const first = await this.ask(await createImageBitmap(source));
    let best = plateFromLines(first);
    const sure = () => best && full(best) && best.confidence >= CLEAR;
    if (sure()) return best;
    // An empty gate gets only one extra look, so the picture stays quick.
    const looks: Look[] = first.length ? ["contrast", "binary"] : [(["contrast", "binary"] as const)[this.turn++ % 2]];
    for (const look of looks) {
      const hit = plateFromLines(await this.ask(await createImageBitmap(source), look));
      if (hit && better(hit, best)) best = hit;
      if (sure()) break;
    }
    return best;
  }
  close() { this.worker.terminate(); this.waiting.clear(); }
}

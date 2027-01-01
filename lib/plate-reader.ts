import { findPlate } from "./domain";

type Line = { text: string; confidence: number; x: number; y: number; w: number; h: number };
export type PlateRead = { plate: string; confidence: number; box: { x: number; y: number; w: number; h: number } };

/** Pick the plate out of the text found in a frame, including plates written on two lines. */
export function plateFromLines(lines: Line[]): PlateRead | null {
  const groups: Line[][] = lines.map((l) => [l]);
  for (const a of lines) for (const b of lines) {
    if (a === b) continue;
    const h = Math.max(a.h, b.h);
    const sameRow = Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < h * 0.5 && b.x >= a.x + a.w * 0.5 && b.x - a.x - a.w < h * 2;
    const below = b.y > a.y + a.h * 0.4 && b.y - a.y - a.h < h * 0.8 && Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > Math.min(a.w, b.w) * 0.4;
    if (sameRow || below) groups.push([a, b]);
  }
  let best: PlateRead | null = null;
  for (const g of groups) {
    const plate = findPlate(g.map((l) => l.text).join(""));
    const confidence = Math.min(...g.map((l) => l.confidence));
    if (!plate || (best && best.confidence >= confidence)) continue;
    const x = Math.min(...g.map((l) => l.x)), y = Math.min(...g.map((l) => l.y));
    best = { plate, confidence, box: { x, y, w: Math.max(...g.map((l) => l.x + l.w)) - x, h: Math.max(...g.map((l) => l.y + l.h)) - y } };
  }
  return best;
}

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
  private ask(image?: ImageBitmap) {
    return new Promise<Line[]>((ok, fail) => { const id = this.next++; this.waiting.set(id, { ok, fail }); this.worker.postMessage({ id, image }, image ? [image] : []); });
  }
  warmUp() { return this.ask(); }
  async read(source: ImageBitmapSource): Promise<PlateRead | null> { return plateFromLines(await this.ask(await createImageBitmap(source))); }
  close() { this.worker.terminate(); this.waiting.clear(); }
}

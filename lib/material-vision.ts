/**
 * Recognises a material from its colour and grain, by comparing small squares of the picture
 * with the sample photos the Admin took of each material. Runs on this device.
 * It is deliberately cautious: when the match is unclear it answers null.
 */
export type Sample = { material: string | null; features: number[][] };
const FRAME_W = 640, CELL = 40;
/** Squares further than this from every sample are ignored as "something else". */
const MAX_DISTANCE = 1;
const MIN_SQUARES = 6;

/**
 * One feature vector per square: colour (3), brightness (1), grain at four sizes (4).
 * The crop is always scaled as part of the full frame, so grain measured in a training photo
 * is comparable with grain measured live.
 */
export function squares(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, frameW: number): number[][] {
  const c = document.createElement("canvas");
  c.width = Math.max(CELL, Math.round((sw / frameW) * FRAME_W)); c.height = Math.max(CELL, Math.round((sh / frameW) * FRAME_W));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return featuresOf(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}

export function featuresOf(px: Uint8ClampedArray, W: number, H: number): number[][] {
  const lum = new Float32Array(W * H);
  for (let i = 0; i < lum.length; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const out: number[][] = [];
  for (let y0 = 0; y0 + CELL <= H; y0 += CELL) for (let x0 = 0; x0 + CELL <= W; x0 += CELL) {
    let r = 0, g = 0, b = 0, l = 0;
    for (let y = y0; y < y0 + CELL; y++) for (let x = x0; x < x0 + CELL; x++) { const i = (y * W + x) * 4; r += px[i]; g += px[i + 1]; b += px[i + 2]; l += lum[i / 4]; }
    const n = CELL * CELL, sum = r + g + b + 1, mean = l / n + 8;
    const grain = [1, 3, 8, 16].map((d) => {
      let e = 0, k = 0;
      for (let y = y0; y < y0 + CELL - d; y += 2) for (let x = x0; x < x0 + CELL - d; x += 2) { const p = y * W + x; e += Math.abs(lum[p] - lum[p + d]) + Math.abs(lum[p] - lum[p + d * W]); k += 2; }
      return e / k / mean;
    });
    // Scaled so a difference of about 1 is clearly visible to the eye. Brightness counts least: it changes with the weather.
    out.push([(r / sum - 0.333) / 0.035, (g / sum - 0.333) / 0.02, (b / sum - 0.333) / 0.035, l / n / 130, ...grain.map((e) => Math.log(e + 0.02) / 0.5)].map((v) => Math.round(v * 1000) / 1000));
  }
  return out;
}

const dist = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };

export function classify(frame: number[][], samples: Sample[]): { material: string; confidence: number } | null {
  const votes = new Map<string, number>();
  for (const f of frame) {
    const near = new Map<string | null, number>();
    for (const s of samples) for (const v of s.features) { const d = dist(f, v); if (d < (near.get(s.material) ?? Infinity)) near.set(s.material, d); }
    const ranked = [...near].sort((a, b) => a[1] - b[1]);
    const [first, second] = ranked;
    if (!first || first[0] === null || first[1] > MAX_DISTANCE || (second && first[1] > second[1] * 0.85)) continue;
    votes.set(first[0], (votes.get(first[0]) ?? 0) + 1);
  }
  const total = [...votes.values()].reduce((a, b) => a + b, 0);
  const top = [...votes].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < MIN_SQUARES || top[1] / total < 0.7) return null;
  return { material: top[0], confidence: top[1] / total };
}

// Reads text from camera frames in a background thread, entirely on this device.
// PP-OCRv4 (Apache-2.0): a detector finds text areas, a recogniser reads each one.
import * as ort from "/ocr/ort.wasm.min.mjs";

ort.env.wasm.wasmPaths = "/ocr/";
ort.env.wasm.numThreads = 1;
const MAX_SIDE = 960, REC_H = 48, MAX_BOXES = 12;
let ready;

async function load() {
  const keys = await fetch("/ocr/keys.txt").then((r) => { if (!r.ok) throw new Error("Plate reader files are missing. Run npm install again."); return r.text(); });
  const [det, rec] = await Promise.all(["det", "rec"].map((m) => ort.InferenceSession.create(`/ocr/${m}.onnx`, { executionProviders: ["wasm"] })));
  // Only letters and digits can appear on a plate, so only those are considered.
  const allowed = keys.replace(/\r/g, "").split("\n").map((c, i) => [i + 1, c]).filter(([, c]) => /^[A-Za-z0-9]$/.test(c));
  return { det, rec, allowed };
}

const canvas = (w, h) => new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });

function tensor(ctx, w, h, mean, std) {
  const px = ctx.getImageData(0, 0, w, h).data, n = w * h, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (px[i * 4 + 2 - c] / 255 - mean[c]) / std[c]; // BGR
  return new ort.Tensor("float32", out, [1, 3, h, w]);
}

// ---- preparing the picture: grey, CLAHE (even light), bilateral filter (less noise, sharp edges), adaptive threshold
function clahe(g, w, h, tiles = 8, clip = 3) {
  const tw = Math.ceil(w / tiles), th = Math.ceil(h / tiles), maps = [];
  for (let ty = 0; ty < tiles; ty++) for (let tx = 0; tx < tiles; tx++) {
    const hist = new Float32Array(256), x1 = Math.min(w, (tx + 1) * tw), y1 = Math.min(h, (ty + 1) * th);
    let n = 0;
    for (let y = ty * th; y < y1; y++) for (let x = tx * tw; x < x1; x++) { hist[g[y * w + x]]++; n++; }
    const limit = Math.max(1, (clip * n) / 256), map = new Uint8Array(256);
    let extra = 0, sum = 0;
    for (let i = 0; i < 256; i++) if (hist[i] > limit) { extra += hist[i] - limit; hist[i] = limit; }
    for (let i = 0; i < 256; i++) { sum += hist[i] + extra / 256; map[i] = n ? Math.min(255, (sum * 255) / n) : i; }
    maps.push(map);
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(tiles - 1, y / th - 0.5)), ty = fy | 0, dy = fy - ty, by = Math.min(tiles - 1, ty + 1);
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(tiles - 1, x / tw - 0.5)), tx = fx | 0, dx = fx - tx, bx = Math.min(tiles - 1, tx + 1), v = g[y * w + x];
      out[y * w + x] = (maps[ty * tiles + tx][v] * (1 - dx) + maps[ty * tiles + bx][v] * dx) * (1 - dy) + (maps[by * tiles + tx][v] * (1 - dx) + maps[by * tiles + bx][v] * dx) * dy;
    }
  }
  return out;
}
function bilateral(g, w, h, r = 2, tone = 40) {
  const out = new Uint8Array(g), by = Float32Array.from({ length: 256 }, (_, d) => Math.exp((-d * d) / (2 * tone * tone)));
  const near = [];
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) near.push([y * w + x, Math.exp(-(x * x + y * y) / (2 * r * r))]);
  for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++) {
    const i = y * w + x, c = g[i];
    let sum = 0, all = 0;
    for (const [o, k] of near) { const v = g[i + o], f = k * by[v > c ? v - c : c - v]; sum += v * f; all += f; }
    out[i] = sum / all;
  }
  return out;
}
function threshold(g, w, h, r = 20, below = 12) {
  const sums = new Float64Array((w + 1) * (h + 1)), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row; } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    const mean = (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    out[y * w + x] = g[y * w + x] < mean - below ? 0 : 255;
  }
  return out;
}
function prepare(img, look) {
  const ctx = canvas(img.width, img.height), { width: w, height: h } = img;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, w, h), px = d.data;
  let g = new Uint8Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
  g = bilateral(clahe(g, w, h), w, h);
  if (look === "binary") g = threshold(g, w, h);
  for (let i = 0; i < g.length; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = g[i];
  ctx.putImageData(d, 0, 0);
  return ctx.canvas;
}

async function detect(det, img) {
  const s = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(32, Math.round((img.width * s) / 32) * 32), h = Math.max(32, Math.round((img.height * s) / 32) * 32);
  const ctx = canvas(w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const res = await det.run({ [det.inputNames[0]]: tensor(ctx, w, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) });
  const map = res[det.outputNames[0]].data;
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), boxes = [];
  for (let i = 0; i < map.length; i++) {
    if (seen[i] || map[i] < 0.3) continue;
    let top = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, count = 0, sum = 0;
    stack[top++] = i; seen[i] = 1;
    while (top) {
      const p = stack[--top], x = p % w, y = (p / w) | 0;
      count++; sum += map[p];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [q, ok] of [[p - 1, x > 0], [p + 1, x < w - 1], [p - w, y > 0], [p + w, y < h - 1]]) if (ok && !seen[q] && map[q] >= 0.3) { seen[q] = 1; stack[top++] = q; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (count < 40 || bh < 4 || sum / count < 0.5) continue;
    const d = (bw * bh * 1.7) / (2 * (bw + bh)); // the model marks a shrunken core; grow it back
    const X = img.width / w, Y = img.height / h;
    const bx = Math.max(0, (x0 - d) * X), by = Math.max(0, (y0 - d) * Y);
    boxes.push({ x: bx, y: by, w: Math.min(img.width, (x1 + d) * X) - bx, h: Math.min(img.height, (y1 + d) * Y) - by });
  }
  return boxes.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_BOXES);
}

async function recognise({ rec, allowed }, img, b) {
  const w = Math.min(640, Math.max(48, Math.round((b.w / b.h) * REC_H)));
  const ctx = canvas(Math.max(320, w), REC_H);
  ctx.fillStyle = "#808080"; ctx.fillRect(0, 0, ctx.canvas.width, REC_H);
  ctx.drawImage(img, b.x, b.y, b.w, b.h, 0, 0, w, REC_H);
  const res = await rec.run({ [rec.inputNames[0]]: tensor(ctx, ctx.canvas.width, REC_H, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) });
  const out = res[rec.outputNames[0]], [, steps, classes] = out.dims, p = out.data;
  let text = "", sum = 0, last = -1;
  for (let t = 0; t < steps; t++) {
    const o = t * classes;
    let best = 0, score = p[o], ch = "";
    for (const [i, c] of allowed) if (p[o + i] > score) { best = i; score = p[o + i]; ch = c; }
    if (best && best !== last) { text += ch; sum += score; }
    last = best;
  }
  return { ...b, text: text.toUpperCase(), confidence: text ? sum / text.length : 0 };
}

self.onmessage = async ({ data: { id, image, look } }) => {
  try {
    ready ??= load();
    const m = await ready;
    if (!image) return self.postMessage({ id, lines: [] });
    const lines = [], picture = look === "plain" ? image : prepare(image, look);
    for (const b of await detect(m.det, picture)) { const r = await recognise(m, picture, b); if (r.text) lines.push(r); }
    image.close();
    self.postMessage({ id, lines });
  } catch (e) {
    ready = undefined;
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};

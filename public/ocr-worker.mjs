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

self.onmessage = async ({ data: { id, image } }) => {
  try {
    ready ??= load();
    const m = await ready;
    if (!image) return self.postMessage({ id, lines: [] });
    const lines = [];
    for (const b of await detect(m.det, image)) { const r = await recognise(m, image, b); if (r.text) lines.push(r); }
    image.close();
    self.postMessage({ id, lines });
  } catch (e) {
    ready = undefined;
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};

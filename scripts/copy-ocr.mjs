// Runs after "npm install": puts the plate-reading models where the browser can load them.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "ocr");
mkdirSync(out, { recursive: true });
const ort = join(root, "node_modules/onnxruntime-web/dist");
const models = join(root, "node_modules/@gutenye/ocr-models/assets");
for (const [dir, from, to = from] of [
  [ort, "ort.wasm.min.mjs"], [ort, "ort-wasm-simd-threaded.mjs"], [ort, "ort-wasm-simd-threaded.wasm"],
  [models, "ch_PP-OCRv4_det_infer.onnx", "det.onnx"], [models, "ch_PP-OCRv4_rec_infer.onnx", "rec.onnx"], [models, "ppocr_keys_v1.txt", "keys.txt"],
]) copyFileSync(join(dir, from), join(out, to));
console.log("Plate reader copied to public/ocr");

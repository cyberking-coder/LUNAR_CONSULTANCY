import "server-only";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { GLYPHS, STRIP, WIDTHS } from "./stamp-font";

// Plain JavaScript on purpose: no native library that a locked-down Windows PC could block.
type Pixels = { width: number; height: number; data: Buffer | Uint8Array };
const MAX_SIDE = 1600;
const strip = PNG.sync.read(Buffer.from(STRIP, "base64"));
const starts = WIDTHS.map((_, i) => WIDTHS.slice(0, i).reduce((a, b) => a + b, 0));
/** The bar is added under the picture, so it never hides a number plate. Its height depends only on the width. */
const barHeight = (width: number) => Math.max(20, Math.round(width * 0.05));
const clean = (t: string) => t.normalize("NFKD").toUpperCase().replace(/[–—]/g, "-").split("").filter((c) => GLYPHS.includes(c)).join("").replace(/\s+/g, " ").trim();
const textWidth = (t: string) => [...t].reduce((a, c) => a + WIDTHS[GLYPHS.indexOf(c)], 0);

function decode(b: Buffer): Pixels {
  const img: Pixels = b[0] === 0xff ? jpeg.decode(b, { useTArray: true, maxResolutionInMP: 60, maxMemoryUsageInMB: 1024 }) : PNG.sync.read(b);
  const step = Math.max(img.width, img.height) / MAX_SIDE;
  if (step <= 1) return img;
  const width = Math.round(img.width / step), height = Math.round(img.height / step), data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * step), x1 = Math.min(img.width, Math.max(x0 + 1, Math.floor((x + 1) * step)));
    const y0 = Math.floor(y * step), y1 = Math.min(img.height, Math.max(y0 + 1, Math.floor((y + 1) * step)));
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) sum += img.data[(j * img.width + i) * 4 + c];
      data[(y * width + x) * 4 + c] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return { width, height, data };
}

/** DATE | TIME (IST) | SITE | PLATE or MATERIAL */
export function stampText(at: string | number, site: string, last: string): string {
  const d = new Date(at), f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...o }).format(d);
  const head = `${f({ day: "2-digit", month: "short", year: "numeric" })} | ${f({ hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true })} (IST)`;
  const name = clean(site), short = name.length > 44 ? `${name.slice(0, 42).trim()}..` : name;
  return [clean(head), short, clean(last)].filter(Boolean).join(" | ");
}

/** Adds the dark bar with the text below a JPEG or PNG. With `again`, replaces the bar of a picture stamped before. */
export function stampPhoto(photo: Buffer, text: string, again = false): Buffer {
  const img = decode(photo), { width } = img, bar = barHeight(width);
  const body = again ? img.height - bar : img.height, height = body + bar;
  const data = Buffer.alloc(width * height * 4, 255);
  Buffer.from(img.data.buffer, img.data.byteOffset, width * body * 4).copy(data);
  const put = (x: number, y: number, c: [number, number, number], a: number) => {
    const i = (y * width + x) * 4;
    for (let k = 0; k < 3; k++) data[i + k] = data[i + k] * (1 - a) + c[k] * a;
  };
  const edge = Math.max(2, Math.round(bar * 0.06));
  for (let y = body; y < height; y++) for (let x = 0; x < width; x++) put(x, y, y < body + edge ? [255, 90, 31] : [11, 13, 16], 1);

  const scale = Math.min((bar * 0.72) / strip.height, (width * 0.97) / textWidth(text)), tall = strip.height * scale;
  let left = (width - textWidth(text) * scale) / 2;
  const top = body + edge + (bar - edge - tall) / 2;
  for (const c of text) {
    const g = GLYPHS.indexOf(c), from = starts[g], w = WIDTHS[g];
    for (let y = Math.floor(top); y < Math.min(height, top + tall); y++) for (let x = Math.floor(left); x < Math.min(width, left + w * scale); x++) {
      // Average of the strip under this pixel, four samples each way
      let a = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const u = Math.floor((x + (i + 0.5) / 4 - left) / scale), v = Math.floor((y + (j + 0.5) / 4 - top) / scale);
        if (u >= 0 && u < w && v >= 0 && v < strip.height) a += strip.data[(v * strip.width + from + u) * 4];
      }
      if (a && x >= 0) put(x, y, [255, 255, 255], a / 4080);
    }
    left += w * scale;
  }
  return jpeg.encode({ width, height, data }, 86).data;
}

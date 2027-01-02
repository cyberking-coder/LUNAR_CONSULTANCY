/**
 * Animated quarry at dusk for the sign-in and home screens, drawn on one <canvas>.
 * It shows until public/media/site-bg.mp4 exists. Lengths inside machines are metres; y grows downwards.
 */
type G = CanvasRenderingContext2D;
type Part = { img: HTMLCanvasElement; x: number; y: number; w: number; h: number };
type Grain = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; floor: number };
type Puff = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; grow: number; alpha: number };
type Ring = { x: number; y: number; life: number; k: number };
type Layer = { k: number; haze: number; depth: number; ground: (x: number) => number; still?: HTMLCanvasElement };

const TAU = Math.PI * 2, HAZE = "#7a4a33", DARK = "#0d0c0d";
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => { const x = clamp(t); return x * x * (3 - 2 * x); };
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return `#${x.map((v, i) => Math.round(lerp(v, y[i], t)).toString(16).padStart(2, "0")).join("")}`; };
/** Repeatable random numbers, so the ground looks the same after a resize. */
const seeded = (s: number) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };

function canvas(w: number, h: number): [HTMLCanvasElement, G] {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return [c, c.getContext("2d")!];
}
/** Draws a machine part once, at the size it will be shown. */
function part(x0: number, y0: number, x1: number, y1: number, res: number, draw: (g: G) => void): Part {
  const [img, g] = canvas((x1 - x0) * res, (y1 - y0) * res);
  g.scale(res, res); g.translate(-x0, -y0); g.lineJoin = g.lineCap = "round";
  draw(g);
  return { img, x: x0, y: y0, w: img.width / res, h: img.height / res };
}
const put = (g: G, p: Part) => g.drawImage(p.img, p.x, p.y, p.w, p.h);
const poly = (g: G, pts: number[]) => { g.beginPath(); for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); };
/** Paint lit from a low sun: bright along the top edge, falling into shadow. */
function paint(g: G, color: string, y0: number, y1: number, haze: number) {
  const f = g.createLinearGradient(0, y0, 0, y1), c = (x: string) => mix(x, HAZE, haze);
  f.addColorStop(0, c(mix(color, "#ffcf92", 0.16))); f.addColorStop(0.1, c(mix(color, DARK, 0.2))); f.addColorStop(0.5, c(mix(color, DARK, 0.58))); f.addColorStop(1, c(mix(color, DARK, 0.84)));
  return f;
}
const rim = (g: G, haze: number, width = 0.045) => { g.strokeStyle = `rgba(255,196,130,${0.75 - haze * 0.5})`; g.lineWidth = width; };
function glass(g: G, y0: number, y1: number, haze: number) {
  const f = g.createLinearGradient(0, y0, 0.9, y1);
  f.addColorStop(0, mix("#e9a765", HAZE, haze)); f.addColorStop(0.35, mix("#4b4a52", HAZE, haze)); f.addColorStop(1, mix("#14161b", HAZE, haze));
  return f;
}

// --------------------------------------------------------------- excavators
type Digger = { under: Part; house: Part; boom: Part; stick: Part; tool: Part; f: number; hammer: boolean; steel: string; rod: string };
const BOOM = 5.7, STICK = 2.9;
function digger(res: number, color: string, size: number, haze: number, hammer = false): Digger {
  const f = { 70: 0.7, 110: 0.82, 210: 1, 220: 1.08 }[size] ?? 1, r = res * f, c = (x: string) => mix(x, HAZE, haze);
  const under = part(-2.3, -1.15, 2.3, 0.1, r, (g) => {
    g.fillStyle = c("#0f0f11"); g.beginPath(); g.roundRect(-2.15, -0.92, 4.3, 0.92, 0.45); g.fill();
    g.fillStyle = c("#1f2023"); g.beginPath(); g.roundRect(-1.95, -0.74, 3.9, 0.56, 0.28); g.fill();
    for (let x = -2; x <= 2.01; x += 0.235) { g.fillStyle = c("#2b2c30"); g.fillRect(x - 0.06, -0.95, 0.12, 0.06); g.fillStyle = c("#08080a"); g.fillRect(x - 0.06, -0.05, 0.12, 0.07); }
    for (const [x, q] of [[-1.72, 0.34], [1.72, 0.34]]) { g.fillStyle = c("#34353a"); g.beginPath(); g.arc(x, -0.46, q, 0, TAU); g.fill(); g.fillStyle = c("#131316"); g.beginPath(); g.arc(x, -0.46, q * 0.5, 0, TAU); g.fill(); }
    for (let i = -3; i <= 3; i++) { g.fillStyle = c("#2c2d31"); g.beginPath(); g.arc(i * 0.42, -0.2, 0.13, 0, TAU); g.fill(); }
    g.fillStyle = paint(g, mix(color, DARK, 0.25), -0.7, -0.3, haze); g.fillRect(-1.25, -0.62, 2.5, 0.24);
    g.fillStyle = c("#1a1b1e"); g.fillRect(-0.75, -1.12, 1.5, 0.25);
    rim(g, haze, 0.03); g.beginPath(); g.moveTo(-1.75, -0.93); g.lineTo(1.75, -0.93); g.stroke();
  });
  const house = part(-2.9, -2.35, 1.9, 0.1, r, (g) => {
    // counterweight and engine bay
    g.fillStyle = paint(g, color, -1.5, 0, haze);
    g.beginPath(); g.moveTo(-2.62, -0.18); g.quadraticCurveTo(-2.85, -0.9, -2.55, -1.3); g.quadraticCurveTo(-2.45, -1.46, -2.1, -1.46); g.lineTo(0.15, -1.4); g.lineTo(0.15, -0.05); g.lineTo(-2.4, -0.05); g.closePath(); g.fill();
    g.fillStyle = c("#141518"); g.fillRect(-1.55, -1.1, 1.05, 0.62); g.strokeStyle = c("#33343a"); g.lineWidth = 0.035;
    for (let y = -1.0; y < -0.5; y += 0.12) { g.beginPath(); g.moveTo(-1.5, y); g.lineTo(-0.55, y); g.stroke(); }
    g.strokeStyle = c(mix(color, DARK, 0.6)); g.lineWidth = 0.03; g.beginPath(); g.moveTo(-1.75, -1.44); g.lineTo(-1.75, -0.08); g.moveTo(-0.35, -1.42); g.lineTo(-0.35, -0.06); g.stroke();
    g.fillStyle = c("#101114"); g.fillRect(-1.3, -1.85, 0.16, 0.42); g.fillRect(-0.9, -1.56, 0.8, 0.14); // exhaust, hood rail
    g.fillStyle = c("#1a1a1d"); g.fillRect(-2.5, -0.2, 4.1, 0.2);
    g.fillStyle = c("#16171a"); g.font = "700 0.46px 'Barlow Condensed', sans-serif"; g.textAlign = "center"; g.fillText(String(size), -2.15, -0.66);
    // cab
    g.fillStyle = paint(g, color, -2.25, 0, haze); g.beginPath(); g.moveTo(0.1, -0.05); g.lineTo(0.1, -2.05); g.quadraticCurveTo(0.12, -2.22, 0.32, -2.22); g.lineTo(1.16, -2.22); g.quadraticCurveTo(1.34, -2.2, 1.42, -1.95); g.lineTo(1.68, -0.85); g.lineTo(1.62, -0.05); g.closePath(); g.fill();
    g.fillStyle = glass(g, -2.1, -0.6, haze); poly(g, [0.24, -0.78, 0.24, -2.02, 0.78, -2.05, 0.78, -0.78]); g.fill(); poly(g, [0.88, -0.66, 0.88, -2.05, 1.18, -2.05, 1.3, -1.9, 1.55, -0.84, 1.52, -0.66]); g.fill();
    g.fillStyle = `rgba(255,214,150,${0.2 - haze * 0.15})`; poly(g, [0.94, -0.9, 1.12, -1.96, 1.22, -1.96, 1.1, -0.9]); g.fill();
    g.fillStyle = c("#0b0b0d"); g.beginPath(); g.arc(0.72, -1.3, 0.15, 0, TAU); g.fill(); g.fillRect(0.5, -1.18, 0.4, 0.42); // operator
    rim(g, haze); g.beginPath(); g.moveTo(-2.55, -1.3); g.quadraticCurveTo(-2.45, -1.46, -2.1, -1.46); g.lineTo(0.1, -1.41); g.moveTo(0.2, -2.21); g.lineTo(1.16, -2.22); g.quadraticCurveTo(1.34, -2.2, 1.42, -1.95); g.lineTo(1.66, -0.9); g.stroke();
  });
  const boom = part(-0.5, -1.75, 6.1, 0.55, r, (g) => {
    g.fillStyle = paint(g, color, -1.5, 0.35, haze);
    g.beginPath(); g.moveTo(-0.24, 0.1); g.quadraticCurveTo(-0.3, -0.25, 0.05, -0.3); g.quadraticCurveTo(1.5, -1.0, 2.35, -1.42); g.quadraticCurveTo(2.8, -1.58, 3.25, -1.32); g.lineTo(5.72, -0.22); g.quadraticCurveTo(5.95, -0.02, 5.72, 0.16);
    g.quadraticCurveTo(4.2, -0.3, 2.95, -0.72); g.quadraticCurveTo(2.6, -0.82, 2.2, -0.62); g.quadraticCurveTo(1.1, 0.0, 0.1, 0.25); g.closePath(); g.fill();
    g.strokeStyle = c(mix(color, DARK, 0.62)); g.lineWidth = 0.04; g.beginPath(); g.moveTo(0.3, -0.05); g.quadraticCurveTo(1.6, -0.55, 2.5, -1.06); g.quadraticCurveTo(3.4, -0.9, 5.5, -0.05); g.stroke();
    rim(g, haze, 0.06); g.beginPath(); g.moveTo(0.05, -0.3); g.quadraticCurveTo(1.5, -1.0, 2.35, -1.42); g.quadraticCurveTo(2.8, -1.58, 3.25, -1.32); g.lineTo(5.72, -0.22); g.stroke();
    g.fillStyle = c("#1b1c1f"); for (const [x, y] of [[0, 0], [5.7, 0], [2.6, -1.3]]) { g.beginPath(); g.arc(x, y, 0.11, 0, TAU); g.fill(); }
  });
  const stick = part(-1.0, -0.6, 3.2, 0.4, r, (g) => {
    g.fillStyle = paint(g, color, -0.5, 0.3, haze); poly(g, [-0.82, -0.3, -0.5, -0.46, 0.4, -0.42, 2.95, -0.13, 2.98, 0.12, 0.3, 0.26, -0.2, 0.2]); g.fill();
    rim(g, haze, 0.05); g.beginPath(); g.moveTo(-0.5, -0.46); g.lineTo(0.4, -0.42); g.lineTo(2.95, -0.13); g.stroke();
    g.fillStyle = c("#1b1c1f"); for (const x of [0, 2.9]) { g.beginPath(); g.arc(x, 0, 0.1, 0, TAU); g.fill(); }
  });
  const tool = hammer
    ? part(-0.5, -0.3, 0.5, 2.5, r, (g) => {
      g.fillStyle = paint(g, mix(color, DARK, 0.35), -0.2, 1.7, haze); poly(g, [-0.3, -0.12, 0.3, -0.12, 0.27, 1.45, 0.17, 1.62, -0.17, 1.62, -0.27, 1.45]); g.fill();
      g.fillStyle = c("#101114"); g.fillRect(-0.16, 0.4, 0.32, 0.6); g.fillStyle = c("#7b7d83"); poly(g, [-0.08, 1.6, 0.08, 1.6, 0.06, 2.25, 0, 2.42, -0.06, 2.25]); g.fill();
      rim(g, haze, 0.05); g.beginPath(); g.moveTo(0.3, -0.1); g.lineTo(0.27, 1.45); g.stroke();
    })
    : part(-1.3, -0.4, 0.55, 1.5, r, (g) => {
      g.fillStyle = paint(g, mix("#4a4b50", color, 0.25), -0.3, 1.4, haze); g.beginPath(); g.moveTo(-0.2, -0.16); g.lineTo(0.3, -0.05); g.lineTo(0.36, 1.1); g.lineTo(0.16, 1.2); g.quadraticCurveTo(-0.72, 1.36, -1.0, 0.72); g.quadraticCurveTo(-1.08, 0.2, -0.2, -0.16); g.closePath(); g.fill();
      g.strokeStyle = c("#8d8f95"); g.lineWidth = 0.05; g.beginPath(); g.moveTo(0.33, 0.35); g.lineTo(0.37, 1.12); g.stroke();
      g.fillStyle = c("#a0a2a8"); for (let i = 0; i < 3; i++) { poly(g, [0.1 + i * 0.1, 1.08, 0.22 + i * 0.1, 1.06, 0.24 + i * 0.1, 1.42]); g.fill(); }
      rim(g, haze, 0.05); g.beginPath(); g.moveTo(-0.2, -0.16); g.quadraticCurveTo(-1.08, 0.2, -1.0, 0.72); g.stroke();
    });
  return { under, house, boom, stick, tool, f, hammer, steel: c("#3a3b40"), rod: c("#c9ccd2") };
}
/** One dig-lift-swing-dump cycle: [time, reach, height, bucket angle, swing 0..1] from the boom foot */
const DIG: number[][] = [[0, 7.1, 0.9, 0.55, 0], [0.13, 7.0, 1.75, 0.35, 0], [0.34, 4.3, 1.7, -0.9, 0], [0.46, 4.5, -1.5, -1.25, 0], [0.62, 5.3, -2.7, -1.2, 1], [0.72, 5.9, -2.9, 0.75, 1], [0.78, 5.9, -2.8, 0.8, 1], [0.93, 6.6, -0.8, 0.6, 0], [1, 7.1, 0.9, 0.55, 0]];
function along(keys: number[][], t: number): number[] {
  let i = 1; while (i < keys.length - 1 && keys[i][0] < t) i++;
  const a = keys[i - 1], b = keys[i], f = ease((t - a[0]) / (b[0] - a[0]));
  return a.map((v, j) => lerp(v, b[j], f));
}
function cylinder(g: G, d: Digger, x0: number, y0: number, x1: number, y1: number, w = 0.15) {
  const mx = lerp(x0, x1, 0.56), my = lerp(y0, y1, 0.56);
  g.lineCap = "round"; g.strokeStyle = d.rod; g.lineWidth = w * 0.5; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  g.strokeStyle = d.steel; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(mx, my); g.stroke();
}
/** Draws the machine standing at 0,0 and returns where its bucket or chisel tip is. */
function drawDigger(g: G, d: Digger, reach: number, height: number, tilt: number, swing: number, full: number, load: string): [number, number] {
  const side = lerp(1, 0.42, swing); // turning away from us shortens everything that points forward
  put(g, d.under);
  const arm = () => {
    const px = 0.35, py = -1.55, r = clamp(Math.hypot(reach, height), 3, BOOM + STICK - 0.05), base = Math.atan2(height, reach);
    const a = base - Math.acos(clamp((BOOM * BOOM + r * r - STICK * STICK) / (2 * BOOM * r), -1, 1));
    const ex = Math.cos(a) * BOOM, ey = Math.sin(a) * BOOM, tx = Math.cos(base) * r, ty = Math.sin(base) * r, b = Math.atan2(ty - ey, tx - ex);
    g.save(); g.scale(side, 1); g.translate(px, py);
    const on = (x: number, y: number, ang: number, ox = 0, oy = 0): [number, number] => [ox + x * Math.cos(ang) - y * Math.sin(ang), oy + x * Math.sin(ang) + y * Math.cos(ang)];
    cylinder(g, d, 0.75, 0.5, ...on(2.5, -0.95, a), 0.2);
    g.save(); g.translate(tx, ty); g.rotate(d.hammer ? 0 : tilt);
    if (full > 0) { g.fillStyle = load; g.beginPath(); g.ellipse(-0.25, 0.28, 0.58, 0.3 * full, -0.15, 0, TAU); g.fill(); }
    put(g, d.tool); g.restore();
    g.save(); g.translate(ex, ey); g.rotate(b); put(g, d.stick); g.restore();
    cylinder(g, d, ...on(0.3, -0.36, b, ex, ey), ...(d.hammer ? [tx - 0.24, ty + 0.05] as [number, number] : on(-0.34, 0.06, tilt, tx, ty)), 0.13);
    g.save(); g.rotate(a); put(g, d.boom); g.restore();
    cylinder(g, d, ...on(2.7, -1.42, a), ...on(-0.7, -0.36, b, ex, ey), 0.17);
    g.restore();
    return [(px + tx) * side, py + ty] as [number, number];
  };
  g.save(); g.translate(0, -0.98); g.scale(lerp(1, 0.74, swing), 1); put(g, d.house); g.restore();
  const tip = arm();
  return [tip[0] * d.f, (tip[1] + (d.hammer ? 2.4 : 1.1)) * d.f];
}

// ------------------------------------------------------------------ tippers
type Tipper = { cab: Part; frame: Part; bed: Part; wheel: Part; heap: Part; axles: number[]; len: number; bedLen: number; color: string };
function tipper(res: number, wheels: 6 | 10 | 12, cabColor: string, bedColor: string, load: string, haze: number): Tipper {
  const len = { 6: 6.7, 10: 8.3, 12: 9.4 }[wheels], axles = { 6: [1.35, 5.45], 10: [1.1, 2.45, 7.0], 12: [1.1, 2.45, 6.6, 8.05] }[wheels], bedLen = len - 2.55;
  const c = (x: string) => mix(x, HAZE, haze), X = len - 2.15;
  const wheel = part(-0.56, -0.56, 0.56, 0.56, res, (g) => {
    g.fillStyle = c("#0b0b0c"); g.beginPath(); g.arc(0, 0, 0.53, 0, TAU); g.fill(); g.strokeStyle = c("#26272a"); g.lineWidth = 0.05; g.beginPath(); g.arc(0, 0, 0.45, 0, TAU); g.stroke();
    g.fillStyle = c("#6a6c72"); g.beginPath(); g.arc(0, 0, 0.29, 0, TAU); g.fill(); g.fillStyle = c("#2a2b2f"); g.beginPath(); g.arc(0, 0, 0.13, 0, TAU); g.fill();
    for (let i = 0; i < 8; i++) { g.fillStyle = c("#17181a"); g.beginPath(); g.arc(Math.cos(i * TAU / 8) * 0.21, Math.sin(i * TAU / 8) * 0.21, 0.035, 0, TAU); g.fill(); }
  });
  const frame = part(0, -1.35, len, -0.3, res, (g) => {
    g.fillStyle = c("#15161a"); g.fillRect(0.25, -1.16, len - 1.2, 0.28); g.fillRect(0.1, -0.95, 0.12, 0.4);
    g.fillStyle = c("#202226"); g.beginPath(); g.roundRect(wheels === 6 ? 2.3 : 3.4, -0.98, 1.3, 0.52, 0.1); g.fill(); // fuel tank
    g.strokeStyle = c("#1a1b1f"); g.lineWidth = 0.08; for (const a of axles) { g.beginPath(); g.arc(a, -0.53, 0.64, Math.PI * 1.08, Math.PI * 1.92); g.stroke(); }
    g.fillStyle = "#c8281e"; g.fillRect(0.06, -0.98, 0.08, 0.16);
  });
  const cab = part(X - 0.15, -3.3, len + 0.35, -0.3, res, (g) => {
    g.fillStyle = paint(g, cabColor, -3.1, -0.5, haze);
    g.beginPath(); g.moveTo(X, -0.62); g.lineTo(X, -2.85); g.quadraticCurveTo(X + 0.02, -3.08, X + 0.3, -3.08); g.lineTo(len - 0.5, -3.08); g.quadraticCurveTo(len - 0.24, -3.06, len - 0.18, -2.8); g.lineTo(len + 0.02, -1.5); g.lineTo(len + 0.04, -0.62); g.closePath(); g.fill();
    g.fillStyle = glass(g, -2.9, -1.6, haze); poly(g, [X + 0.5, -1.72, X + 0.5, -2.72, len - 0.62, -2.76, len - 0.42, -1.72]); g.fill(); // door window
    g.fillStyle = glass(g, -3.0, -1.5, haze); poly(g, [len - 0.3, -2.84, len - 0.19, -2.78, len - 0.01, -1.62, len - 0.16, -1.62]); g.fill(); // windscreen edge
    g.fillStyle = c("#101114"); poly(g, [len - 0.42, -3.04, len + 0.16, -2.88, len + 0.14, -2.78, len - 0.3, -2.88]); g.fill(); g.fillRect(len - 0.06, -2.5, 0.1, 0.55); // visor, mirror
    g.strokeStyle = c(mix(cabColor, DARK, 0.6)); g.lineWidth = 0.035; g.beginPath(); g.moveTo(X + 0.42, -2.8); g.lineTo(X + 0.42, -0.95); g.moveTo(len - 0.34, -1.7); g.lineTo(len - 0.3, -0.95); g.moveTo(X + 0.05, -1.45); g.lineTo(len, -1.45); g.stroke();
    g.fillStyle = c("#1b1c20"); g.beginPath(); g.roundRect(len - 0.62, -0.92, 0.74, 0.46, 0.08); g.fill(); g.fillRect(X, -0.72, 0.5, 0.24); // bumper, step
    g.fillStyle = "#ffe9b8"; g.beginPath(); g.roundRect(len - 0.07, -1.14, 0.13, 0.26, 0.05); g.fill();
    g.fillStyle = "#ff9b3d"; g.fillRect(len - 0.16, -1.12, 0.06, 0.1);
    rim(g, haze); g.beginPath(); g.moveTo(X + 0.06, -3.0); g.quadraticCurveTo(X + 0.12, -3.08, X + 0.3, -3.08); g.lineTo(len - 0.5, -3.08); g.quadraticCurveTo(len - 0.24, -3.06, len - 0.18, -2.8); g.stroke();
  });
  const bed = part(-0.45, -2.0, bedLen + 1.3, 0.25, res, (g) => {
    g.fillStyle = paint(g, bedColor, -1.6, 0.1, haze); poly(g, [-0.28, -1.34, bedLen - 0.05, -1.5, bedLen, 0, 0, 0.02]); g.fill();
    poly(g, [bedLen - 0.1, -1.5, bedLen + 0.05, -1.95, bedLen + 1.1, -1.88, bedLen + 1.1, -1.76, bedLen + 0.15, -1.76, bedLen + 0.02, -1.2]); g.fill(); // cab guard
    for (let x = 0.55; x < bedLen - 0.3; x += 0.78) { g.fillStyle = c(mix(bedColor, DARK, 0.5)); g.fillRect(x, -1.33, 0.13, 1.3); g.fillStyle = `rgba(255,205,150,${0.3 - haze * 0.2})`; g.fillRect(x, -1.33, 0.03, 1.3); }
    g.fillStyle = c(mix(bedColor, DARK, 0.55)); g.fillRect(0, -0.1, bedLen, 0.14); g.fillRect(-0.2, -1.42, bedLen + 0.15, 0.12);
    rim(g, haze, 0.05); g.beginPath(); g.moveTo(-0.28, -1.36); g.lineTo(bedLen - 0.08, -1.51); g.lineTo(bedLen + 0.05, -1.95); g.lineTo(bedLen + 1.1, -1.88); g.stroke();
  });
  const heap = part(-0.2, -1.2, bedLen, 0.1, res, (g) => {
    const rnd = seeded(77); g.fillStyle = paint(g, load, -0.8, 0.1, haze); g.beginPath(); g.moveTo(0, 0.05);
    for (let x = 0; x <= bedLen - 0.1; x += 0.22) g.lineTo(x, -0.72 * Math.sin((x / (bedLen - 0.1)) * Math.PI) ** 0.6 - rnd() * 0.07);
    g.lineTo(bedLen - 0.1, 0.05); g.closePath(); g.fill();
    for (let i = 0; i < 60; i++) { g.fillStyle = rnd() > 0.5 ? "rgba(255,220,170,.28)" : "rgba(0,0,0,.25)"; g.fillRect(0.3 + rnd() * (bedLen - 0.8), -rnd() * 0.45, 0.07, 0.05); }
  });
  return { cab, frame, bed, wheel, heap, axles, len, bedLen, color: load };
}
/** Draws a tipper whose rear end is at 0,0, facing right. */
function drawTipper(g: G, t: Tipper, rolled: number, tip: number, full: number, bump: number) {
  const a = tip * 0.84;
  g.save(); g.translate(0, bump);
  if (tip > 0.01) { // the ram that lifts the body
    const fx = 0.5 + Math.cos(a) * (t.bedLen - 0.5), fy = -1.22 - Math.sin(a) * (t.bedLen - 0.5);
    g.lineCap = "round"; g.strokeStyle = "#b9bcc2"; g.lineWidth = 0.13; g.beginPath(); g.moveTo(t.bedLen - 0.25, -1.05); g.lineTo(fx, fy); g.stroke();
    g.strokeStyle = "#3b3d42"; g.lineWidth = 0.24; g.beginPath(); g.moveTo(t.bedLen - 0.25, -1.05); g.lineTo(lerp(t.bedLen - 0.25, fx, 0.45), lerp(-1.05, fy, 0.45)); g.stroke();
  }
  put(g, t.frame);
  g.save(); g.translate(0.5, -1.22); g.rotate(-a);
  if (full > 0.02) { g.save(); g.translate(0, -1.32); g.scale(lerp(0.55, 1, full), full); put(g, t.heap); g.restore(); }
  put(g, t.bed);
  g.save(); g.translate(-0.26, -1.34); g.rotate(tip * 0.75); g.fillStyle = "#17181b"; poly(g, [-0.05, 0, 0.07, 0, 0.32, 1.33, 0.2, 1.36]); g.fill(); g.restore(); // tailgate swings open
  g.restore();
  put(g, t.cab);
  g.restore();
  for (const x of t.axles) { g.save(); g.translate(x, -0.53 + bump * 0.2); g.rotate(rolled / 0.53); put(g, t.wheel); g.restore(); }
}

// -------------------------------------------------------------------- scene
const SAND = "#b98d58", CRUSH = "#8b8a87", MURRUM = "#a3512e";
type Work = { d: Digger; x: number; layer: Layer; period: number; shift: number; load: string; wasOpen: boolean; label: string; hit: number };
type Run = { t: Tipper; layer: Layer; x: number; dir: 1 | -1; speed: number; rolled: number; stopAt: number | null; phase: number; clock: number; wait: number; pile: number; label: string };

export function startScene(el: HTMLCanvasElement, still: boolean): () => void {
  const g = el.getContext("2d", { alpha: false });
  if (!g) return () => {};
  let W = 0, H = 0, quality = 1, scale = 1, frame = 0, last = 0, time = 0, slow = 0, frames = 0;
  let layers: Layer[] = [], works: Work[] = [], runs: Run[] = [], sky: HTMLCanvasElement | null = null, far: HTMLCanvasElement | null = null, veil: HTMLCanvasElement | null = null;
  let grains: Grain[] = [], puffs: Puff[] = [], rings: Ring[] = [];
  let mx = 0, px = 0;
  const [soft, sg] = canvas(64, 64);
  { const f = sg.createRadialGradient(32, 32, 0, 32, 32, 32); f.addColorStop(0, "rgba(222,172,122,1)"); f.addColorStop(0.45, "rgba(196,142,98,.42)"); f.addColorStop(1, "rgba(170,120,84,0)"); sg.fillStyle = f; sg.fillRect(0, 0, 64, 64); }
  const [beam, bg] = canvas(256, 96);
  { const f = bg.createRadialGradient(0, 48, 2, 0, 48, 250); f.addColorStop(0, "rgba(255,232,180,.85)"); f.addColorStop(0.3, "rgba(255,214,150,.28)"); f.addColorStop(1, "rgba(255,200,130,0)"); bg.fillStyle = f; poly(bg, [0, 42, 256, 0, 256, 96, 0, 54]); bg.filter = "blur(5px)"; bg.fill(); }

  const puff = (x: number, y: number, k: number, n: number, alpha = 0.16, rise = 0.5) => {
    for (let i = 0; i < n && puffs.length < 170; i++) puffs.push({ x: x + (Math.random() - 0.5) * k * 1.4, y: y - Math.random() * k * 0.4, vx: (Math.random() - 0.35) * k * 0.9, vy: -Math.random() * k * rise, life: 0, max: 2.4 + Math.random() * 2.4, size: k * (0.7 + Math.random() * 0.8), grow: k * (0.9 + Math.random()), alpha: alpha * (0.6 + Math.random() * 0.6) });
  };
  const pour = (x: number, y: number, k: number, color: string, n: number, vx: number, floor: number, wide = 0.5) => {
    for (let i = 0; i < n && grains.length < 420; i++) grains.push({ x: x + (Math.random() - 0.5) * k * wide, y: y + Math.random() * k * 0.25, vx: (vx + (Math.random() - 0.5) * 1.1) * k, vy: Math.random() * k * 1.2, life: 0, max: 1.6, size: k * (0.05 + Math.random() * 0.1), color: Math.random() > 0.35 ? color : mix(color, Math.random() > 0.5 ? "#ffe0b0" : DARK, 0.45), floor: floor + Math.random() * k * 0.25 });
  };

  function build() {
    const box = el.getBoundingClientRect();
    W = Math.max(320, box.width); H = Math.max(320, box.height);
    scale = Math.min(devicePixelRatio || 1, 1.5, 2200 / W) * quality;
    el.width = Math.round(W * scale); el.height = Math.round(H * scale);
    const u = Math.max(0.5, Math.min(W / 1366, H / 768)), small = W < 700, rnd = seeded(4211);
    const wave = (base: number, a: number, b: number, s: number) => (x: number) => base * H + Math.sin((x / W) * a + s) * b * H + Math.sin((x / W) * a * 2.7 + s * 2) * b * 0.3 * H;
    layers = [
      { k: 8.5 * u, haze: 0.5, depth: 0.25, ground: wave(0.545, 3.2, 0.012, 0.6) },
      { k: 17 * u, haze: 0.24, depth: 0.55, ground: wave(0.7, 2.6, 0.016, 2.4) },
      { k: 32 * u, haze: 0, depth: 1, ground: wave(0.905, 1.8, 0.008, 4.2) },
    ];
    const M = 60; // layers are wider than the screen so they can drift

    // ---- sky, sun, clouds
    let q: G; [sky, q] = canvas(W + 2 * M, H);
    let f = q.createLinearGradient(0, 0, 0, H * 0.62);
    for (const [s, c] of [[0, "#141a29"], [0.35, "#2e2a3c"], [0.62, "#6b3f3f"], [0.82, "#c0643a"], [1, "#f0a055"]] as const) f.addColorStop(s, c);
    q.fillStyle = f; q.fillRect(0, 0, W + 2 * M, H);
    const sx = W * 0.74 + M, sy = H * 0.49;
    f = q.createRadialGradient(sx, sy, 0, sx, sy, H * 0.75); f.addColorStop(0, "rgba(255,226,165,.95)"); f.addColorStop(0.06, "rgba(255,196,118,.72)"); f.addColorStop(0.3, "rgba(245,130,62,.3)"); f.addColorStop(1, "rgba(200,80,40,0)");
    q.fillStyle = f; q.fillRect(0, 0, W + 2 * M, H);
    for (let i = 0; i < 26; i++) { // long thin evening clouds
      const x = rnd() * W * 1.1, y = H * (0.06 + rnd() * 0.36), w = W * (0.12 + rnd() * 0.3), h = H * (0.006 + rnd() * 0.016), low = y / (H * 0.45);
      q.save(); q.translate(x, y); q.scale(w, h); const r = q.createRadialGradient(0, 0, 0, 0, 0, 1); r.addColorStop(0, `rgba(${Math.round(lerp(90, 255, low))},${Math.round(lerp(80, 150, low))},${Math.round(lerp(110, 90, low))},.3)`); r.addColorStop(1, "rgba(0,0,0,0)"); q.fillStyle = r; q.fillRect(-1, -1, 2, 2); q.restore();
    }
    // ---- far hills and the crusher plant
    [far, q] = canvas(W + 2 * M, H);
    for (const [base, amp, color, s] of [[0.5, 0.035, "#8a4f3c", 1.3], [0.525, 0.022, "#6c3f33", 4.1]] as const) {
      q.fillStyle = color; q.beginPath(); q.moveTo(0, H);
      for (let x = 0; x <= W + 2 * M; x += 6) q.lineTo(x, H * (base - amp * (0.5 + 0.5 * Math.sin((x / W) * 5 + s) * Math.cos((x / W) * 11 + s)) - amp * 0.12 * Math.sin(x / 23)));
      q.lineTo(W + 2 * M, H); q.fill();
    }
    q.save(); q.translate(W * (small ? 0.1 : 0.27) + M, H * 0.532); q.scale(u * 1.5, u * 1.5); q.fillStyle = q.strokeStyle = "#45291f"; q.lineWidth = 1.5;
    q.fillRect(0, -34, 26, 34); poly(q, [-4, -34, 30, -34, 22, -50, 4, -50]); q.fill(); q.fillRect(44, -22, 20, 22); q.fillRect(50, -56, 7, 36); q.fillRect(78, -30, 15, 30); poly(q, [74, -30, 97, -30, 91, -42, 80, -42]); q.fill();
    for (const [a, b, c, d] of [[26, -40, 78, -8], [-58, 0, 6, -46], [93, -36, 140, -4]]) { q.lineWidth = 3.4; q.beginPath(); q.moveTo(a, b); q.lineTo(c, d); q.stroke(); q.lineWidth = 0.9; for (let i = 0.15; i < 1; i += 0.2) { q.beginPath(); q.moveTo(lerp(a, c, i), lerp(b, d, i)); q.lineTo(lerp(a, c, i), 0); q.stroke(); } }
    q.beginPath(); q.moveTo(-88, 0); q.lineTo(-58, -17); q.lineTo(-30, 0); q.fill(); q.beginPath(); q.moveTo(112, 0); q.lineTo(140, -19); q.lineTo(168, 0); q.fill();
    q.fillStyle = "#ffcf86"; for (const [x, y] of [[8, -28], [16, -28], [8, -18], [49, -16], [84, -24]]) q.fillRect(x, y, 2.6, 2.6);
    q.restore();

    // ---- terraces
    const tone = [["#7b4630", "#4c2b20"], ["#56321f", "#2a1912"], ["#2c1d15", "#0c0908"]];
    layers.forEach((L, n) => {
      const [c, w] = canvas(W + 2 * M, H), y = (x: number) => L.ground(x - M);
      w.beginPath(); w.moveTo(0, H); for (let x = 0; x <= W + 2 * M; x += 5) w.lineTo(x, y(x) + Math.sin(x * 0.21 + n) * 0.7); w.lineTo(W + 2 * M, H); w.closePath();
      const top = L.ground(W / 2), p = w.createLinearGradient(0, top - 8, 0, n === 2 ? H : top + H * 0.17); p.addColorStop(0, tone[n][0]); p.addColorStop(1, tone[n][1]); w.fillStyle = p; w.fill();
      w.save(); w.clip();
      for (let i = 0; i < 9; i++) { // rock strata under the bench edge
        w.strokeStyle = i % 2 ? "rgba(0,0,0,.16)" : "rgba(255,180,120,.035)"; w.lineWidth = (2 + rnd() * 7) * (0.5 + n * 0.5); w.beginPath();
        const d = (i + 0.7) * L.k * 0.72; for (let x = 0; x <= W + 2 * M; x += 9) w.lineTo(x, y(x) + d + Math.sin(x * 0.006 * (1 + i * 0.1) + i * 2) * L.k * 0.1 + (rnd() - 0.5) * L.k * 0.16); w.stroke();
      }
      for (let i = 0; i < 900; i++) { // broken rock: a dark chip with one lit face
        const x = rnd() * (W + 2 * M), d = rnd() ** 1.6 * H * 0.2, s = L.k * (0.025 + rnd() ** 3 * 0.17) * (1 + d / (H * 0.16)), Y = y(x) + d + 2, a = rnd() * 0.6;
        w.fillStyle = "rgba(0,0,0,.34)"; poly(w, [x - s * 1.3, Y + s * 0.5, x - s * (0.5 + a), Y - s * 0.6, x + s * (0.4 + a), Y - s * 0.7, x + s * 1.3, Y + s * 0.5]); w.fill();
        w.fillStyle = `rgba(255,182,120,${0.05 + rnd() * 0.13})`; poly(w, [x - s * (0.5 + a), Y - s * 0.6, x + s * (0.4 + a), Y - s * 0.7, x + s * 0.5, Y - s * 0.25, x - s * 0.5, Y - s * 0.2]); w.fill();
      }
      w.translate(sx, top); w.scale(W * 0.46, H * (n === 2 ? 0.07 : 0.13)); // low sun on the ground
      const lit = w.createRadialGradient(0, 0, 0, 0, 0, 1); lit.addColorStop(0, "rgba(255,164,90,.3)"); lit.addColorStop(0.5, "rgba(255,150,80,.1)"); lit.addColorStop(1, "rgba(255,140,70,0)"); w.fillStyle = lit; w.fillRect(-1, -1, 2, 2);
      w.restore();
      w.strokeStyle = `rgba(255,186,116,${[0.34, 0.42, 0.3][n]})`; w.lineWidth = 1 + n * 0.5; w.beginPath(); for (let x = 0; x <= W + 2 * M; x += 5) w.lineTo(x, y(x) + Math.sin(x * 0.21 + n) * 0.7); w.stroke();
      L.still = c;
    });
    const mound = (L: Layer, x: number, w: number, h: number, color: string) => { // stockpiles and dig faces
      const c = L.still!.getContext("2d")!, X = x + M, y = L.ground(x) + 2, r = seeded(Math.round(x) + 9), k = L.k; c.save(); c.translate(X, y); c.scale(k, k);
      c.beginPath(); c.moveTo(-w / 2, 0.1); for (let i = 0; i <= 30; i++) { const t = i / 30, e = 1 - Math.abs(t * 2 - 1); c.lineTo(-w / 2 + t * w, -h * (e * 0.86 + 0.14 * Math.sin(t * Math.PI)) * (0.96 + 0.08 * Math.sin(t * 19 + x)) - r() * 0.09); } c.lineTo(w / 2, 0.1); c.closePath(); c.fillStyle = paint(c, color, -h, 0.1, L.haze); c.fill(); c.clip();
      for (let i = 0; i < 1100; i++) { const X1 = (r() - 0.5) * w, Y1 = -r() * h, z = 0.02 + r() ** 3 * 0.11; c.fillStyle = r() > 0.55 ? `rgba(255,206,150,${0.06 + r() * 0.16})` : "rgba(0,0,0,.3)"; c.fillRect(X1, Y1, z * 1.5, z); } c.restore();
    };

    // ---- machines
    const res = (L: Layer) => L.k * scale, [B, C, F] = layers;
    const dig = (L: Layer, x: number, color: string, size: number, period: number, shift: number, load: string, hammer = false): Work => ({ d: digger(res(L), color, size, L.haze, hammer), x: x * W, layer: L, period, shift, load, wasOpen: false, label: `EXCAVATOR ${size}`, hit: 0 });
    const HYUNDAI = "#d8a52a", JCB = "#eab308", HITACHI = "#e4551b";
    works = small
      ? [dig(B, 0.62, JCB, 110, 13, 3, MURRUM), dig(C, 0.12, HYUNDAI, 210, 14, 0, SAND), dig(C, 0.86, JCB, 110, 1, 0, CRUSH, true), dig(F, 0.02, HITACHI, 220, 15, 6, MURRUM)]
      : [dig(B, 0.5, HITACHI, 70, 11, 2, MURRUM), dig(B, 0.9, JCB, 110, 13, 7, SAND), dig(C, 0.055, HYUNDAI, 210, 14, 4, SAND), dig(C, 0.81, JCB, 110, 1, 0, CRUSH, true), dig(F, 0.035, HITACHI, 220, 15, 0, MURRUM), dig(F, 0.79, HYUNDAI, 210, 13.5, 8, CRUSH)];
    for (const w of works) if (w.d.hammer) mound(w.layer, w.x + 5.4 * w.d.f * w.layer.k, 4.6, 1.15, "#77706a"); else mound(w.layer, w.x + 7.2 * w.d.f * w.layer.k, 6.4 * w.d.f, 1.9 * w.d.f, w.load);
    if (!small) { mound(B, W * 0.68, 13, 3.6, CRUSH); mound(C, W * 0.47, 11, 2.8, SAND); }
    const run = (L: Layer, wheels: 6 | 10 | 12, cab: string, bed: string, load: string, dir: 1 | -1, speed: number, x: number, stop: number | null, label: string): Run => ({ t: tipper(res(L), wheels, cab, bed, load, L.haze), layer: L, x: x * W, dir, speed, rolled: 0, stopAt: stop === null ? null : stop * W, phase: 0, clock: 0, wait: 0, pile: 0, label });
    const BENZ = "#e8b21e", SIGNA = "#e7e5e0", BLUE = "#2f5f9e";
    runs = [
      run(B, 10, SIGNA, "#a4532a", CRUSH, 1, 4.2, 0.1, null, ""), run(B, 12, BENZ, "#8d8a82", SAND, -1, 3.6, 0.8, null, ""),
      run(C, 12, BLUE, "#b8651f", CRUSH, 1, 4.4, small ? -0.5 : 0.1, small ? 0.45 : 0.6, ""), ...(small ? [] : [run(C, 6, BENZ, "#8a4a26", SAND, -1, 3.8, 1.25, null, "")]),
      run(F, 12, SIGNA, "#c05a1c", SAND, 1, 4.6, small ? -0.9 : -0.1, small ? 0.3 : 0.42, "TIPPER 12 WHEEL"), run(F, 10, BENZ, "#3f5f7d", MURRUM, 1, 4.9, -1.1, small ? 0.4 : 0.34, "TIPPER 10 WHEEL"),
    ];
    // ---- corners darken towards the edge, as in film
    [veil, q] = canvas(W, H); f = q.createRadialGradient(W / 2, H * 0.5, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.hypot(W, H) * 0.56); f.addColorStop(0, "rgba(8,7,9,0)"); f.addColorStop(1, "rgba(8,7,9,.66)"); q.fillStyle = f; q.fillRect(0, 0, W, H);
    { // film grain
      const [n, d] = canvas(220, 220), px = d.createImageData(220, 220);
      for (let i = 0; i < px.data.length; i += 4) { const v = Math.random() > 0.5 ? 255 : 0; px.data[i] = px.data[i + 1] = px.data[i + 2] = v; px.data[i + 3] = Math.random() * 10; }
      d.putImageData(px, 0, 0); q.fillStyle = q.createPattern(n, "repeat")!; q.fillRect(0, 0, W, H);
    }
    grains = []; puffs = []; rings = [];
  }

  function step(dt: number) {
    time += dt;
    px += (mx - px) * Math.min(1, dt * 2);
    for (const r of runs) {
      const k = r.layer.k, out = r.t.len * k + 80;
      if (r.wait > 0) { r.wait -= dt; continue; }
      if (r.phase === 0 || r.phase === 2) {
        // ease down to the dumping point, and away from it
        const left = r.phase === 0 && r.stopAt !== null ? r.stopAt - r.x : Infinity;
        r.clock += dt;
        const v = r.speed * k * clamp(left / (5 * k) + 0.08, 0, 1) * (r.phase === 2 ? ease(r.clock / 3) : 1);
        // keep behind a truck that is unloading on the same road
        const busy = runs.some((o) => o !== r && o.layer === r.layer && o.dir === r.dir && o.wait <= 0 && o.x > r.x && o.x - r.x < (o.t.len + 9) * k);
        if (!busy) { r.x += v * dt * r.dir; r.rolled += (v * dt) / k; if (Math.random() < dt * 5) puff(r.x + (r.dir > 0 ? 0 : 0.5 * k), r.layer.ground(r.x), k * 0.9, 1, 0.1, 0.25); }
        if (left < 0.06 * k) { r.phase = 1; r.clock = 0; }
        if (r.dir > 0 ? r.x > W + 60 : r.x < -60) { r.x = r.dir > 0 ? -out : W + out; r.phase = 0; r.clock = 0; r.wait = 1 + Math.random() * 5; }
      } else {
        r.clock += dt;
        const tip = tipOf(r);
        if (tip > 0.35 && fullOf(r) > 0.03) {
          const a = tip * 0.84, x = r.x + (0.5 - Math.cos(a) * 0.3) * k, y = r.layer.ground(r.x) - 1.1 * k;
          pour(x, y, k, r.t.color, Math.ceil(dt * 150), -0.9, r.layer.ground(r.x) - r.pile * 0.6 * k, 0.45);
          if (Math.random() < dt * 9) puff(x - 0.4 * k, r.layer.ground(r.x), k, 1, 0.12);
          r.pile = Math.min(1, r.pile + dt / 4.5);
        }
        if (r.clock > 12.5) { r.phase = 2; r.clock = 0; }
      }
      if (r.phase !== 1) r.pile = Math.max(0, r.pile - dt * 0.03);
    }
    for (const w of works) {
      const k = w.layer.k * w.d.f, y = w.layer.ground(w.x);
      if (w.d.hammer) {
        w.hit -= dt;
        if (hammering(time) && w.hit <= 0) { w.hit = 0.16; const x = w.x + 5.35 * k; if (Math.random() < 0.55) puff(x, y - 0.9 * k, k, 1, 0.17); pour(x, y - 1.2 * k, k, "#8d8680", 2, (Math.random() - 0.5) * 5, y, 0.2); if (rings.length < 9 && Math.random() < 0.3) rings.push({ x, y: y + 0.2 * k, life: 0, k }); }
      } else {
        const p = ((time + w.shift) / w.period) % 1;
        if (p > 0.14 && p < 0.34 && Math.random() < dt * 5) puff(w.x + 6 * k, y - 0.6 * k, k, 1, 0.13);
        if (p > 0.66 && p < 0.76) { pour(w.x + 2.7 * k, y - 3.4 * k, k, w.load, Math.ceil(dt * 90), 0, y - 0.1 * k, 1.1); if (Math.random() < dt * 8) puff(w.x + 2.7 * k, y - 0.6 * k, k, 1, 0.15); }
      }
    }
    for (const a of grains) { a.life += dt; a.vy += 9.8 * a.size * 55 * dt; a.x += a.vx * dt; a.y += a.vy * dt; if (a.y > a.floor) a.life = a.max; }
    grains = grains.filter((a) => a.life < a.max);
    for (const a of puffs) { a.life += dt; a.x += (a.vx + 6) * dt; a.y += a.vy * dt; a.vy *= 1 - dt * 0.5; a.size += a.grow * dt * 0.55; }
    puffs = puffs.filter((a) => a.life < a.max);
    for (const r of rings) r.life += dt * 1.1;
    rings = rings.filter((r) => r.life < 1);
  }
  const hammering = (t: number) => t % 7 < 5.2;
  const tipOf = (r: Run) => (r.phase !== 1 ? 0 : r.clock < 1 ? 0 : r.clock < 5 ? ease((r.clock - 1) / 4) : r.clock < 8.5 ? 1 : 1 - ease((r.clock - 8.5) / 3.6));
  const fullOf = (r: Run) => (r.phase === 0 ? 1 : r.phase === 2 ? 0 : 1 - ease((r.clock - 2.6) / 5));

  function tag(x: number, y: number, w: number, h: number, label: string) { // faint AI markers
    const c = Math.min(12, w * 0.12); g!.strokeStyle = "rgba(255,255,255,.2)"; g!.lineWidth = 1; g!.beginPath();
    for (const [a, b, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) { g!.moveTo(a + c * sx, b); g!.lineTo(a, b); g!.lineTo(a, b + c * sy); }
    g!.stroke(); g!.fillStyle = "rgba(255,255,255,.26)"; g!.font = "600 10px 'JetBrains Mono', monospace"; g!.textAlign = "left"; g!.fillText(label, x, y - 6);
  }

  function draw() {
    if (!g || !sky || !far || !veil) return;
    const drift = Math.sin(time * 0.06) * 16 + px * 22;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.globalAlpha = 1;
    g.drawImage(sky, -60 - drift * 0.05, 0);
    // tower crane, slewing slowly, with its warning light
    const u = layers[0].k / 8.5, cx = W * 0.9 - drift * 0.12, cy = H * 0.53, arm = Math.cos(time * 0.09) * 120 * u, high = 190 * u;
    g.strokeStyle = "#5a3429"; g.lineWidth = 1.3 * u; g.beginPath();
    g.moveTo(cx - 4 * u, cy); g.lineTo(cx - 4 * u, cy - high); g.moveTo(cx + 4 * u, cy); g.lineTo(cx + 4 * u, cy - high);
    for (let i = 0; i < 19; i++) { const s = i % 2 ? 4 : -4; g.moveTo(cx + s * u, cy - i * 10 * u); g.lineTo(cx - s * u, cy - (i + 1) * 10 * u); }
    g.moveTo(cx - arm * 0.34, cy - high); g.lineTo(cx + arm, cy - high); g.moveTo(cx - arm * 0.34, cy - high - 7 * u); g.lineTo(cx + arm * 0.94, cy - high - 5 * u);
    g.moveTo(cx, cy - high); g.lineTo(cx, cy - high - 26 * u); g.lineTo(cx + arm * 0.75, cy - high - 6 * u); g.moveTo(cx, cy - high - 26 * u); g.lineTo(cx - arm * 0.3, cy - high - 6 * u);
    g.moveTo(cx + arm * 0.6, cy - high); g.lineTo(cx + arm * 0.6, cy - high + 70 * u); g.stroke();
    g.fillStyle = "#5a3429"; g.fillRect(cx - arm * 0.34 - 7 * u, cy - high, 14 * u, 13 * u);
    if (time % 1.8 < 0.9) { g.fillStyle = "#ff4a32"; g.beginPath(); g.arc(cx, cy - high - 27 * u, 2.2, 0, TAU); g.fill(); }
    g.drawImage(far, -60 - drift * 0.15, 0);

    layers.forEach((L, n) => {
      const shift = -drift * L.depth, k = L.k;
      g.save(); g.translate(shift, 0);
      g.drawImage(L.still!, -60, 0);
      // heaps the trucks leave
      for (const r of runs) if (r.layer === L && r.pile > 0.02 && r.stopAt !== null) { const y = L.ground(r.stopAt) + 2, s = Math.sqrt(r.pile) * k; g.fillStyle = mix(mix(r.t.color, DARK, 0.3), HAZE, L.haze); g.beginPath(); g.moveTo(r.stopAt - 2.5 * s, y); g.quadraticCurveTo(r.stopAt - 0.9 * s, y - 2.4 * s, r.stopAt + 0.9 * s, y); g.fill(); g.strokeStyle = "rgba(255,206,150,.35)"; g.lineWidth = 1.2; g.beginPath(); g.moveTo(r.stopAt - 2.3 * s, y - 0.1 * s); g.quadraticCurveTo(r.stopAt - 0.95 * s, y - 2.35 * s, r.stopAt + 0.3 * s, y - 0.5 * s); g.stroke(); }
      for (const r of runs) {
        if (r.layer !== L || r.wait > 0) continue;
        const y = L.ground(r.x + (r.t.len / 2) * k * r.dir), lean = Math.atan2(L.ground(r.x + r.t.len * k * r.dir) - L.ground(r.x), r.t.len * k);
        if (r.x > W + 80 || r.x + r.t.len * k < -80) continue;
        g.save(); g.translate(r.x, y + 1); g.scale(k * r.dir, k); g.rotate(lean);
        g.fillStyle = "rgba(0,0,0,.4)"; g.beginPath(); g.ellipse(r.t.len / 2, 0.02, r.t.len * 0.54, 0.16, 0, 0, TAU); g.fill();
        drawTipper(g, r.t, r.rolled, tipOf(r), fullOf(r), Math.sin(r.rolled * 2.3) * 0.02);
        g.globalCompositeOperation = "lighter"; g.globalAlpha = 0.62; g.drawImage(beam, r.t.len, -2.35, 9, 3.1); g.globalAlpha = 1;
        g.restore();
        if (n === 2 && r.label && r.x > 0 && r.x + r.t.len * k < W) tag(r.x - 6, y - (3.4 + tipOf(r) * 2.6) * k, r.t.len * k + 14, (3.5 + tipOf(r) * 2.6) * k, r.label);
      }
      for (const w of works) {
        if (w.layer !== L) continue;
        const y = L.ground(w.x) + 1, s = k * w.d.f;
        g.save(); g.translate(w.x, y); g.scale(s, s);
        g.fillStyle = "rgba(0,0,0,.42)"; g.beginPath(); g.ellipse(0.2, 0.03, 2.9, 0.2, 0, 0, TAU); g.fill();
        if (w.d.hammer) { const on = hammering(time), jolt = on ? Math.sin(time * 62) * 0.05 : 0, lift = on ? 0 : Math.sin(((time % 7) - 5.2) / 1.8 * Math.PI) * 0.9; drawDigger(g, w.d, 5.0, -1.85 - lift + jolt, 0, 0, 0, w.load); }
        else { const [p, reach, height, tilt, swing] = along(DIG, ((time + w.shift) / w.period) % 1); drawDigger(g, w.d, reach, height, tilt, swing, p > 0.24 && p < 0.72 ? clamp((p - 0.24) * 12) * (1 - clamp((p - 0.66) * 16)) : 0, mix(w.load, DARK, 0.15)); }
        g.restore();
        if (n > 0 && W > 900 && w.x > 3 * s) tag(w.x - 3 * s, y - 5.9 * s, 11 * s, 6.1 * s, w.d.hammer ? "ROCK BREAKER" : w.label);
      }
      g.restore();
      // haze settles between the terraces
      if (n < 2) { const y = layers[n + 1].ground(W / 2), f = g.createLinearGradient(0, y - H * 0.16, 0, y + H * 0.03); f.addColorStop(0, "rgba(214,128,76,0)"); f.addColorStop(1, `rgba(206,122,74,${n ? 0.3 : 0.36})`); g.fillStyle = f; g.fillRect(0, y - H * 0.16, W, H * 0.2); }
    });

    g.save(); g.translate(-drift * 0.75, 0);
    for (const r of rings) { g.strokeStyle = `rgba(255,214,160,${(1 - r.life) * 0.35})`; g.lineWidth = 1.4; g.beginPath(); g.ellipse(r.x, r.y, r.k * (0.6 + r.life * 4.5), r.k * (0.12 + r.life * 0.7), 0, 0, TAU); g.stroke(); }
    for (const a of grains) { g.fillStyle = a.color; g.fillRect(a.x, a.y, a.size, a.size * 1.5); }
    for (const a of puffs) { const t = a.life / a.max; g.globalAlpha = a.alpha * Math.sin(Math.min(1, t * 1.15 + 0.08) * Math.PI); g.drawImage(soft, a.x - a.size, a.y - a.size * 0.8, a.size * 2, a.size * 1.6); }
    g.globalAlpha = 1; g.restore();
    // slow dust in the air
    for (let i = 0; i < 5; i++) { const s = W * 0.42, x = ((i * 0.31 * W + time * (7 + i * 2)) % (W + s)) - s / 2; g.globalAlpha = 0.11; g.drawImage(soft, x - s / 2, H * (0.5 + 0.08 * i) - s * 0.14, s, s * 0.28); }
    g.globalAlpha = 1;
    g.drawImage(veil, 0, 0);
  }

  function loop(now: number) {
    frame = requestAnimationFrame(loop);
    const gap = now - last; last = now;
    step(Math.min(0.05, gap / 1000)); draw();
    // A slow computer gets a softer picture instead of a jerky one.
    if (gap < 250 && ++frames > 40) { slow = slow * 0.95 + gap * 0.05; if (frames > 130 && slow > 23 && quality > 0.5) { quality *= 0.75; frames = 0; slow = 16; rebuild(); } }
  }
  /** New size, same moment: run ahead so the site is already busy. */
  function rebuild() { build(); for (let i = 0; i < 260; i++) step(0.05); draw(); }
  const move = (e: PointerEvent) => { if (e.pointerType === "mouse") mx = e.clientX / W - 0.5; };
  let timer = 0;
  const size = new ResizeObserver(() => { clearTimeout(timer); timer = window.setTimeout(() => { const b = el.getBoundingClientRect(); if (Math.abs(b.width - W) > 1 || Math.abs(b.height - H) > 1) rebuild(); }, 120); });
  rebuild();
  size.observe(el);
  if (!still) { addEventListener("pointermove", move, { passive: true }); last = performance.now(); frame = requestAnimationFrame(loop); }
  return () => { cancelAnimationFrame(frame); clearTimeout(timer); size.disconnect(); removeEventListener("pointermove", move); };
}

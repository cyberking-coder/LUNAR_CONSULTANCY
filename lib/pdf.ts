import "server-only";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { amount2, amountInWords, dmy, fmtDate, fmtDateTime, fmtMonth, fmtTime, n1, qty, shortDuration } from "@/lib/format";
import { groupItems } from "@/lib/invoice";
import { PROOF_TITLES } from "@/lib/domain";
import type { Bill, Client, Company, ExcavatorDay, MonthlyReport, Site } from "@/lib/types";

type RGB = [number, number, number];
const INK: RGB = [23, 25, 28];
const GREY: RGB = [98, 103, 109];
const LINE: RGB = [214, 217, 212];
const BLACK: RGB = [0, 0, 0];
const M = 15; // page margin, mm
const POWERED = "Powered by LUNAR ERP";

export type Picture = { data: Buffer; type: "JPEG" | "PNG" };
/** The business that issues the document. */
export type Issuer = Company & { logo: Picture | null };
const issuerName = (c: Issuer) => c.company_name || "YOUR COMPANY NAME";

// Helvetica covers Latin-1 and the long dash; anything else would print as garbage.
const safe = (s: string) => s.replace(/–/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/₹/g, "Rs.").replace(/[^\x20-\x7E\xA0-\xFF\n—]/g, "?");
const out = (doc: jsPDF) => Buffer.from(doc.output("arraybuffer"));
const endY = (doc: jsPDF) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

/** Sets a bold heading in the largest size that fits on one line; below `min` it wraps instead. */
function heading(doc: jsPDF, t: string, width: number, max: number, min: number): string[] {
  doc.setFont("helvetica", "bold");
  let size = max;
  while (size > min && doc.setFontSize(size).getTextWidth(t) > width) size -= 0.5;
  return doc.setFontSize(size).splitTextToSize(t, width) as string[];
}

/** Draws a picture inside a box, keeping its shape. Returns the width used (0 if it can't be read). */
function picture(doc: jsPDF, p: Picture | null | undefined, x: number, y: number, maxW: number, maxH: number, right = false): number {
  if (!p) return 0;
  try {
    const d = doc.getImageProperties(p.data), s = Math.min(maxW / d.width, maxH / d.height);
    doc.addImage(p.data, p.type, right ? x - d.width * s : x, y, d.width * s, d.height * s);
    return d.width * s;
  } catch {
    return 0; // an unreadable picture must not block the document
  }
}

/** Issuer on the left, document title on the right. Returns the y below it. */
function header(doc: jsPDF, c: Issuer, title: string, right: string[]): number {
  const w = doc.internal.pageSize.getWidth();
  const logo = picture(doc, c.logo, M, 10, 34, 20), x = M + (logo ? logo + 4 : 0);
  // The title on the right keeps its own space, however long the company name is.
  const textW = w - M - Math.max(52, doc.setFont("helvetica", "bold").setFontSize(13).getTextWidth(safe(title)) + 6) - x;
  const name = heading(doc.setTextColor(...INK), safe(issuerName(c)), textW, 15, 11);
  doc.text(name, x, 15);
  let y = 15 + (name.length - 1) * 6 + 5;
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...GREY);
  for (const t of [c.tagline, c.address, [c.phone && `Phone: ${c.phone}`, c.email].filter(Boolean).join("  |  "), c.gstin && `GSTIN: ${c.gstin}`].filter(Boolean)) {
    const lines = doc.splitTextToSize(safe(t), textW) as string[];
    doc.text(lines, x, y);
    y += lines.length * 3.9;
  }
  doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(...INK).text(safe(title), w - M, 15, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...GREY);
  right.forEach((t, i) => doc.text(safe(t), w - M, 20 + i * 4.5, { align: "right" }));
  y = Math.max(y, logo ? 32 : 0, 30);
  doc.setDrawColor(...INK).setLineWidth(0.4).line(M, y, w - M, y).setLineWidth(0.2);
  return y;
}
function footer(doc: jsPDF, text: string) {
  const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
  for (let p = 1; p <= doc.getNumberOfPages(); p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...GREY).text(safe(text), M, h - 8);
    doc.text(`Page ${p} of ${doc.getNumberOfPages()}`, w - M, h - 8, { align: "right" });
  }
}
export type Slip = {
  /** "out" is murrum leaving the site */
  way: "in" | "out"; no: string; at: string; plate: string; capacity: number; brass: number; material: string;
  photos: [Picture | null, Picture | null];
};
/** A5 landscape challan of one truck with its two proof photos. Quantities only, never prices. */
export function challanPdf(c: Issuer, s: Slip, site: Site, client: Client | null): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a5", orientation: "landscape" });
  const w = doc.internal.pageSize.getWidth();
  const top = header(doc, c, s.way === "in" ? "DELIVERY CHALLAN" : "EXCAVATION CHALLAN", []);
  const label = { cellWidth: 25, textColor: GREY };
  autoTable(doc, {
    startY: top + 2, margin: { left: M, right: M }, theme: "plain",
    styles: { font: "helvetica", fontSize: 10, cellPadding: { vertical: 1.1, horizontal: 1 }, textColor: INK },
    columnStyles: { 0: label, 1: { cellWidth: 68 }, 2: label },
    body: [
      ["Challan No.", s.no, "Date / Time", `${fmtDate(s.at)}, ${fmtTime(s.at)}`],
      ["Vehicle", `${s.plate} · ${qty(s.capacity)} brass`, "Quantity", `${qty(s.brass)} brass`],
      ["Material", s.material, "Client", client?.name ?? "-"],
      [s.way === "in" ? "Delivered To" : "Site", { content: safe([site.name, site.location].filter(Boolean).join(", ")), colSpan: 3 }],
    ].map((r) => r.map((cell) => (typeof cell === "string" ? safe(cell) : cell))),
  });
  // Both photos fill what is left above the signatures.
  const y = endY(doc) + 6, gap = 6, boxW = (w - 2 * M - gap) / 2, boxH = 114 - y;
  PROOF_TITLES[s.way].forEach((title, i) => {
    const photo = s.photos[i], x = M + i * (boxW + gap);
    doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(...INK).text(title, x, y - 1.5);
    if (picture(doc, photo, x, y, boxW, boxH)) return;
    doc.setDrawColor(...LINE).setFillColor(247, 248, 246).setLineDashPattern([1.5, 1.5], 0).rect(x, y, boxW, boxH, "FD").setLineDashPattern([], 0);
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...GREY).text("Pending Capture", x + boxW / 2, y + boxH / 2 + 1, { align: "center" });
  });
  return signatures(doc, "Driver's Signature");
}

function signatures(doc: jsPDF, left: string): Buffer {
  const w = doc.internal.pageSize.getWidth(), y = 128;
  doc.setDrawColor(...GREY).line(M, y, M + 50, y).line(w - M - 50, y, w - M, y);
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...GREY).text(left, M, y + 4.5).text("Site Receiver's Signature", w - M, y + 4.5, { align: "right" });
  doc.setFontSize(6.5).text(POWERED, w / 2, 144, { align: "center" });
  return out(doc);
}

/** A5 landscape daily challan for one excavator. Hours only, never the rate. */
export function excavatorChallanPdf(c: Issuer, d: ExcavatorDay, site: Site, client: Client | null): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a5", orientation: "landscape" });
  const top = header(doc, c, "EXCAVATOR CHALLAN", []);
  autoTable(doc, {
    startY: top + 4, margin: { left: M, right: M }, theme: "plain",
    styles: { font: "helvetica", fontSize: 10, cellPadding: 1.55, textColor: INK }, columnStyles: { 0: { cellWidth: 36, textColor: GREY } },
    body: [
      ["Challan No.", d.challan_no], ["Date", fmtDate(d.work_date)], ["Machine", d.machine_name], ["Size / Attachment", `Poclain ${d.poclain_size} · ${d.attachment}`],
      ["Hours Worked", `${qty(d.hours_worked)} hours`], ["Operator", d.operator || "-"], ["Site", [site.name, site.location].filter(Boolean).join("\n")], ["Client", client?.name ?? "-"],
    ].map((r) => r.map(safe)),
  });
  return signatures(doc, "Operator's Signature");
}

/** A4 tax invoice: one bordered black-on-white grid. */
export function billPdf(c: Issuer, bill: Bill, site: Site, client: Client, print = false): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const X = 10, W = 190, TOP = 10, BOTTOM = 284;
  const base = {
    margin: { left: X, right: X, top: TOP, bottom: 297 - BOTTOM }, tableWidth: W, theme: "grid" as const,
    styles: { font: "helvetica", fontSize: 9, cellPadding: 1.8, textColor: BLACK, lineColor: BLACK, lineWidth: 0.25, fillColor: false as const, valign: "top" as const },
  };
  const bold = { fontStyle: "bold" as const };

  // ---- title and issuer
  autoTable(doc, { ...base, startY: TOP, body: [[{ content: "TAX INVOICE", styles: { ...bold, fontSize: 13, halign: "center" } }]] });
  let y = endY(doc);
  const logoW = c.logo ? 36 : 0, textW = W - 8 - logoW * 2; // text stays centred on the page
  const name = heading(doc.setTextColor(...BLACK), safe(issuerName(c).toUpperCase()), textW, 17, 13);
  const mid = X + W / 2;
  let ty = y + 8;
  doc.text(name, mid, ty, { align: "center" });
  ty += (name.length - 1) * 6.9 + 5;
  doc.setFont("helvetica", "normal").setFontSize(9);
  for (const t of [c.tagline, c.address, [c.phone && `Phone: ${c.phone}`, c.email && `Email: ${c.email}`].filter(Boolean).join("   ")].filter(Boolean)) {
    const lines = doc.splitTextToSize(safe(t), textW) as string[];
    doc.text(lines, mid, ty, { align: "center" });
    ty += lines.length * 4.1;
  }
  if (c.gstin) { doc.setFont("helvetica", "bold").text(safe(`GSTIN: ${c.gstin}`), mid, ty + 0.5, { align: "center" }); ty += 4.6; }
  const boxH = Math.max(ty - y, c.logo ? 27 : 20);
  picture(doc, c.logo, X + 3, y + 3, 32, boxH - 6);
  doc.setDrawColor(...BLACK).setLineWidth(0.25).rect(X, y, W, boxH);
  y += boxH;

  // ---- client and site | number and date
  const to = [client.name, client.address, client.phone && `Phone: ${client.phone}`, client.gstin && `GSTIN: ${client.gstin}`].filter(Boolean).join("\n");
  autoTable(doc, {
    ...base, startY: y, columnStyles: { 0: { cellWidth: 118 } },
    body: [
      [{ content: safe(`INVOICE TO :-\n${to}`) }, { content: safe(`INVOICE NUMBER :-\n${bill.bill_no}`) }],
      [{ content: safe(`SITE :-\n${[site.name, site.location].filter(Boolean).join("\n")}`) }, { content: `INVOICE DATE :-\n${dmy(bill.bill_date)}` }],
    ],
    // Label in bold, the lines under it in normal weight.
    willDrawCell: (d) => { d.cell.text = d.cell.text.map(() => ""); },
    didDrawCell: (d) => {
      const lines = doc.splitTextToSize(String((d.cell.raw as { content: string }).content), d.cell.width - 3.6) as string[];
      lines.forEach((t, i) => doc.setFont("helvetica", i < 2 ? "bold" : "normal").setFontSize(9).setTextColor(...BLACK).text(t, d.cell.x + 1.8, d.cell.y + 4.4 + i * 3.65));
    },
  });

  // ---- one row per trip; number and description only on the first row of each material
  const columnStyles = { 0: { cellWidth: 14, halign: "center" }, 1: { cellWidth: 46 }, 2: { cellWidth: 24, halign: "center" }, 3: { cellWidth: 28, halign: "center" }, 4: { cellWidth: 25, halign: "center" }, 5: { cellWidth: 23, halign: "right" }, 6: { cellWidth: 30, halign: "right" } } as const;
  let sr = 0;
  const rows = groupItems(bill.items).map((r) => [
    r.first ? String(++sr) : "", r.first ? safe(r.item.description.toUpperCase()) : "", r.item.date ? dmy(r.item.date) : "", safe(r.item.challan_no),
    `${qty(r.item.quantity)} ${r.item.unit ?? "BRASS"}`, amount2(r.item.rate), amount2(Math.round(r.item.quantity * r.item.rate * 100) / 100),
  ]);
  autoTable(doc, {
    ...base, styles: { ...base.styles, cellPadding: { horizontal: 1.8, vertical: 1.05 } }, startY: endY(doc), columnStyles, rowPageBreak: "avoid",
    headStyles: { ...bold, fillColor: false, textColor: BLACK, halign: "center", valign: "middle", fontSize: 8.5 },
    head: [["SR. NO.", "DESCRIPTION", "DATE", "CHALLAN NO.", "QUANTITY", "RATE", "AMOUNT"]], body: rows,
  });

  // ---- totals and footer stay together at the bottom of the last page
  const totals = [["TOTAL TAXABLE AMOUNT :-", bill.subtotal], [`CGST ${qty(bill.cgst_percent)}% :-`, bill.cgst], [`SGST ${qty(bill.sgst_percent)}% :-`, bill.sgst], ["GRAND TOTAL :-", bill.total]] as const;
  const b = c.bank_details;
  const bank = [b.bank_name && `Bank Name: ${b.bank_name}`, b.account_no && `A/C No.: ${b.account_no}`, b.ifsc && `IFSC: ${b.ifsc}`, b.branch && `Branch: ${b.branch}`].filter(Boolean) as string[];
  const ROW = 7, SIGN = 34, tailH = ROW * 4 + SIGN;
  y = endY(doc);
  if (y + tailH > BOTTOM) { doc.addPage(); y = TOP; }
  else if (BOTTOM - tailH - y > 1) { // carry the column lines down to the totals
    const h = BOTTOM - tailH - y;
    doc.setDrawColor(...BLACK).setLineWidth(0.25).rect(X, y, W, h);
    let x = X;
    for (const k of [0, 1, 2, 3, 4, 5] as const) { x += columnStyles[k].cellWidth; doc.line(x, y, x, y + h); }
    y += h;
  }
  const split = X + 112;
  doc.setDrawColor(...BLACK).setLineWidth(0.25).rect(X, y, W, tailH).line(split, y, split, y + tailH);
  const label = (t: string, x: number, at: number) => doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...BLACK).text(t, x, at);
  label("AMOUNT IN WORDS :-", X + 2, y + 5);
  doc.setFont("helvetica", "normal").text(doc.splitTextToSize(amountInWords(bill.total), 107), X + 2, y + 10.5);
  totals.forEach(([t, v], i) => {
    label(t, split + 2, y + i * ROW + 4.7);
    doc.setFont("helvetica", i === 3 ? "bold" : "normal").text(amount2(v), X + W - 2, y + i * ROW + 4.7, { align: "right" });
    if (i) doc.line(split, y + i * ROW, X + W, y + i * ROW);
  });
  y += ROW * 4;
  doc.line(X, y, X + W, y);
  label("BANK DETAILS :-", X + 2, y + 5);
  doc.setFont("helvetica", "normal");
  let by = y + 10.5;
  for (const t of bank) { const l = doc.splitTextToSize(safe(t), 107) as string[]; doc.text(l, X + 2, by); by += l.length * 4.6; }
  const cx = (split + X + W) / 2;
  doc.setFont("helvetica", "bold").setFontSize(9.5).text(doc.splitTextToSize(safe(`For ${issuerName(c)}`), 74), cx, y + 5.5, { align: "center" });
  doc.setFontSize(9).text("AUTHORISED SIGNATURE", cx, y + SIGN - 3, { align: "center" });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p).setFont("helvetica", "normal").setFontSize(6.5).setTextColor(150, 150, 150).text(POWERED, mid, 289, { align: "center" });
    if (pages > 1) doc.text(`Page ${p} of ${pages}`, X + W, 289, { align: "right" });
  }
  if (print) doc.autoPrint();
  return out(doc);
}

/** Same colour numbers as --s-1 to --s-8 in globals.css */
const PALETTE: RGB[] = [[37, 125, 224], [244, 114, 48], [0, 184, 148], [242, 166, 0], [238, 127, 172], [0, 138, 23], [106, 76, 226], [236, 70, 71]];

export function reportPdf(c: Issuer, month: string, scope: string, r: MonthlyReport, colors: Record<string, number>): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const w = doc.internal.pageSize.getWidth();
  const top = header(doc, c, "MONTHLY REPORT", [fmtMonth(month), scope]) + 6;
  const total = r.materials.reduce((a, m) => a + Number(m.brass), 0);
  const trips = r.materials.reduce((a, m) => a + m.trips, 0);
  const fuel = r.vehicles.reduce((a, v) => a + Number(v.fuel_l), 0);
  const run = r.working_seconds + r.idle_seconds;

  const tiles: [string, string][] = [["Material delivered", `${n1(total)} brass`], ["Truck trips", String(trips)], ["Murrum removed", `${n1(r.excavated_brass)} brass`], ["Fuel (estimated)", `${n1(fuel)} L`]];
  const tw = (w - 2 * M - 9) / 4;
  tiles.forEach(([label, value], i) => {
    const x = M + i * (tw + 3);
    doc.setDrawColor(...LINE).roundedRect(x, top, tw, 18, 1.5, 1.5);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...GREY).text(label, x + 3, top + 6);
    doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(...INK).text(value, x + 3, top + 13.5);
  });

  let y = top + 28;
  const section = (t: string) => {
    if (y > 250) { doc.addPage(); y = 20; }
    doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...INK).text(t, M, y);
    y += 6;
  };
  const bars = (rows: { label: string; value: number; text: string; color: RGB }[]) => {
    const max = Math.max(1, ...rows.map((x) => x.value));
    doc.setFont("helvetica", "normal").setFontSize(9);
    if (!rows.length) { doc.setTextColor(...GREY).text("Nothing recorded this month.", M, y); y += 6; }
    rows.forEach((row) => {
      if (y > 275) { doc.addPage(); y = 20; }
      doc.setTextColor(...INK).text(safe(row.label), M, y + 3);
      const len = (row.value / max) * 105;
      if (len > 0) doc.setFillColor(...row.color).rect(M + 36, y, len, 4, "F");
      doc.text(row.text, M + 36 + len + 2, y + 3.2);
      y += 6.5;
    });
    y += 5;
  };
  section("Material delivered by type");
  bars(r.materials.map((m) => ({ label: m.material, value: Number(m.brass), text: `${n1(m.brass)} brass, ${m.trips} trips`, color: PALETTE[(colors[m.material] ?? 1) - 1] })));
  section("Trips per vehicle");
  bars(r.vehicles.map((v) => ({ label: v.plate, value: v.trips, text: String(v.trips), color: [37, 125, 224] })));
  section("Estimated fuel per vehicle");
  bars(r.vehicles.map((v) => ({ label: v.plate, value: Number(v.fuel_l), text: `${n1(v.fuel_l)} L`, color: [37, 125, 224] })));
  section("Excavator time");
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...INK);
  if (run > 0) {
    const ww = ((w - 2 * M) * r.working_seconds) / run;
    doc.setFillColor(0, 138, 23).rect(M, y, ww, 5, "F");
    doc.setFillColor(201, 205, 199).rect(M + ww + 0.5, y, Math.max(0, w - 2 * M - ww - 0.5), 5, "F");
    doc.text(`Working ${Math.round((r.working_seconds / run) * 100)}% (${shortDuration(r.working_seconds)})`, M, y + 10);
    doc.text(`Idle ${Math.round((r.idle_seconds / run) * 100)}% (${shortDuration(r.idle_seconds)})`, w - M, y + 10, { align: "right" });
  } else doc.setTextColor(...GREY).text("No excavator time recorded this month.", M, y);
  footer(doc, `${POWERED}. Created ${fmtDateTime(Date.now())}. Fuel = round trips x distance / rated mileage.`);
  return out(doc);
}

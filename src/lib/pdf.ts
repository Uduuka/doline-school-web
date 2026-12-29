// Draws PDF files the way the apps do: print/PdfCanvas.kt, Documents.kt and Table.kt. Change both together.
import type { jsPDF } from "jspdf";
import { grouped, METHODS, prettyDate, ranked, termLabel, ugx } from "./domain.ts";
import type { ClassReport, ReportRow } from "./school.ts";
import type { Cell, Table } from "./tables.ts";
import type { Payment, School, Student, Term } from "./types.ts";

const W = 595, H = 842, MARGIN = 40;
/** Base64 of the two font files. Ours, because PDF's built-in fonts lack letters such as ŋ. */
export type Fonts = { regular: string; bold: string };

/** A4 pages in points, measured from the top left. Text is placed by its baseline. */
class Canvas {
  private doc: jsPDF;
  constructor(doc: jsPDF) { this.doc = doc; }
  /** `wide` turns the page on its side. */
  newPage(wide = false) { this.doc.addPage([W, H], wide ? "l" : "p"); }
  private font(size: number, bold: boolean) { this.doc.setFont("Roboto", bold ? "bold" : "normal").setFontSize(size); }
  text(text: string, x: number, y: number, size: number, bold = false) { if (text) { this.font(size, bold); this.doc.text(text, x, y); } }
  line(x1: number, y1: number, x2: number, y2: number, width = 0.7) { this.doc.setLineWidth(width).line(x1, y1, x2, y2); }
  fill(x: number, y: number, w: number, h: number, gray: number) { const g = gray * 255; this.doc.setFillColor(g, g, g).rect(x, y, w, h, "F"); }
  width(text: string, size: number, bold = false) { this.font(size, bold); return this.doc.getTextWidth(text); }
  centered(text: string, y: number, size: number, bold = false, x = W / 2) { this.text(text, x - this.width(text, size, bold) / 2, y, size, bold); }
  /** Shortens text that would run past `max`. */
  fit(text: string, max: number, size: number, bold = false) {
    if (this.width(text, size, bold) <= max) return text;
    const letters = [...text];
    while (letters.length && this.width(letters.join("") + "...", size, bold) > max) letters.pop();
    return letters.join("") + "...";
  }
  /** Breaks text into lines no wider than `max`. */
  wrap(text: string, max: number, size: number, bold = false) {
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && this.width(longer, size, bold) > max) { lines.push(line); line = word; } else line = longer;
    }
    if (line) lines.push(line);
    return lines.map((l) => this.fit(l, max, size, bold));
  }
}

export async function pdf(fonts: Fonts, draw: (c: Canvas) => void): Promise<Uint8Array<ArrayBuffer>> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: [W, H], compress: true });
  for (const [style, data] of [["normal", fonts.regular], ["bold", fonts.bold]]) {
    doc.addFileToVFS(`${style}.ttf`, data);
    doc.addFont(`${style}.ttf`, "Roboto", style);
  }
  draw(new Canvas(doc));
  // A new document starts with a page of its own.
  doc.deletePage(1);
  return new Uint8Array(doc.output("arraybuffer"));
}

function letterhead(c: Canvas, school: School, title: string, pageWidth = W) {
  const middle = pageWidth / 2, right = pageWidth - MARGIN, room = right - MARGIN;
  let y = 56;
  c.centered(c.fit(school.name.toUpperCase(), room, 17, true), y, 17, true, middle);
  for (const line of [school.address, [school.phone, school.email].filter(Boolean).join("  |  "), school.motto].filter(Boolean)) {
    y += 14; c.centered(c.fit(line, room, 10), y, 10, false, middle);
  }
  y += 12; c.line(MARGIN, y, right, y, 1.4);
  y += 22; c.centered(c.fit(title, room, 13, true), y, 13, true, middle);
  return y + 24;
}

function pair(c: Canvas, label: string, value: string, x: number, y: number, max: number) {
  c.text(label, x, y, 10);
  const start = x + c.width(label, 10) + 5;
  c.text(c.fit(value, x + max - start, 10, true), start, y, 10, true);
}

const shown = (cell: Cell) => (cell === null ? "" : typeof cell === "number" ? grouped(cell) : typeof cell === "string" ? cell : prettyDate(cell.date));

/** Widths that fit `room`: the widest columns give way first, and their text wraps. */
export function columnWidths(natural: number[], room: number): number[] {
  const all = natural.reduce((a, b) => a + b, 0);
  if (all <= room) return natural.map((w) => (w * room) / all);
  let left = room, open = natural.length;
  for (const width of [...natural].sort((a, b) => a - b)) {
    if (width > left / open) break;
    left -= width; open--;
  }
  return natural.map((w) => Math.min(w, left / open));
}

export function drawTable(c: Canvas, school: School, table: Table, today: string) {
  const size = 8.5, pad = 4, step = 11, all = [...table.rows, ...(table.totals ? [table.totals] : [])];
  const natural = table.columns.map((title, i) => {
    const heading = Math.max(...title.split(" ").map((w) => c.width(w, size, true)));
    return all.reduce((n, cells) => Math.max(n, c.width(shown(cells[i]), size, cells === table.totals)), heading) + 2 * pad + 1;
  });
  const wide = natural.reduce((a, b) => a + b, 0) > W - 2 * MARGIN;
  const pageWidth = wide ? H : W, bottom = (wide ? W : H) - 50, room = pageWidth - 2 * MARGIN;
  const widths = columnWidths(natural, room), starts = widths.reduce((s, w) => [...s, s.at(-1)! + w], [MARGIN]);
  const number = table.columns.map((_, i) => all.some((cells) => typeof cells[i] === "number"));
  const linesOf = (cells: string[], bold: boolean) => cells.map((text, i) => c.wrap(text, widths[i] - 2 * pad, size, bold));
  let y = 0, page = 0;
  const row = (lines: string[][], height: number, bold: boolean) => {
    if (bold) c.fill(MARGIN, y, room, height, 0.88);
    lines.forEach((cell, i) => cell.forEach((text, n) =>
      c.text(text, number[i] ? starts[i + 1] - pad - c.width(text, size, bold) : starts[i] + pad, y + step + n * step, size, bold)));
    y += height;
    c.line(MARGIN, y, pageWidth - MARGIN, y, 0.3);
  };
  const heightOf = (lines: string[][]) => Math.max(1, ...lines.map((l) => l.length)) * step + 6;
  const heading = linesOf(table.columns, true);
  const start = () => {
    c.newPage(wide);
    if (++page === 1) {
      y = letterhead(c, school, table.title.toUpperCase(), pageWidth);
      for (const line of c.wrap(table.about, room, 9.5)) { c.text(line, MARGIN, y, 9.5); y += 13; }
    } else {
      y = 40;
      c.text(c.fit(`${school.name}: ${table.title}`, room, 9, true), MARGIN, y, 9, true);
      y += 10;
    }
    c.text(`Printed ${prettyDate(today)} with Doline School. Page ${page}`, MARGIN, bottom + 22, 8);
    row(heading, heightOf(heading), true);
  };
  start();
  for (const cells of all) {
    const last = cells === table.totals, lines = linesOf(cells.map(shown), last), height = heightOf(lines);
    if (y + height > bottom) start();
    row(lines, height, last);
  }
}

const initials = (name: string) => name.split(" ").filter(Boolean).map((w) => w[0].toUpperCase()).join("");
const RIGHT = W - MARGIN, ROOM = RIGHT - MARGIN;

/** One pupil per page. */
export function drawReportCard(c: Canvas, school: School, report: ClassReport, row: ReportRow, nextTerm: Term | undefined, today: string) {
  c.newPage();
  const { student: s, result: r } = row, rank = ranked(report.section), columns = report.assessments;
  let y = letterhead(c, school, `PUPIL'S REPORT: ${termLabel(report.term).toUpperCase()}`);
  pair(c, "Name:", `${s.lastName} ${s.firstName}`, MARGIN, y, 300);
  pair(c, "Class:", report.className, 350, y, 200);
  y += 16;
  pair(c, "Admission no:", s.admissionNo, MARGIN, y, 300);
  if (row.daysRecorded > 0) pair(c, "Days attended:", `${row.daysPresent} of ${row.daysRecorded}`, 350, y, 200);
  y += 22;

  const gradeX = 430, finalX = 390, columnWidth = columns.length ? Math.min(60, (finalX - 200) / columns.length) : 0;
  const firstX = finalX - columnWidth * columns.length, gradeWidth = rank ? 34 : 62, remarkX = gradeX + gradeWidth + 2;
  c.fill(MARGIN, y - 12, ROOM, 18, 0.88);
  c.text("Subject", MARGIN + 4, y, 9.5, true);
  columns.forEach((a, i) => c.text(c.fit(`${initials(a.name)} /${a.maxMark}`, columnWidth - 4, 9, true), firstX + i * columnWidth, y, 9, true));
  c.text("Mark", finalX, y, 9.5, true);
  c.text("Grade", gradeX, y, 9.5, true);
  y += 20;
  for (const x of r.subjects) {
    c.text(c.fit(x.subject.name, firstX - MARGIN - 10, 10), MARGIN + 4, y, 10);
    columns.forEach((a, i) => c.text(String(x.scores[a.id] ?? "-"), firstX + i * columnWidth, y, 10));
    c.text(String(x.finalMark ?? "-"), finalX, y, 10, true);
    c.text(c.fit(x.grade?.label ?? "-", gradeWidth, 10, true), gradeX, y, 10, true);
    c.text(c.fit(x.grade?.remark ?? "", RIGHT - remarkX, 8), remarkX, y, 8);
    c.line(MARGIN, y + 6, RIGHT, y + 6, 0.3);
    y += 19;
  }
  y += 10;
  if (rank) {
    if (r.total === null) c.text("Results incomplete: a mark is missing, so no aggregate or position is given.", MARGIN, y, 10);
    else {
      pair(c, "Total:", `${r.total}`, MARGIN, y, 100);
      pair(c, "Average:", `${r.average}%`, 130, y, 100);
      if (r.aggregate !== null) pair(c, "Aggregate:", `${r.aggregate}`, 230, y, 90);
      if (r.division !== null) pair(c, "Division:", r.division, 330, y, 90);
      if (school.showPositions) pair(c, "Position:", `${r.position} of ${r.classSize}`, 425, y, 130);
    }
    y += 28;
  }
  for (const [title, comment] of [["Class teacher's comment", row.comment.classTeacher], ["Headteacher's comment", row.comment.headteacher]]) {
    c.text(title, MARGIN, y, 10, true);
    y += 16;
    const lines = c.wrap(comment, ROOM, 10).slice(0, 3);
    if (!lines.length) { c.line(MARGIN, y, RIGHT, y, 0.3); y += 16; }
    for (const line of lines) { c.text(line, MARGIN, y, 10); y += 14; }
    y += 10;
    c.text("Signature: ______________________", MARGIN, y, 10);
    y += 28;
  }
  if (nextTerm) { c.text(`Next term begins: ${prettyDate(nextTerm.startDate)}`, MARGIN, y, 10, true); y += 20; }
  const key = columns.map((a) => `${initials(a.name)}: ${a.name}, counts ${a.weight}%`).join("; ");
  for (const line of c.wrap(key, ROOM, 8)) { c.text(line, MARGIN, y, 8); y += 11; }
  c.text(`Printed ${prettyDate(today)} with Doline School. Not valid without the school's stamp.`, MARGIN, H - 34, 8);
}

/** `due` is the pupil's balance now, not at the time of an older payment. */
export function drawReceipt(c: Canvas, school: School, s: Student, className: string, term: Term | undefined, p: Payment, due: number, today: string) {
  c.newPage();
  let y = letterhead(c, school, p.voidedAt === null ? "FEES RECEIPT" : "FEES RECEIPT (VOIDED)");
  const rows = [
    ["Receipt no:", p.receiptNo], ["Date:", prettyDate(p.paidOn)], ["Pupil:", `${s.lastName} ${s.firstName} (${s.admissionNo})`],
    ["Class:", className], ["Term:", term ? termLabel(term) : ""], ["Paid by:", p.payer],
    ["Method:", [METHODS[p.method].label, p.reference].filter(Boolean).join(", ref ")],
  ];
  for (const [label, value] of rows) if (value) { pair(c, label, value, MARGIN, y, ROOM); y += 19; }
  y += 8;
  c.fill(MARGIN, y - 16, ROOM, 26, 0.88);
  c.text("Amount received", MARGIN + 8, y + 1, 12, true);
  const amount = ugx(p.amount);
  c.text(amount, RIGHT - 8 - c.width(amount, 14, true), y + 1, 14, true);
  y += 32;
  const on = prettyDate(today);
  c.text(due > 0 ? `Balance as at ${on}: ${ugx(due)}` : due < 0 ? `In credit as at ${on}: ${ugx(-due)}` : `Fees fully paid as at ${on}`, MARGIN, y, 11);
  if (p.voidedAt !== null) { y += 18; c.text(c.fit(`Voided: ${p.voidReason}`, ROOM, 11, true), MARGIN, y, 11, true); }
  y += 36;
  c.text(`Received by: ${p.receivedBy}`, MARGIN, y, 10);
  c.text("Signature: ______________________", 330, y, 10);
}
export type Draw = (c: Canvas) => void;

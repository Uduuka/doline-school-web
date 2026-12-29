// Makes an Excel workbook with one sheet, the same as the apps' print/Excel.kt.
import type { Cell, Table } from "./tables.ts";
import type { School } from "./types.ts";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const LINK = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

// Places in the cellXfs list below. A number or date takes the style after its row's own.
const PLAIN = 0, BOLD = 3, TITLE = 6, HEADER = 7, HEADER_RIGHT = 8;
const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="d\\ mmm\\ yyyy"/></numFmts>` +
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE0E6EC"/></patternFill></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="9"><xf/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/>' +
  '<xf fontId="1" applyFont="1"/><xf numFmtId="3" fontId="1" applyNumberFormat="1" applyFont="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/><xf fontId="2" applyFont="1"/>' +
  '<xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>';

// XML cannot hold control characters at all, and one would make the whole file unreadable.
const escape = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, "")
  .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const columnName = (i: number): string => (i >= 26 ? columnName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const lengthOf = (c: Cell) => (c === null ? 0 : typeof c === "number" ? (String(c).length * 4) / 3 : typeof c === "string" ? c.length : 11);

function cell(at: string, value: Cell, style: number): string {
  if (value === null || value === "") return "";
  if (typeof value === "number") return `<c r="${at}" s="${style + 1}"><v>${value}</v></c>`;
  // Excel counts days from 30 December 1899.
  if (typeof value === "object") return `<c r="${at}" s="${style + 2}"><v>${Date.parse(value.date) / 86_400_000 + 25569}</v></c>`;
  // Text stays text, so a name or note that starts with "=" is never run as a formula.
  return `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
}

export function excel(school: School, table: Table): Uint8Array<ArrayBuffer> {
  const header = 5, all = [...table.rows, ...(table.totals ? [table.totals] : [])];
  const rows = [
    [cell("A1", school.name, TITLE)], [cell("A2", table.title, BOLD)], [cell("A3", table.about, PLAIN)], [],
    table.columns.map((title, i) => cell(columnName(i) + header, title, all.some((cells) => typeof cells[i] === "number") ? HEADER_RIGHT : HEADER)),
    ...all.map((cells, r) => cells.map((value, i) => cell(columnName(i) + (header + 1 + r), value, cells === table.totals ? BOLD : PLAIN))),
  ];
  const widths = table.columns.map((title, i) => {
    // Three more than the longest word of the heading leaves room for its filter button.
    const word = Math.max(...title.split(" ").map((w) => w.length)) + 3, longest = all.reduce((n, cells) => Math.max(n, lengthOf(cells[i])), word);
    return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(45, Math.max(6, Math.ceil(longest) + 2))}" customWidth="1"/>`;
  });
  const sheet = `${XML}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${header}" topLeftCell="A${header + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${widths.join("")}</cols><sheetData>${rows.map((cells, i) => `<row r="${i + 1}">${cells.join("")}</row>`).join("")}</sheetData>` +
    (table.rows.length ? `<autoFilter ref="A${header}:${columnName(table.columns.length - 1)}${header + table.rows.length}"/>` : "") +
    `<pageSetup paperSize="9" orientation="${table.columns.length > 7 ? "landscape" : "portrait"}" fitToHeight="0"/></worksheet>`;
  const name = escape(table.title.replace(/[[\]:*?/\\']/g, " ").slice(0, 31).trim());
  return zip([
    ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`],
    ["_rels/.rels", `${XML}<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${LINK}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${XML}<workbook xmlns="${MAIN}" xmlns:r="${LINK}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${XML}<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${LINK}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${LINK}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES], ["xl/worksheets/sheet1.xml", sheet],
  ]);
}

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
const crc = (bytes: Uint8Array) => ~bytes.reduce((c, b) => crcTable[(c ^ b) & 255] ^ (c >>> 8), -1);

/** A zip file with its parts stored as they are, not compressed. */
function zip(files: [path: string, text: string][]): Uint8Array<ArrayBuffer> {
  const little = (...fields: [value: number, size: number][]) => fields.flatMap(([v, size]) => Array.from({ length: size }, (_, i) => (v >>> (8 * i)) & 255));
  const parts: ArrayLike<number>[] = [], index: number[] = [];
  let at = 0;
  for (const [path, text] of files) {
    const name = [...new TextEncoder().encode(path)], bytes = new TextEncoder().encode(text);
    // Version, flags, method, time, date (1 Jan 1980), checksum, sizes, name length, extra length.
    const about = little([20, 2], [0, 2], [0, 2], [0, 2], [33, 2], [crc(bytes), 4], [bytes.length, 4], [bytes.length, 4], [name.length, 2], [0, 2]);
    const local = [...little([0x04034b50, 4]), ...about, ...name];
    index.push(...little([0x02014b50, 4], [20, 2]), ...about, ...little([0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), ...name);
    parts.push(local, bytes);
    at += local.length + bytes.length;
  }
  parts.push(index, little([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [index.length, 4], [at, 4], [0, 2]));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let to = 0;
  for (const part of parts) { out.set(part, to); to += part.length; }
  return out;
}

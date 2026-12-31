import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { calculate, DEFAULT_BANDS } from "../src/lib/domain.ts";
import { excel } from "../src/lib/excel.ts";
import { aboutPupil, columnWidths, drawReceipt, drawReportCard, drawTable, pdf, type Draw } from "../src/lib/pdf.ts";
import type { ClassReport } from "../src/lib/school.ts";
import { classResults, feeBalances, feeStatement, markSheet, pupilList, registerList, type Table } from "../src/lib/tables.ts";
import type { Assessment, Charge, Payment, School, SchoolClass, Student, Subject, Term } from "../src/lib/types.ts";

const today = "2026-12-29", at = Date.parse("2026-12-01T09:00:00Z"), row = { updatedAt: 1, deleted: false };
const school: School = { id: "school", name: "Kira Hill Primary School", motto: "", address: "Kira", phone: "0772123456", email: "", showPositions: true, divisionOneMax: 12, divisionTwoMax: 23, divisionThreeMax: 29, divisionFourMax: 34, updatedAt: 1 };
const pupil = (id: string, lastName: string, more: Partial<Student> = {}): Student => ({
  ...row, id, admissionNo: `2026/000${id}`, firstName: "Test", lastName, gender: "FEMALE", dateOfBirth: null, classId: "p5", residence: "DAY", lin: "", status: "ACTIVE",
  guardianName: "Parent", guardianPhone: "+256701234567", guardianRelation: "", notes: "", admittedOn: today, consentAt: 1, ...more,
});
const a = pupil("1", "Okello", { guardianName: '=1+1 <A&B> "x"\u0001', dateOfBirth: "2016-03-09" }), b = pupil("2", "Ŋakut"), both = [a, b];
const p5: SchoolClass = { ...row, id: "p5", level: "P5", stream: "", classTeacherId: null };
const term: Term = { ...row, id: "t", year: 2026, number: 3, startDate: "2026-09-01", endDate: "2026-12-31", current: true };
const eot: Assessment = { ...row, id: "e", termId: "t", name: "End of term", maxMark: 100, weight: 100, sortOrder: 1, locked: false };
const subjects = ["English", "Mathematics", "Integrated Science", "Social Studies with RE"].map((name, i): Subject => ({ ...row, id: `s${i}`, name, code: name, section: "UPPER_PRIMARY", counted: true, sortOrder: i }));
const marks = new Map(subjects.flatMap((s, i) => [[`e|1|${s.id}`, 60 + i], [`e|2|${s.id}`, 91]] as [string, number][]));
const results = calculate("UPPER_PRIMARY", ["1", "2"], subjects, [eot], marks, DEFAULT_BANDS.PRIMARY, [12, 23, 29, 34]);
const report: ClassReport = {
  term, className: "P5", section: "UPPER_PRIMARY", assessments: [eot],
  rows: [1, 0].map((i) => ({ student: both[i], result: results[i], comment: { id: "", classTeacher: "Good work", headteacher: "", updatedAt: 0 }, daysPresent: i, daysRecorded: 1 })),
};
const charge = (id: string, studentId: string, amount: number, description = "Tuition"): Charge => ({ ...row, id, studentId, termId: "t", feeItemId: null, description, amount, createdBy: "x", createdAt: at });
const charges = [charge("c1", "1", 300_000), charge("c2", "2", 300_000)];
const pay = (id: string, amount: number, voidedAt: number | null = null): Payment => ({ id, receiptNo: `W1-0000${id}`, studentId: "1", termId: "t", amount, method: "CASH", reference: "", payer: "Mother", paidOn: "2026-12-05", receivedBy: "Bursar", voidedAt, voidReason: voidedAt ? "Mistake" : "", createdAt: at + 1000, updatedAt: 1 });
const payments = [pay("1", 350_000), pay("2", 1_000, at)];
const className = () => "P5";

const font = (name: string) => readFileSync(new URL(`../public/fonts/Roboto-${name}.ttf`, import.meta.url)).toString("base64");
const fonts = { regular: font("Regular"), bold: font("Bold") };
/** Set SHARE_OUT to a folder to keep every file. */
const keep = (name: string, bytes: Uint8Array) => { if (process.env.SHARE_OUT) writeFileSync(`${process.env.SHARE_OUT}/${name}`, bytes); };
async function pages(name: string, draw: Draw) {
  const bytes = await pdf(fonts, draw);
  keep(`${name}.pdf`, bytes);
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), "%PDF-");
  return Buffer.from(bytes).toString("latin1").match(/\/Type \/Page\b/g)!.length;
}
/** The sheet's rows as text. The parts are stored uncompressed, so they can be read straight out of the file. */
function cells(name: string, table: Table) {
  const bytes = excel(school, table);
  keep(`${name}.xlsx`, bytes);
  const text = new TextDecoder().decode(bytes);
  return [...text.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) => [...r[1].matchAll(/<(?:v|t)(?: [^>]*)?>(.*?)<\/(?:v|t)>/gs)].map((c) => c[1]));
}
const both2 = async (name: string, table: Table) => ({ rows: cells(name, table), pages: await pages(name, (c) => drawTable(c, school, table, today)) });

test("pupils are shared with dates as dates and text as text", async () => {
  const { rows } = await both2("pupils", pupilList(both, className, "All classes, Active"));
  assert.equal(rows[4][0], "Admission no");
  assert.deepEqual(rows[5], ["2026/0001", "Okello Test", "Female", "42438", "P5", "Day", "=1+1 &lt;A&amp;B&gt; &quot;x&quot;", "+256701234567"]);
});

test("results, register and marks", async () => {
  const { rows } = await both2("results", classResults(school, report));
  assert.deepEqual(rows[5], ["1", "2026/0002", "Ŋakut Test", "91", "D1", "91", "D1", "91", "D1", "91", "D1", "364", "91", "4", "I", "1", "1"]);
  const { rows: register } = await both2("register", registerList(p5, today, both, new Map([["1", "LATE"], ["2", "ABSENT"]])));
  assert.equal(register[2][0], "Present 0, Late 1, Absent 1, Excused 0");
  const { rows: sheet } = await both2("marks", markSheet(p5, subjects[0], eot, term, both, (s) => (s.id === "1" ? 0 : null)));
  // A nought was scored; a blank was not sat.
  assert.deepEqual(sheet.slice(5), [["2026/0001", "Okello Test", "0"], ["2026/0002", "Ŋakut Test"]]);
});

test("fees leave out voided payments and add up", async () => {
  const { rows } = await both2("fees", feeBalances(both, className, charges, payments, "All classes", today));
  assert.deepEqual(rows.at(-1), ["Total", "600000", "350000", "250000"]);
  const { rows: lines } = await both2("statement", feeStatement(a, "P5", charges.slice(0, 1), payments, () => "Term 3, 2026", today));
  assert.deepEqual(lines.slice(5).map((r) => r.at(-1)), ["300000", "-50000", "-50000"]);
});

test("report cards and receipts are one page each", async () => {
  assert.equal(await pages("report", (c) => report.rows.forEach((r) => drawReportCard(c, school, report, r, undefined, today))), 2);
  // The badge, no position, and a pupil with a mark missing.
  const badge = readFileSync(new URL("./badge.jpg", import.meta.url)).toString("base64");
  const photo = { ...report, rows: report.rows.map((r, i) => (i ? r : { ...r, student: { ...r.student, photo: badge } })) };
  assert.equal(await pages("report-photo", (c) => photo.rows.forEach((r) => drawReportCard(c, { ...school, badge }, photo, r, undefined, today))), 2);
  const others = [["badge", { ...school, badge }], ["plain", { ...school, showPositions: false }], ["damaged", { ...school, badge: "AAAA" }]] as const;
  const mid: Assessment = { ...eot, id: "m", name: "Mid term", weight: 0 }, sets = { ...report, assessments: [mid, eot] };
  for (const [name, x] of others) assert.equal(await pages(`report-${name}`, (c) => sets.rows.forEach((r) => drawReportCard(c, x, sets, r, undefined, today))), 2);
  assert.deepEqual(aboutPupil(school, report, report.rows[0])[3], ["Position:", "1 out of 2"]);
  assert.ok(!aboutPupil(others[1][1], report, report.rows[0]).some(([label]) => label === "Position:"));
  assert.equal(await pages("receipt", (c) => drawReceipt(c, school, a, "P5", term, payments[1], -50_000, today)), 1);
});

test("a long list runs over many pages, and columns always fit", async () => {
  const many = Array.from({ length: 400 }, (_, i) => pupil(String(i), "Nakanwagi 😀", { firstName: "Immaculate Theopista" }));
  const { rows, pages: n } = await both2("long", pupilList(many, className, "All classes"));
  assert.equal(rows.length, 405);
  assert.ok(n > 5);
  assert.deepEqual(columnWidths([10, 200, 300], 210), [10, 100, 100]);
  assert.deepEqual(columnWidths([10, 40], 100), [20, 80]);
});

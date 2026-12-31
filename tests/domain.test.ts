// The apps' own cases, from doline-school's DomainTest.kt.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as d from "../src/lib/domain.ts";
import { hashPin } from "../src/lib/pin.ts";
import type { Section } from "../src/lib/types.ts";

const subjects = ["eng", "mtc", "sci", "sst"].map((id) => ({ id, name: id, counted: true }));
function report(marks: Record<string, (number | null)[]>, section: Section = "UPPER_PRIMARY", list = subjects) {
  const map = new Map(Object.entries(marks).flatMap(([s, row]) => row.flatMap((m, i) => (m === null ? [] : [[`eot|${s}|${list[i].id}`, m] as const]))));
  return d.calculate(section, Object.keys(marks), list, [{ id: "eot", maxMark: 100, weight: 100 }], map, d.DEFAULT_BANDS.PRIMARY, [12, 23, 29, 34]);
}

test("grades at every boundary", () => {
  const expected = { 100: "D1", 90: "D1", 89: "D2", 80: "D2", 79: "C3", 70: "C3", 69: "C4", 60: "C4", 59: "C5", 55: "C5", 54: "C6", 50: "C6", 49: "P7", 45: "P7", 44: "P8", 40: "P8", 39: "F9", 0: "F9" };
  for (const [mark, grade] of Object.entries(expected)) assert.equal(d.gradeFor(d.DEFAULT_BANDS.PRIMARY, +mark)?.label, grade, mark);
});
test("divisions at every boundary", () => {
  const expected = { 4: "I", 12: "I", 13: "II", 23: "II", 24: "III", 29: "III", 30: "IV", 34: "IV", 35: "U", 36: "U" };
  for (const [aggregate, division] of Object.entries(expected)) assert.equal(d.divisionFor([12, 23, 29, 34], +aggregate), division, aggregate);
  assert.equal(d.divisionsValid([12, 12, 29, 34]), false);
});
test("aggregate, division, total and average", () => {
  const [r] = report({ a: [95, 82, 71, 60] });
  assert.deepEqual([r.aggregate, r.division, r.total, r.average], [10, "I", 308, 77]);
});
test("ties share a position", () => {
  const r = report({ a: [90, 90, 90, 90], b: [80, 80, 80, 80], c: [80, 80, 80, 80], d: [10, 10, 10, 10] });
  assert.deepEqual(r.map((x) => x.position), [1, 2, 2, 4]);
});
test("a missing mark is never zero", () => {
  const [a, b] = report({ a: [90, 90, null, 90], b: [0, 0, 0, 0] });
  assert.deepEqual([a.aggregate, a.division, a.position, a.total, a.subjects[0].grade?.label], [null, null, null, null, "D1"]);
  assert.deepEqual([b.aggregate, b.position], [36, 1]);
});
test("weights and different maximums", () => {
  const mid = { id: "mid", maxMark: 50, weight: 30 }, end = { id: "eot", maxMark: 100, weight: 70 };
  assert.equal(d.finalMark([mid, end], { mid: 40, eot: 80 }), 80);
  assert.equal(d.finalMark([mid, end], { mid: 30, eot: 80 }), 74);
  assert.equal(d.finalMark([mid, end], { eot: 80 }), null);
  assert.equal(d.finalMark([{ ...mid, weight: 0 }, end], { eot: 80 }), 80);
  assert.equal(d.finalMark([{ ...mid, weight: 0 }], { mid: 30 }), null);
  assert.equal(d.finalMark([{ id: "x", maxMark: 200, weight: 100 }], { x: 179 }), 90);
});
test("nursery is ranked on every subject without an aggregate, which needs exactly four", () => {
  const [n] = report({ a: [90, 90, 90, 90], b: [95, 90, 90, 90] }, "NURSERY", subjects.map((x) => ({ ...x, counted: false })));
  assert.deepEqual([n.total, n.average, n.position, n.aggregate, n.division], [360, 90, 2, null, null]);
  const [three] = report({ a: [90, 90, 90] }, "UPPER_PRIMARY", subjects.slice(0, 3));
  assert.deepEqual([three.aggregate, three.total], [null, 270]);
});
test("bad scales are refused", () => {
  assert.equal(d.bandsProblem(d.DEFAULT_BANDS.PRIMARY), null);
  assert.equal(d.bandsProblem(d.DEFAULT_BANDS.NURSERY), null);
  assert.ok(d.bandsProblem(d.DEFAULT_BANDS.PRIMARY.slice(0, -1)));
  assert.ok(d.bandsProblem([...d.DEFAULT_BANDS.PRIMARY, { label: "X", minMark: 90, points: 1, remark: "" }]));
  assert.ok(d.bandsProblem([{ label: "X", minMark: NaN, points: 1, remark: "" }]));
});
test("teacher access", () => {
  const t = { classTeacherOf: new Set(["p2"]), assignments: new Set(["p5|mtc"]) };
  assert.ok(d.canEnterMarks("TEACHER", t, "p5", "UPPER_PRIMARY", "mtc"));
  assert.ok(!d.canEnterMarks("TEACHER", t, "p5", "UPPER_PRIMARY", "eng"));
  assert.ok(d.canEnterMarks("TEACHER", t, "p2", "LOWER_PRIMARY", "eng"));
  assert.ok(!d.canSeeReports("TEACHER", t, "p5"));
  assert.ok(!d.can("TEACHER", "VIEW_FEES") && !d.can("BURSAR", "ALL_MARKS") && !d.can("SECRETARY", "VOID_PAYMENTS"));
});
test("money, phones and dates", () => {
  assert.equal(d.ugx(1_250_000), "UGX 1,250,000");
  assert.equal(d.grouped(-150_000), "-150,000");
  assert.equal(d.grouped(-999), "-999");
  assert.equal(d.parseAmount("150,000"), 150_000);
  for (const bad of ["", "0", "-5", "1.5", "abc"]) assert.equal(d.parseAmount(bad), null, bad);
  for (const p of ["0772 123 456", "+256772123456", "772123456"]) assert.equal(d.normalizePhone(p), "+256772123456");
  for (const p of ["12345", "0972123456", "07721234567"]) assert.equal(d.normalizePhone(p), null, p);
  // 22:30 UTC is already the next day in Kampala.
  assert.equal(d.prettyTime(Date.UTC(2026, 11, 31, 22, 30)), "1 Jan 2027 01:30");
});
test("a PIN hash is the one the apps make", async () => {
  // Made by the Java class the Android and desktop apps use.
  assert.equal(await hashPin("4321", "0123456789abcdef", 1000), "1000:0123456789abcdef:e03dea55e311e9ba88996f89edce97391fceb1186a1706aaa1a976b40889d098");
});

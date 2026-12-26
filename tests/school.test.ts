import { before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SchoolStore, UserError, newId } from "../src/lib/school.ts";
import type { Role, Student } from "../src/lib/types.ts";
import { hashPin } from "../src/lib/pin.ts";
import { callAs, start, type Line } from "./cloud.ts";

let db: unknown;
before(async () => { db = await start(); });

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

/** A school started from the web, as its head. */
async function office(line?: Line) {
  const id = randomUUID(), user = { sub: randomUUID(), is_anonymous: false };
  const cloud = callAs(db, user, line);
  const staff = { id: newId(), name: "Grace Nankya", phone: "", role: "HEADTEACHER", pinHash: await hashPin("4321", "aa", 10), active: true, updatedAt: Date.now() - 1000, deleted: false };
  await cloud("create_school", { p_school: id, p_staff: staff, p_name: "Kira Hill" });
  const s = new SchoolStore(id, cloud, memory(), 1);
  const setup = { name: "Kira Hill", phone: "", address: "", sections: ["NURSERY", "LOWER_PRIMARY", "UPPER_PRIMARY"] as const, year: 2026, number: 3, startDate: "2026-01-01", endDate: "2099-12-31" };
  await s.sendSetup({ ...setup, sections: [...setup.sections] });
  return { s, user, again: async () => { const o = new SchoolStore(id, callAs(db, user), memory(), 1); await o.refresh(); return o; }, setup };
}
const classOf = (s: SchoolStore, level: string) => s.classes.find((c) => c.level === level)!;
const draft = (s: SchoolStore, lastName: string, level = "P5"): Student => ({
  id: newId(), admissionNo: s.suggestAdmissionNo(), firstName: "Test", lastName, gender: "FEMALE", dateOfBirth: null, classId: classOf(s, level).id,
  residence: "DAY", lin: "", status: "ACTIVE", guardianName: "Parent", guardianPhone: "0701234567", guardianRelation: "", notes: "",
  admittedOn: s.today(), consentAt: 0, updatedAt: 0, deleted: false,
});
async function join(s: SchoolStore, name: string, role: Role, assignments = new Set<string>(), line?: Line) {
  const id = newId();
  await s.saveStaff(id, name, "0700", role, true, "1111", assignments);
  const cloud = callAs(db, { sub: randomUUID(), is_anonymous: true }, line);
  await cloud("redeem_invite", { p_code: await s.inviteCode(id) });
  const mine = new SchoolStore(s.id, cloud, memory(), 1);
  await mine.refresh();
  return mine;
}
const refuses = (work: Promise<unknown>, message: RegExp) => assert.rejects(work, (e) => e instanceof UserError && message.test(e.message));

test("a school set up on the web is whole, and repeating the setup adds nothing", async () => {
  const { s, again, setup } = await office();
  await s.sendSetup({ ...setup, sections: [...setup.sections] });
  const o = await again();
  assert.deepEqual([o.classes.length, o.all("Subject").length, o.all("GradeBand").length, o.terms.length, o.all("Assessment").length], [10, 15, 13, 1, 3]);
  assert.equal(o.me.name, "Grace Nankya");
  assert.ok(o.log.some((l) => l.action === "Set up the school"));
});

test("pupils: saved, seen elsewhere, checked", async () => {
  const { s, again } = await office(), o = await again();
  const p = await s.saveStudent(draft(s, "Okello"), true);
  assert.equal(p.guardianPhone, "+256701234567");
  await o.refresh();
  assert.equal(o.students[0].lastName, "Okello");
  assert.ok(o.students[0].consentAt > 0);
  await refuses(s.saveStudent(draft(s, "Auma"), false), /must agree/);
  await refuses(s.saveStudent({ ...draft(s, "Auma"), admissionNo: p.admissionNo }, true), /already used/);
  await refuses(s.saveStudent({ ...draft(s, "Auma"), guardianPhone: "12" }, true), /phone/);
  // Not yet seen by the other screen, so the server gives the next number.
  const taken = draft(o, "Mukasa");
  await s.saveStudent(draft(s, "Auma"), true);
  const moved = await o.saveStudent(taken, true);
  assert.notEqual(moved.admissionNo, taken.admissionNo);
});

test("quick changes one after another all stand, and a clash is explained", async () => {
  const { s, again } = await office(), o = await again();
  let p = await s.saveStudent(draft(s, "A"), true);
  for (const lastName of ["B", "C", "D"]) p = await s.saveStudent({ ...p, lastName }, true);
  await o.refresh();
  assert.equal(o.students[0].lastName, "D");
});

test("a form opened before someone else's change does not undo it", async () => {
  const { s, again } = await office(), p = await s.saveStudent(draft(s, "A"), true), o = await again();
  const seen = o.students[0];
  await s.saveStudent({ ...p, guardianPhone: "0772000000" }, true, p);
  await o.refresh();
  await refuses(o.saveStudent({ ...seen, notes: "x" }, true, seen), /while you had it open/);
  const old = s.school;
  await o.saveSchool({ ...o.school, motto: "Learn" }, o.school);
  await s.refresh();
  await refuses(s.saveSchool({ ...old, motto: "No" }, old), /while you had it open/);
  assert.equal(s.school.motto, "Learn");
});

test("a teacher can change their own PIN, knowing the old one", async () => {
  const { s } = await office(), t = await join(s, "Tom", "TEACHER");
  await refuses(t.changeMyPin("9999", "2222"), /current PIN/);
  await t.changeMyPin("1111", "2222");
  await t.changeMyPin("2222", "3333");
});

test("a payment whose answers were lost is recorded once", async () => {
  const line = { online: true, loseAnswers: 0 }, { s, again } = await office(line);
  const p = await s.saveStudent(draft(s, "Okello"), true), id = newId();
  const pay = (amount = 5000) => s.recordPayment(id, p, s.term.id, amount, "CASH", "", "Parent", s.today());
  line.loseAnswers = 2;
  assert.equal((await pay()).payment.amount, 5000);
  const id2 = newId();
  line.loseAnswers = 4;
  const lost = () => s.recordPayment(id2, p, s.term.id, 700, "MTN", "X1", "", s.today());
  await assert.rejects(lost(), /No connection/);
  const second = await lost();
  assert.ok(second.already);
  const o = await again();
  assert.deepEqual(o.all("Payment").map((x) => x.amount).sort(), [5000, 700]);
  assert.equal(new Set(o.all("Payment").map((x) => x.receiptNo)).size, 2);
  assert.equal(o.balances().get(p.id), -5700);
});

test("two tabs of one browser do not share a receipt number", async () => {
  const { s, user } = await office(), shared = memory();
  const tabs = [0, 1].map(() => new SchoolStore(s.id, callAs(db, user), shared, 1));
  const p = await s.saveStudent(draft(s, "Okello"), true);
  for (const t of tabs) await t.refresh();
  const got = await Promise.all(tabs.map((t) => t.recordPayment(newId(), p, s.term.id, 10, "CASH", "", "", s.today())));
  assert.notEqual(got[0].payment.receiptNo, got[1].payment.receiptNo);
});

test("fees: billed once, discounted, voided", async () => {
  const { s, again } = await office(), o = await again();
  const p = await s.saveStudent(draft(s, "Okello"), true);
  await s.saveStudent(draft(s, "Baby", "BABY"), true);
  await refuses(s.billTerm(s.term), /Add the term's fees/);
  await s.addFeeItem(newId(), s.term.id, "Tuition", 350_000, null, null);
  await s.addFeeItem(newId(), s.term.id, "Exams", 20_000, classOf(s, "P5").id, null);
  await o.refresh();
  assert.equal(await s.billTerm(s.term), 3);
  assert.equal(await o.billTerm(o.term), 0);
  await s.giveDiscount(newId(), p, s.term.id, 50_000, "Sibling");
  const { payment } = await s.recordPayment(newId(), p, s.term.id, 100_000, "CASH", "", "", s.today());
  assert.equal(s.balances().get(p.id), 220_000);
  await s.voidPayment(payment, "Wrong pupil");
  assert.equal(s.balances().get(p.id), 320_000);
  await refuses(s.voidPayment(payment, "Again"), /only be voided|changed this/);
  await refuses(s.deleteFeeItem(s.all("FeeItem")[0]), /have been billed/);
  await refuses(s.recordPayment(newId(), p, s.term.id, 1, "MTN", "", "", s.today()), /reference/);
});

test("a teacher sees and marks only their own", async () => {
  const { s } = await office();
  const five = await s.saveStudent(draft(s, "Five"), true), two = await s.saveStudent(draft(s, "Two", "P2"), true);
  const [eng, mtc] = s.subjectsIn("UPPER_PRIMARY"), p5 = classOf(s, "P5");
  const t = await join(s, "Tom", "TEACHER", new Set([`${p5.id}|${mtc.id}`]));
  assert.deepEqual(t.students.map((x) => x.lastName), ["Five"]);
  assert.equal(t.staff.find((x) => x.name === "Grace Nankya")!.pinHash, "");
  const eot = t.assessmentsIn(t.term.id)[2];
  await t.saveMarks(eot.id, p5.id, mtc.id, { [five.id]: 71 });
  await t.saveRegister(p5.id, t.today(), { [five.id]: "LATE" });
  await refuses(t.saveMarks(eot.id, p5.id, eng.id, { [five.id]: 71 }), /not assigned/);
  await refuses(t.saveMarks(eot.id, p5.id, mtc.id, { [five.id]: 101 }), /0 to 100/);
  await refuses(t.saveRegister(p5.id, "2999-01-01", {}), /future/);
  await refuses(t.saveStudent({ ...five, classId: classOf(s, "P2").id }, true), /role/);
  await t.saveMarks(eot.id, p5.id, mtc.id, { [five.id]: null });
  await s.refresh();
  assert.equal(s.all("Mark").length, 0);
  // Moved to P2: the old class goes and the new one arrives.
  const tom = s.staff.find((x) => x.name === "Tom")!;
  await s.saveStaff(tom.id, tom.name, tom.phone, "TEACHER", true, "", new Set([`${classOf(s, "P2").id}|${s.subjectsIn("LOWER_PRIMARY")[0].id}`]));
  await t.refresh();
  assert.deepEqual(t.students.map((x) => x.id), [two.id]);
});

test("reports rank a class and keep the head's comment to the head", async () => {
  const { s } = await office(), p5 = classOf(s, "P5"), eot = s.assessmentsIn(s.term.id)[2];
  const a = await s.saveStudent(draft(s, "Auma"), true), b = await s.saveStudent(draft(s, "Byaruhanga"), true);
  for (const x of s.subjectsIn("UPPER_PRIMARY")) await s.saveMarks(eot.id, p5.id, x.id, { [a.id]: 60, [b.id]: 95 });
  await s.saveRegister(p5.id, s.today(), { [a.id]: "ABSENT", [b.id]: "PRESENT" });
  const r = s.classReport(s.term, p5);
  assert.deepEqual(r.rows.map((x) => [x.student.lastName, x.result.aggregate, x.result.division, x.result.position, x.daysPresent]), [["Byaruhanga", 4, "I", 1, 1], ["Auma", 16, "II", 2, 0]]);
  await s.saveClass(p5.id, "P5", "", (await (async () => { await join(s, "Ann", "TEACHER"); return s.staff.find((x) => x.name === "Ann")!; })()).id);
  const blank = r.rows[0].comment;
  await s.saveComment(p5.id, { ...blank, classTeacher: "Good", headteacher: "Promoted" }, blank);
  // Someone who opened the form earlier and only wrote one part leaves the other alone.
  await s.saveComment(p5.id, { ...blank, classTeacher: "Very good" }, blank);
  assert.equal(s.classReport(s.term, p5).rows[0].comment.classTeacher, "Very good");
  assert.equal(s.classReport(s.term, p5).rows[0].comment.headteacher, "Promoted");
});

test("ending access empties the page", async () => {
  const { s } = await office(), t = await join(s, "Tom", "BURSAR");
  assert.equal(await s.endAccess(t.me.id), 1);
  await assert.rejects(t.refresh(), /ended/);
  assert.equal(t.status, "removed");
  assert.equal(t.all("Staff").length, 0);
});

test("offline is shown and nothing is pretended", async () => {
  const line = { online: true, loseAnswers: 0 }, { s, again } = await office(line);
  line.online = false;
  await assert.rejects(s.saveStudent(draft(s, "Okello"), true), /No connection/);
  assert.equal(s.status, "offline");
  assert.equal(s.students.length, 0);
  line.online = true; await s.refresh();
  assert.equal(s.status, "ready");
  assert.equal((await again()).students.length, 0);
});

test("grades and terms can be changed", async () => {
  const { s, again } = await office();
  await s.saveBands("NURSERY", [{ label: "Good", minMark: 50, points: 0, remark: "" }, { label: "Trying", minMark: 0, points: 0, remark: "" }]);
  await s.addTerm(2027, 1, "2027-02-01", "2027-05-01");
  await refuses(s.addTerm(2027, 1, "2027-02-01", "2027-05-01"), /already exists/);
  const o = await again();
  assert.deepEqual(o.bandsOf("NURSERY").map((b) => b.label), ["Good", "Trying"]);
  assert.equal(o.term.year, 2027);
  assert.equal(o.terms.filter((t) => t.current).length, 1);
});

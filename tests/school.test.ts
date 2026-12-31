import { before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { totalIn } from "../src/lib/domain.ts";
import { byFee, unbilled } from "../src/lib/fees.ts";
import { SchoolStore, UserError, newId } from "../src/lib/school.ts";
import type { Frequency, Role, Student, Term } from "../src/lib/types.ts";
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
  await s.addFee(newId(), s.term.id, "Tuition", 350_000, [], null);
  await s.addFee(newId(), s.term.id, "Exams", 20_000, [classOf(s, "P5").id], null);
  await o.refresh();
  assert.equal(s.all("Charge").length, 3);
  await o.refresh();
  assert.equal(await o.settleFees(), 0);
  await s.giveDiscount(newId(), p, s.term.id, 50_000, "Sibling");
  const { payment } = await s.recordPayment(newId(), p, s.term.id, 100_000, "CASH", "", "", s.today());
  assert.equal(s.balances().get(p.id), 220_000);
  await s.voidPayment(payment, "Wrong pupil");
  assert.equal(s.balances().get(p.id), 320_000);
  await refuses(s.voidPayment(payment, "Again"), /only be voided|changed this/);
  await refuses(s.recordPayment(newId(), p, s.term.id, 1, "MTN", "", "", s.today()), /reference/);
});

test("balances follow the fees structure", async () => {
  const { s, again } = await office(), t = s.term.id;
  const day = await s.saveStudent(draft(s, "Okello"), true);
  const boarder = await s.saveStudent({ ...draft(s, "Auma", "P7"), residence: "BOARDING" }, true);
  const due = (p: Student, by = s) => by.balances().get(p.id) ?? 0, fee = (name: string) => s.all("FeeItem").find((f) => f.name === name)!;
  await s.addFee(newId(), t, "Tuition", 300_000, [], null);
  await s.addFee(newId(), t, "Boarding", 250_000, [], "BOARDING");
  await s.addFee(newId(), t, "Exams", 40_000, [classOf(s, "P6").id, classOf(s, "P7").id], null);
  assert.equal(s.all("FeeItem").length, 4);
  assert.deepEqual([due(day), due(boarder)], [300_000, 590_000]);

  await s.recordPayment(newId(), day, t, 120_000, "CASH", "", "", s.today());
  assert.equal(due(day), 180_000);
  const old = fee("Tuition");
  await s.changeFee(old, "School fees", 320_000);
  await s.changeFee(old, "School fees", 320_000); // sent again after a lost answer
  await refuses(s.changeFee(old, "Tuition", 1), /Someone else/);
  assert.deepEqual([due(day), due(boarder)], [200_000, 610_000]);
  const lines = byFee(s.charges.filter((c) => c.studentId === day.id), (id) => s.get("FeeItem", id)?.name);
  assert.deepEqual(lines.map((c) => [c.description, c.amount]), [["School fees", 320_000]]);

  // A secretary cannot make charges, but sees at once what a new pupil owes.
  const sec = await join(s, "Sarah", "SECRETARY");
  const late = await sec.saveStudent(draft(sec, "Mukasa"), true);
  assert.equal(due(late, sec), 320_000);
  await sec.recordPayment(newId(), late, t, 20_000, "CASH", "", "", s.today());
  assert.equal(due(late, sec), 300_000);
  await refuses(sec.settleFees(), /role/);
  await refuses(sec.addFee(newId(), t, "Sports", 1, [], null), /role/);
  assert.equal(await s.settleFees(), 1);
  assert.equal(await s.settleFees(), 0);
  await sec.refresh();
  assert.equal(due(late, sec), 300_000);
  assert.equal(sec.feesToSettle, "");

  // Moving to P7 and boarding, and back.
  const base = s.get("Student", late.id)!;
  await s.saveStudent({ ...base, classId: classOf(s, "P7").id, residence: "BOARDING" }, true);
  assert.equal(due(late), 590_000);
  await s.settleFees();
  await s.saveStudent({ ...s.get("Student", late.id)!, classId: base.classId, residence: "DAY" }, true);
  await s.settleFees();
  assert.equal(due(late), 300_000);

  // Two people correct the same fee at once: one wins, and everyone ends on that amount.
  const o = await again();
  await Promise.allSettled([s.changeFee(fee("School fees"), "School fees", 330_000), o.changeFee(o.all("FeeItem").find((f) => f.name === "School fees")!, "School fees", 340_000)]);
  for (const x of [s, o, s, o]) await x.settleFees();
  await s.refresh();
  const now = fee("School fees").amount;
  assert.deepEqual([due(day), due(day, o)], [now - 120_000, now - 120_000]);
  assert.equal(s.feesToSettle + o.feesToSettle, "");

  await s.removeFee(fee("School fees"));
  assert.deepEqual([due(day), due(boarder), due(late)], [-120_000, 290_000, -20_000]);
});

test("a new term starts from the last one's fees, and a term that is over is not charged again", async () => {
  const { s } = await office(), p = await s.saveStudent(draft(s, "Okello"), true), old = s.term;
  await s.addFee(newId(), old.id, "Tuition", 300_000, [], null);
  await s.addFee(newId(), old.id, "P6 trip", 50_000, [classOf(s, "P6").id], null);
  await s.recordPayment(newId(), p, old.id, 250_000, "CASH", "", "", s.today());
  const items = s.all("FeeItem"), moved = [{ ...p, classId: classOf(s, "P6").id }, { ...p, id: "new" }], over = { ...old, endDate: "2020-04-30" };
  assert.deepEqual(unbilled(over, [over], items, moved, s.all("Charge"), s.today(), "", 1), []);
  const raised = items.map((f) => ({ ...f, amount: f.amount + 1 })), only = new Set(items.map((f) => f.id));
  assert.deepEqual(unbilled(over, [over], raised, moved, s.all("Charge"), s.today(), "", 1, only).map((c) => [c.studentId, c.amount]), [[p.id, 1]]);
  const added = { ...items[0], id: "f", classId: null }, set = unbilled(over, [over], [added], moved, [], s.today(), "", 1, new Set(["f"]), true);
  assert.deepEqual(set.map((c) => c.studentId), [p.id, "new"]);

  const year = old.year + 1;
  await s.addTerm(year, 1, `${year}-01-01`, `${year}-04-30`);
  assert.equal(s.balances().get(p.id), 50_000);
  await s.copyFees(old, s.term);
  assert.equal(s.balances().get(p.id), 350_000);
  await refuses(s.copyFees(old, s.term), /already has fees/);
});

test("yearly, once-only, extra and new pupils' fees", async () => {
  const { s, again } = await office(), y = s.term.year + 1, due = (p: Student, by = s) => by.balances().get(p.id) ?? 0;
  // The setup's term must end before the ones here start.
  await s.addTerm(y, 1, `${y}-02-01`, `${y}-04-30`);
  s.all("Term"); const one = s.term, set = (name: string, amount: number) => s.all("FeeItem").find((f) => f.name === name && f.amount === amount)!;
  const add = (name: string, amount: number, level: string | null, kind: Frequency, newOnly = false) =>
    s.addFee(newId(), s.term.id, name, amount, level ? [classOf(s, level).id] : [], null, kind, newOnly);
  const move = (p: Student, level: string) => s.saveStudent({ ...s.get("Student", p.id)!, classId: classOf(s, level).id }, true);
  const old = await s.saveStudent(draft(s, "Okello", "P1"), true);
  await add("Tuition", 300_000, null, "TERM"); await add("Development", 50_000, null, "YEAR"); await add("Trip", 20_000, null, "EXTRA");
  await add("Uniform", 80_000, "P1", "ONCE"); await add("Uniform", 90_000, "P2", "ONCE");
  assert.equal(due(old), 450_000);
  assert.equal(set("Uniform", 80_000).termId, ""); // where app 1.3.0 does not look

  await s.addTerm(y, 2, `${y}-05-20`, `${y}-08-20`);
  const two = s.term;
  await add("Sports day", 5_000, null, "EXTRA");
  await s.copyFees(one, two);
  await refuses(s.copyFees(one, two), /already has fees/);
  assert.equal(due(old), 755_000);
  const late = await s.saveStudent(draft(s, "Mukasa", "P1"), true);
  assert.equal(due(late), 435_000);
  await s.settleFees();
  await s.changeFee(set("Uniform", 80_000), "School uniform", 85_000);
  assert.ok(set("School uniform", 90_000));
  await s.changeFee(set("Development", 50_000), "Development", 60_000);
  assert.deepEqual([due(old), due(late)], [765_000, 450_000]);

  await s.addTerm(y + 1, 1, `${y + 1}-02-01`, `${y + 1}-04-30`);
  await move(old, "P2"); await move(late, "P2");
  assert.deepEqual([due(old), due(late)], [765_000, 450_000]);
  await s.copyFees(two, s.term);
  assert.deepEqual([due(old), due(late)], [1_125_000, 810_000]);
  const p2 = await s.saveStudent(draft(s, "Auma", "P2"), true);
  await s.settleFees();
  assert.equal(due(p2), 450_000);
  await refuses(s.changeFee(set("School uniform", 90_000), "School uniform", 90_000, "TERM"), /only be changed in the term/);
  await s.removeFee(set("School uniform", 90_000));
  assert.deepEqual([due(old), due(late), due(p2)], [1_125_000, 810_000, 360_000]);
  assert.equal(await s.settleFees(), 0);
  const o = await again();
  assert.deepEqual([o.feesToSettle, due(old, o)], ["", 1_125_000]);

  // New pupils only: joined since the last term ended. The rule itself, as pupils cannot join in the future.
  const rule = (joined: string, terms: Term[], since: Term) => unbilled(s.term, terms, [{ ...set("Tuition", 300_000), id: "n", termId: "", sinceTermId: since.id, frequency: "ONCE", newOnly: true }],
    [{ ...old, admittedOn: joined }], [], s.today(), "", 1).length;
  assert.deepEqual([`${y}-04-30`, `${y}-05-01`, `${y}-12-01`].map((d) => rule(d, s.terms, two)), [0, 1, 1]);
  assert.deepEqual([`${y + 1}-01-31`, `${y + 1}-02-01`].map((d) => rule(d, [s.term], s.term)), [0, 1]);
  await refuses(s.saveStudent({ ...s.get("Student", old.id)!, admittedOn: `${y}-01-01` }, true), /date admitted/);
});

test("a fee from before kinds can be made once-only for new pupils", async () => {
  const { s } = await office(), p = await s.saveStudent(draft(s, "Okello"), true);
  await s.addFee(newId(), s.term.id, "Uniform", 80_000, [], null);
  assert.equal(s.balances().get(p.id), 80_000);
  await s.saveStudent({ ...s.get("Student", p.id)!, admittedOn: "2025-02-01" }, true);
  await s.changeFee(s.all("FeeItem")[0], "Uniform", 80_000, "ONCE", true);
  assert.equal(s.balances().get(p.id), 0);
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

test("the school chooses its exam sets, and unticked ones keep their marks", async () => {
  const { s } = await office(), p5 = classOf(s, "P5"), first = s.term, [bot, mid, eot] = s.assessmentsIn(first.id);
  const a = await s.saveStudent(draft(s, "Auma"), true), subjects = s.subjectsIn("UPPER_PRIMARY");
  for (const x of subjects) { await s.saveMarks(mid.id, p5.id, x.id, { [a.id]: 50 }); await s.saveMarks(eot.id, p5.id, x.id, { [a.id]: 91 }); }
  for (const x of subjects.slice(1)) await s.saveMarks(bot.id, p5.id, x.id, { [a.id]: 40 });
  const choose = (b: number | null, m: number | null, e: number | null) => s.chooseSets(first.id, { [bot.id]: b, [mid.id]: m, [eot.id]: e });
  await refuses(choose(null, null, null), /at least one exam set/);
  await refuses(choose(0, 0, null), /must count/);
  await refuses(choose(0, NaN, null), /between 0 and 100/);
  // One mark of the first set is missing, so it has no total.
  const all = s.classReport(first, p5);
  assert.deepEqual(all.assessments.map((x) => totalIn(all.rows[0].result, x.id)), [null, 200, 364]);
  await choose(null, 100, null);
  const one = s.classReport(first, p5);
  assert.deepEqual([one.assessments.map((x) => x.id), one.rows[0].result.total], [[mid.id], 200]);
  await refuses(s.saveMarks(eot.id, p5.id, subjects[0].id, { [a.id]: 10 }), /no longer exists/);
  // The next term starts the same way.
  await s.addTerm(first.year + 1, 1, `${first.year + 1}-02-01`, `${first.year + 1}-05-01`);
  assert.deepEqual(s.assessmentsIn(s.term.id).map((x) => [x.name, x.weight]), [["Mid term", 100]]);
  assert.equal(s.everyAssessmentIn(s.term.id).length, 3);
  await choose(null, null, 100);
  await s.refresh();
  assert.equal(s.classReport(first, p5).rows[0].result.total, 364);
  assert.deepEqual(s.assessmentsIn(s.term.id).map((x) => x.name), ["Mid term"]);
});

test("the largest badge and photo fit in their rows", async () => {
  const { s } = await office(), badge = Buffer.alloc(10_500, 7).toString("base64");
  await s.saveSchool({ ...s.school, badge, motto: "Strive to excel" }, s.school);
  await s.refresh();
  assert.equal(s.school.badge, badge);
  const p = await s.saveStudent(draft(s, "Okello"), true), photo = Buffer.alloc(6_000, 7).toString("base64");
  await s.saveStudent({ ...p, photo, notes: "x".repeat(2000) }, false, p);
  await s.refresh();
  assert.equal(s.get("Student", p.id)!.photo, photo);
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

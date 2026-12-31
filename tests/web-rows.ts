// Writes one school's rows, made by the web, for the apps' WebRowsTest to read:
//   node tests/web-rows.ts ../doline-school/composeApp/src/desktopTest/resources/web-rows.json
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { callAs, start } from "./cloud.ts";
import { newId, SchoolStore } from "../src/lib/school.ts";
import { KINDS } from "../src/lib/types.ts";

const cloud = callAs(await start(), { sub: randomUUID(), is_anonymous: false }), school = randomUUID();
await cloud("create_school", { p_school: school, p_name: "Web", p_staff: { id: newId(), name: "Head", phone: "", role: "HEADTEACHER", pinHash: "1:a:b", active: true, updatedAt: Date.now(), deleted: false } });
const s = new SchoolStore(school, cloud, { getItem: () => null, setItem: () => {} });
await s.sendSetup({ name: "Web", phone: "", address: "", sections: ["NURSERY", "LOWER_PRIMARY", "UPPER_PRIMARY"], year: 2026, number: 3, startDate: "2026-09-01", endDate: "2099-12-31" });
const c = s.classes[7], subject = s.subjectsIn("UPPER_PRIMARY")[0], end = s.assessmentsIn(s.term.id)[2];
const pupil = (lastName: string, dateOfBirth: string | null) => s.saveStudent({
  id: newId(), admissionNo: s.suggestAdmissionNo(), firstName: "Web", lastName, gender: "MALE", dateOfBirth, classId: c.id, residence: "BOARDING", lin: "",
  status: "ACTIVE", guardianName: "Parent", guardianPhone: "0772123456", guardianRelation: "", notes: "", admittedOn: s.today(), consentAt: 0, photo: "", updatedAt: 0, deleted: false,
}, true);
const a = await pupil("Dated", "2016-03-14"), b = await pupil("Undated", null);
await s.saveStaff(newId(), "Tom", "", "TEACHER", true, "1111", new Set([`${c.id}|${subject.id}`]));
await s.saveClass(c.id, c.level, "East", s.staff[1].id);
await s.saveRegister(c.id, s.today(), { [a.id]: "PRESENT", [b.id]: "EXCUSED" });
await s.saveMarks(end.id, c.id, subject.id, { [a.id]: 71, [b.id]: null });
const comment = { id: `${s.term.id}|${a.id}`, classTeacher: "", headteacher: "", updatedAt: 0 };
await s.saveComment(c.id, { ...comment, classTeacher: "Good" }, comment);
await s.addFee(newId(), s.term.id, "Tuition", 350_000, [], null);
await s.addFee(newId(), s.term.id, "Boarding", 400_000, [c.id], "BOARDING");
await s.addFee(newId(), s.term.id, "Uniform", 80_000, [], null, "ONCE", true);
await s.giveDiscount(newId(), a, s.term.id, 50_000, "Sibling");
for (const method of ["CASH", "BANK", "MTN", "AIRTEL", "SCHOOLPAY"] as const) await s.recordPayment(newId(), a, s.term.id, 1000, method, "R1", "", s.today());
await s.voidPayment(s.all("Payment")[0], "Test");
const { rows } = (await cloud("pull_rows", { p_school: school, p_after: 0, p_limit: 1000 })) as { rows: { kind: string }[] };
const missing = KINDS.filter((k) => !rows.some((r) => r.kind === k));
if (missing.length) throw new Error("No rows for " + missing);
writeFileSync(process.argv[2], JSON.stringify(rows));
console.log(rows.length, "rows");
process.exit();

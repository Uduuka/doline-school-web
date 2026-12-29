// The lists that can be shared, the same as the apps' print/Lists.kt. Change both together.
import { ATTENDANCE, classLabel, dayOf, GENDER, METHODS, prettyDate, ranked, RESIDENCE, termLabel } from "./domain.ts";
import type { ClassReport } from "./school.ts";
import type { Assessment, AttendanceStatus, Charge, Payment, School, SchoolClass, Student, Subject, Term } from "./types.ts";

export type Cell = string | number | { date: string } | null;
/** `about` says what the list covers. */
export type Table = { title: string; about: string; columns: string[]; rows: Cell[][]; totals?: Cell[] };

const nameOf = (s: Student) => `${s.lastName} ${s.firstName}`;
const counted = (n: number) => (n === 1 ? "1 pupil" : `${n} pupils`);
const day = (iso: string | null): Cell => (iso && /^\d{4}-\d\d-\d\d$/.test(iso) ? { date: iso } : null);
type ClassName = (id: string) => string;

/** `about` says which pupils were chosen, such as "P5, Active". */
export const pupilList = (students: Student[], className: ClassName, about: string): Table => ({
  title: "Pupils", about: `${about}, ${counted(students.length)}`,
  columns: ["Admission no", "Name", "Sex", "Date of birth", "Class", "Day or boarding", "LIN", "Guardian", "Phone"],
  rows: students.map((s) => [s.admissionNo, nameOf(s), GENDER[s.gender], day(s.dateOfBirth), className(s.classId), RESIDENCE[s.residence], s.lin, s.guardianName, s.guardianPhone]),
});

export const registerList = (c: SchoolClass, date: string, pupils: Student[], statuses: Map<string, AttendanceStatus>): Table => ({
  title: `Register ${classLabel(c)} ${prettyDate(date)}`,
  about: Object.entries(ATTENDANCE).map(([id, label]) => `${label} ${pupils.filter((s) => statuses.get(s.id) === id).length}`).join(", "),
  columns: ["Admission no", "Name", "Attendance"],
  rows: pupils.map((s) => { const status = statuses.get(s.id); return [s.admissionNo, nameOf(s), status ? ATTENDANCE[status] : null]; }),
});

export const markSheet = (c: SchoolClass, subject: Subject, a: Assessment, term: Term, pupils: Student[], scoreOf: (s: Student) => number | null): Table => ({
  title: `Marks ${classLabel(c)} ${subject.name}`,
  about: `${a.name}, ${termLabel(term)}. ${pupils.filter((s) => scoreOf(s) !== null).length} of ${pupils.length} entered.`,
  columns: ["Admission no", "Name", `Mark out of ${a.maxMark}`],
  rows: pupils.map((s) => [s.admissionNo, nameOf(s), scoreOf(s)]),
});

export function classResults(school: School, r: ClassReport): Table {
  const rank = ranked(r.section), positions = rank && school.showPositions;
  // Only a class with four counted subjects has aggregates.
  const aggregates = r.rows.some((x) => x.result.aggregate !== null);
  return {
    title: `Results ${r.className}`, about: `${termLabel(r.term)}, ${counted(r.rows.length)}`,
    columns: [
      ...(positions ? ["Position"] : []), "Admission no", "Name", ...(r.rows[0]?.result.subjects ?? []).flatMap((x) => [x.subject.name, "Grade"]),
      ...(rank ? ["Total", "Average"] : []), ...(aggregates ? ["Aggregate", "Division"] : []), "Days attended", "Days recorded",
    ],
    rows: r.rows.map(({ student: s, result: x, daysPresent, daysRecorded }) => [
      ...(positions ? [x.position] : []), s.admissionNo, nameOf(s), ...x.subjects.flatMap((y): Cell[] => [y.finalMark, y.grade?.label ?? null]),
      ...(rank ? [x.total, x.average] : []), ...(aggregates ? [x.aggregate, x.division] : []), daysPresent, daysRecorded,
    ]),
  };
}

const sum = (list: { amount: number }[]) => list.reduce((n, x) => n + x.amount, 0);

/** Below zero is credit. */
export function feeBalances(students: Student[], className: ClassName, charges: Charge[], payments: Payment[], about: string, today: string): Table {
  const charged = new Map<string, number>(), paid = new Map<string, number>();
  for (const c of charges) charged.set(c.studentId, (charged.get(c.studentId) ?? 0) + c.amount);
  for (const p of payments) if (p.voidedAt === null) paid.set(p.studentId, (paid.get(p.studentId) ?? 0) + p.amount);
  const rows = students.map((s) => { const c = charged.get(s.id) ?? 0, p = paid.get(s.id) ?? 0; return { s, c, p }; });
  const all = rows.reduce((t, x) => ({ c: t.c + x.c, p: t.p + x.p }), { c: 0, p: 0 });
  return {
    title: "Fees balances", about: `${about}, ${counted(students.length)}, as at ${prettyDate(today)}. Amounts in UGX; a minus is credit.`,
    columns: ["Admission no", "Name", "Class", "Guardian", "Phone", "Charged", "Paid", "Balance"],
    rows: rows.map(({ s, c, p }) => [s.admissionNo, nameOf(s), className(s.classId), s.guardianName, s.guardianPhone, c, p, c - p]),
    totals: ["Total", null, null, null, null, all.c, all.p, all.c - all.p],
  };
}

/** One pupil's charges and payments in date order. Voided payments are left out. */
export function feeStatement(s: Student, className: string, charges: Charge[], payments: Payment[], term: (id: string) => string, today: string): Table {
  const paid = payments.filter((p) => p.voidedAt === null);
  const lines = [
    ...charges.map((c) => ({ on: dayOf(c.createdAt), at: c.createdAt, what: c.description, term: term(c.termId), charged: c.amount as number | null, paid: null as number | null })),
    ...paid.map((p) => ({
      on: p.paidOn, at: p.createdAt, what: [METHODS[p.method].label, `receipt ${p.receiptNo}`, p.reference].filter(Boolean).join(", "), term: term(p.termId),
      charged: null, paid: p.amount,
    })),
  ].sort((a, b) => a.on.localeCompare(b.on) || a.at - b.at);
  let balance = 0;
  return {
    title: `Fees statement ${nameOf(s)}`, about: `${className}, ${s.admissionNo}, as at ${prettyDate(today)}. Amounts in UGX; a minus is credit.`,
    columns: ["Date", "Details", "Term", "Charged", "Paid", "Balance"],
    rows: lines.map((l) => { balance += (l.charged ?? 0) - (l.paid ?? 0); return [day(l.on), l.what, l.term, l.charged, l.paid, balance]; }),
    totals: ["Total", null, null, sum(charges), sum(paid), sum(charges) - sum(paid)],
  };
}

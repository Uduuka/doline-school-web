// The same rules as the apps' domain/ folder (Access.kt, Curriculum.kt, Grading.kt, Text.kt).
// Change both together; tests/domain.test.ts repeats the apps' own test cases.
import type {
  AttendanceStatus, Frequency, Level, PaymentMethod, Residence, Role, Scale, School, SchoolClass, Section, StudentStatus, Term,
} from "./types.ts";

// --- Roles ---

const ALL = [
  "MANAGE_SCHOOL", "MANAGE_STAFF", "MANAGE_STUDENTS", "ALL_REGISTERS", "MANAGE_EXAMS", "ALL_MARKS", "ALL_REPORTS",
  "MANAGE_FEES", "RECORD_PAYMENTS", "VOID_PAYMENTS", "VIEW_FEES", "VIEW_LOG",
] as const;
export type Permission = (typeof ALL)[number];

const academic: Permission[] = ["MANAGE_STUDENTS", "ALL_REGISTERS", "MANAGE_EXAMS", "ALL_MARKS", "ALL_REPORTS"];
export const ROLES: Record<Role, { label: string; can: readonly Permission[] }> = {
  DIRECTOR: { label: "Director", can: ["MANAGE_SCHOOL", "MANAGE_STAFF", "ALL_REPORTS", "VIEW_FEES", "VIEW_LOG"] },
  HEADTEACHER: { label: "Headteacher", can: ALL },
  DEPUTY: { label: "Deputy headteacher", can: academic },
  DOS: { label: "Director of Studies", can: academic },
  BURSAR: { label: "Bursar", can: ["MANAGE_FEES", "RECORD_PAYMENTS", "VOID_PAYMENTS", "VIEW_FEES"] },
  TEACHER: { label: "Teacher", can: [] },
  SECRETARY: { label: "Secretary", can: ["MANAGE_STUDENTS", "RECORD_PAYMENTS", "VIEW_FEES"] },
};
export const can = (role: Role, permission: Permission) => ROLES[role].can.includes(permission);

/** What a teacher is tied to. `assignments` holds "classId|subjectId". */
export type Teaching = { classTeacherOf: Set<string>; assignments: Set<string> };

export const canTakeRegister = (role: Role, t: Teaching, classId: string) =>
  can(role, "ALL_REGISTERS") || t.classTeacherOf.has(classId) || [...t.assignments].some((a) => a.startsWith(classId + "|"));

export const canEnterMarks = (role: Role, t: Teaching, classId: string, section: Section, subjectId: string) =>
  can(role, "ALL_MARKS") || t.assignments.has(`${classId}|${subjectId}`) ||
  // One teacher usually takes every subject in nursery and P1-P3.
  (t.classTeacherOf.has(classId) && section !== "UPPER_PRIMARY");

export const canSeeReports = (role: Role, t: Teaching, classId: string) => can(role, "ALL_REPORTS") || t.classTeacherOf.has(classId);

// --- Curriculum ---

export const SECTIONS: Record<Section, string> = {
  NURSERY: "Nursery", LOWER_PRIMARY: "Lower primary (P1-P3)", UPPER_PRIMARY: "Upper primary (P4-P7)",
};
/** Nursery reports describe progress; they carry no aggregate, division or position. */
/** Nursery has no aggregate or division, and all its subjects count to the total. */
export const aggregated = (section: Section) => section !== "NURSERY";

export const LEVELS: { id: Level; label: string; section: Section }[] = [
  { id: "BABY", label: "Baby", section: "NURSERY" }, { id: "MIDDLE", label: "Middle", section: "NURSERY" },
  { id: "TOP", label: "Top", section: "NURSERY" },
  ...(["P1", "P2", "P3"] as const).map((p) => ({ id: p, label: p, section: "LOWER_PRIMARY" as const })),
  ...(["P4", "P5", "P6", "P7"] as const).map((p) => ({ id: p, label: p, section: "UPPER_PRIMARY" as const })),
];
const level = (id: Level) => LEVELS.find((l) => l.id === id)!;
export const levelOrder = (id: Level) => LEVELS.findIndex((l) => l.id === id);
export const sectionOf = (c: SchoolClass) => level(c.level).section;
export const classLabel = (c: { level: Level; stream: string }) =>
  c.stream.trim() ? `${level(c.level).label} ${c.stream}` : level(c.level).label;
export const termLabel = (t: Term) => `Term ${t.number}, ${t.year}`;
export const scaleOf = (section: Section): Scale => (section === "NURSERY" ? "NURSERY" : "PRIMARY");

const preset = (section: Section, list: [string, string, boolean][]) =>
  list.map(([name, code, counted]) => ({ name, code, section, counted }));
export const DEFAULT_SUBJECTS = [
  ...preset("NURSERY", [
    ["Reading", "READ", false], ["Writing", "WRIT", false], ["Numbers", "NUM", false], ["Language development", "LANG", false],
    ["Health habits", "HLTH", false], ["Social development", "SOC", false],
  ]),
  ...preset("LOWER_PRIMARY", [
    ["English", "ENG", true], ["Numeracy", "NUM", true], ["Literacy I", "LIT1", true], ["Literacy II", "LIT2", true],
    ["Religious Education", "RE", false],
  ]),
  ...preset("UPPER_PRIMARY", [
    ["English", "ENG", true], ["Mathematics", "MTC", true], ["Integrated Science", "SCI", true], ["Social Studies with RE", "SST", true],
  ]),
];

export const ATTENDANCE: Record<AttendanceStatus, string> = { PRESENT: "Present", LATE: "Late", ABSENT: "Absent", EXCUSED: "Excused" };
export const FREQUENCY: Record<Frequency, string> = { TERM: "Every term", EXTRA: "This term only", YEAR: "Once a year", ONCE: "Once only" };
export const RESIDENCE: Record<Residence, string> = { DAY: "Day", BOARDING: "Boarding" };
export const STATUS: Record<StudentStatus, string> = { ACTIVE: "Active", LEFT: "Left", COMPLETED: "Completed" };
export const GENDER = { FEMALE: "Female", MALE: "Male" } as const;
export const METHODS: Record<PaymentMethod, { label: string; needsReference: boolean }> = {
  CASH: { label: "Cash", needsReference: false }, BANK: { label: "Bank deposit", needsReference: true },
  MTN: { label: "MTN MoMo", needsReference: true }, AIRTEL: { label: "Airtel Money", needsReference: true },
  SCHOOLPAY: { label: "SchoolPay", needsReference: true },
};

// --- Grading ---

export type Band = { label: string; minMark: number; points: number; remark: string };
const band = (label: string, minMark: number, points: number, remark: string): Band => ({ label, minMark, points, remark });

export const DEFAULT_BANDS: Record<Scale, Band[]> = {
  PRIMARY: [
    band("D1", 90, 1, "Excellent"), band("D2", 80, 2, "Very good"), band("C3", 70, 3, "Good"), band("C4", 60, 4, "Good"),
    band("C5", 55, 5, "Fair"), band("C6", 50, 6, "Fair"), band("P7", 45, 7, "Needs improvement"),
    band("P8", 40, 8, "Needs improvement"), band("F9", 0, 9, "Needs a lot of support"),
  ],
  NURSERY: [
    band("Excellent", 80, 0, "Does this very well"), band("Very good", 65, 0, "Does this well"),
    band("Good", 50, 0, "Can do this"), band("Developing", 0, 0, "Still learning this"),
  ],
};

/** Why these bands cannot be used, or null when they can. */
export function bandsProblem(bands: Band[]): string | null {
  if (!bands.length) return "Add at least one grade.";
  if (bands.some((b) => !b.label.trim())) return "Every grade needs a name.";
  if (bands.some((b) => !(b.minMark >= 0 && b.minMark <= 100))) return "Lowest marks must be between 0 and 100.";
  if (new Set(bands.map((b) => b.minMark)).size !== bands.length) return "Two grades start at the same mark.";
  if (!bands.some((b) => b.minMark === 0)) return "One grade must start at 0 so every mark gets a grade.";
  return null;
}

export const gradeFor = (bands: Band[], mark: number): Band | null =>
  [...bands].sort((a, b) => b.minMark - a.minMark).find((b) => mark >= b.minMark) ?? null;

/** The highest aggregate, over four subjects, that still earns each division. */
export type Divisions = [one: number, two: number, three: number, four: number];
export const divisionsOf = (s: School): Divisions => [s.divisionOneMax, s.divisionTwoMax, s.divisionThreeMax, s.divisionFourMax];
export const divisionsValid = ([a, b, c, d]: Divisions) => a >= 4 && a < b && b < c && c < d && d <= 36;
export const divisionFor = (limits: Divisions, aggregate: number) =>
  ["I", "II", "III", "IV"][limits.findIndex((max) => aggregate <= max)] ?? "U";

const roundHalfUp = (value: number) => Math.floor(value + 0.5 + 1e-9);
/** The four subjects a PLE aggregate is made of. Any other number gets no aggregate. */
const AGGREGATE_SUBJECTS = 4;

type ReportSubject = { id: string; name: string; counted: boolean };
type ReportAssessment = { id: string; maxMark: number; weight: number };
export type SubjectResult = {
  subject: ReportSubject; scores: Record<string, number>;
  /** Weighted percentage, or null while a mark that counts is missing. */
  finalMark: number | null;
  grade: Band | null;
};
export type StudentResult = {
  studentId: string; subjects: SubjectResult[]; total: number | null; average: number | null; aggregate: number | null;
  division: string | null; position: number | null; classSize: number;
};

export const countedIn = (r: StudentResult) => r.subjects.filter((s) => s.subject.counted);

/** What one exam set adds up to in the subjects that count, or null while a mark is missing. */
export function totalIn(r: StudentResult, assessmentId: string): number | null {
  const scores = countedIn(r).map((s) => s.scores[assessmentId]);
  return !scores.length || scores.some((s) => s === undefined) ? null : scores.reduce((a, b) => a + b, 0);
}
/** Not every subject may count, and then the column does not add up to its total. */
export const totalLabel = (r: StudentResult) => (countedIn(r).length === r.subjects.length ? "Total" : "Total (counted subjects)");
export const outOf = (total: number | null, most: number) => (total === null ? "-" : `${total}/${most}`);
/** Beginning of term is BOT. */
export const initials = (name: string) => name.split(" ").filter(Boolean).map((w) => w[0].toUpperCase()).join("");

export function finalMark(assessments: ReportAssessment[], scores: Record<string, number>): number | null {
  const weighted = assessments.filter((a) => a.weight > 0);
  if (!weighted.length || weighted.some((a) => scores[a.id] === undefined)) return null;
  const sum = weighted.reduce((n, a) => n + ((scores[a.id] * 100) / a.maxMark) * a.weight, 0);
  return roundHalfUp(sum / weighted.reduce((n, a) => n + a.weight, 0));
}

/** `marks` is keyed "assessmentId|studentId|subjectId". */
export function calculate(
  section: Section, studentIds: string[], subjects: ReportSubject[], assessments: ReportAssessment[],
  marks: Map<string, number>, bands: Band[], divisions: Divisions,
): StudentResult[] {
  const results = studentIds.map((studentId): StudentResult => {
    const rows = subjects.map((subject): SubjectResult => {
      const scores: Record<string, number> = {};
      for (const a of assessments) {
        const score = marks.get(`${a.id}|${studentId}|${subject.id}`);
        if (score !== undefined) scores[a.id] = score;
      }
      const final = finalMark(assessments, scores);
      return { subject: aggregated(section) ? subject : { ...subject, counted: true }, scores, finalMark: final, grade: final === null ? null : gradeFor(bands, final) };
    });
    const counted = rows.filter((r) => r.subject.counted);
    const complete = counted.length > 0 && counted.every((r) => r.finalMark !== null);
    const total = complete ? counted.reduce((n, r) => n + r.finalMark!, 0) : null;
    const aggregate = complete && aggregated(section) && counted.length === AGGREGATE_SUBJECTS ? counted.reduce((n, r) => n + (r.grade?.points ?? 0), 0) : null;
    return {
      studentId, subjects: rows, total, average: total === null ? null : roundHalfUp(total / counted.length), aggregate,
      division: aggregate === null ? null : divisionFor(divisions, aggregate), position: null, classSize: studentIds.length,
    };
  });
  const totals = results.flatMap((r) => (r.total === null ? [] : [r.total]));
  return results.map((r) => ({ ...r, position: r.total === null ? null : 1 + totals.filter((t) => t > r.total!).length }));
}

// --- Text ---

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Uganda is UTC+3 all year, whatever the visitor's own time zone. */
const kampala = (ms: number) => new Date(ms + 3 * 3_600_000).toISOString();
export const dayOf = (ms: number) => kampala(ms).slice(0, 10);

/** Dates are stored as ISO text (2027-02-01), which also sorts correctly. */
export function prettyDate(iso: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso);
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : iso;
}
export const prettyTime = (ms: number) => `${prettyDate(dayOf(ms))} ${kampala(ms).slice(11, 16)}`;

export const grouped = (amount: number) => String(amount).replace(/\B(?=(\d{3})+$)/g, ",");
export const ugx = (amount: number) => "UGX " + grouped(amount);

/** Digits typed by a person ("150,000") as whole shillings; null if it is not a positive amount. */
export function parseAmount(text: string): number | null {
  const digits = text.replace(/[, ]/g, "");
  return /^\d{1,12}$/.test(digits) && +digits > 0 ? +digits : null;
}

/** Ugandan numbers in one form, +2567XXXXXXXX; null when the number is not a valid one. */
export function normalizePhone(text: string): string | null {
  const digits = text.replace(/\D/g, "");
  const local =
    digits.length === 12 && digits.startsWith("256") ? digits.slice(3)
    : digits.length === 10 && digits.startsWith("0") ? digits.slice(1)
    : digits.length === 9 ? digits : "";
  return /^[2-7]/.test(local) ? "+256" + local : null;
}

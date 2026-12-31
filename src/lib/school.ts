import {
  bandsProblem, calculate, can, canEnterMarks, canSeeReports, canTakeRegister, classLabel, dayOf, DEFAULT_BANDS, DEFAULT_SUBJECTS,
  divisionsOf, FREQUENCY, divisionsValid, LEVELS, levelOrder, METHODS, normalizePhone, prettyDate, aggregated, ROLES, scaleOf, sectionOf, termLabel, ugx,
  type Band, type Permission, type StudentResult, type Teaching,
} from "./domain.ts";
import { hasOwn, inForce, often, startingIn, startTerm, toCopy, unbilled } from "./fees.ts";
import { hashPin, pinMatches } from "./pin.ts";
import {
  KINDS, type Assessment, type Attendance, type AttendanceStatus, type Charge, type FeeItem, type Frequency, type GradeBand, type Kind, type Level,
  type LogEntry, type Mark, type Payment, type PaymentMethod, type ReportComment, type Residence, type Role, type Scale, type School,
  type SchoolClass, type Section, type Staff, type Student, type Subject, type Tables, type TeachingAssignment, type Term,
} from "./types.ts";

/** Something the person can put right; the message is shown as it is. */
export class UserError extends Error {}
/** The server refused. `code` is the database's own, such as DS001. */
export class CloudError extends Error {
  code: string | null;
  constructor(code: string | null, message: string) { super(message); this.code = code; }
}
/** No answer. The call may still have gone through. */
export class OfflineError extends Error {
  constructor() { super("No connection. Check your internet and try again."); }
}

export type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export type Status = "loading" | "ready" | "offline" | "removed";
type Change = { [K in Kind]: { kind: K; data: Tables[K] } }[Kind];
type Answer = { kind: Kind; id: string; status: "ok" | "stale" | "rejected"; reason?: string; row?: Tables[Kind] };
type Page = {
  reset?: boolean; rows: { kind: Kind; id: string; data: Tables[Kind] }[]; gone: string[]; cursor: number; more: boolean;
  access: string; staff: string; now: number;
};

export type ReportRow = { student: Student; result: StudentResult; comment: ReportComment; daysPresent: number; daysRecorded: number };
export type ClassReport = { term: Term; className: string; section: Section; assessments: Assessment[]; rows: ReportRow[] };

export const newId = () => crypto.randomUUID();
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const check = (ok: boolean, message: string) => { if (!ok) throw new UserError(message); };
/** Whether two versions of a row say the same, whoever saved them and when. */
const same = (a: object, b: object) => {
  const text = (o: object) => JSON.stringify(Object.entries({ ...o, updatedAt: 0 }).sort(([x], [y]) => (x < y ? -1 : 1)));
  return text(a) === text(b);
};
const CLASH = "Someone else changed this while you had it open. Go back and open it again to see their version.";
const byName = (a: Student, b: Student) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);

/** Where this browser keeps its device id, which gives it its own receipt numbers. */
type Memory = { getItem(key: string): string | null; setItem(key: string, value: string): void };

/**
 * One school, held in memory while the page is open and never written to the browser's storage, so
 * a shared computer keeps nothing about pupils after the tab closes. The server decides what this
 * account may see and change; the checks here only give a clearer message sooner.
 */
export class SchoolStore {
  readonly id: string;
  status: Status = "loading";
  /** Goes up with every change, so screens know to redraw. */
  version = 0;
  private call: Call;
  private memory: Memory;
  private data = new Map<Kind, Map<string, Tables[Kind]>>();
  private cursor = 0;
  private access: string | null = null;
  private staffId = "";
  private offset = 0;
  private deviceCode: string | null = null;
  private listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private retryMs: number;

  constructor(id: string, call: Call, memory: Memory, retryMs = 1500) {
    this.id = id; this.call = call; this.memory = memory; this.retryMs = retryMs;
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private changed() { this.version++; this.listeners.forEach((l) => l()); }

  /** One at a time: a refresh that overlapped a save could put the older row back. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => {});
    return next;
  }

  /** The server's clock, so a computer with the wrong date does not lose or wrongly win a change. */
  now = () => Date.now() + this.offset;
  today = () => dayOf(this.now());
  private learnClock(now: number) { this.offset = now - Date.now(); }

  // --- Talking to the server ---

  private async ask<T>(name: string, args: Record<string, unknown>): Promise<T> {
    try {
      const answer = (await this.call(name, { p_school: this.id, ...args })) as T;
      if (this.status === "offline") { this.status = "ready"; this.changed(); }
      return answer;
    } catch (e) {
      if (e instanceof OfflineError && this.status === "ready") { this.status = "offline"; this.changed(); }
      if (e instanceof CloudError && (e.code === "DS001" || e.code === "DS002")) {
        this.data.clear(); this.status = "removed"; this.changed();
      }
      throw e;
    }
  }

  /** Brings in what changed elsewhere. */
  refresh = () => this.inTurn(() => this.pull());

  private async pull() {
    let fresh: typeof this.data | null = this.cursor === 0 ? new Map() : null;
    let cursor = this.cursor, access = this.access, touched = false;
    for (;;) {
      const page: Page = await this.ask("pull_rows", { p_after: cursor, p_access: access, p_limit: 500 });
      if (page.reset) { fresh = new Map(); cursor = 0; access = null; continue; }
      const into = fresh ?? this.data;
      for (const r of page.rows) this.put(into, r.kind, r.id, r.data);
      if (!fresh) for (const id of page.gone) into.get("Student")?.delete(id);
      touched ||= page.rows.length > 0 || page.gone.length > 0;
      ({ cursor, access } = page);
      this.staffId = page.staff;
      this.learnClock(page.now);
      if (!page.more) break;
    }
    if (fresh) this.data = fresh;
    this.cursor = cursor; this.access = access;
    if (this.status === "loading") { this.status = "ready"; touched = true; }
    if (touched || fresh) this.changed();
  }

  private put(into: typeof this.data, kind: Kind, id: string, row: Tables[Kind]) {
    if (!into.has(kind)) into.set(kind, new Map());
    into.get(kind)!.set(id, row);
  }

  /**
   * Sends rows, then the log line for them. Sending the same rows again is harmless, so a lost
   * answer is retried here rather than leaving the person to guess whether it was saved.
   */
  private async send(changes: Change[], log?: string) {
    const rank = (c: Change) => KINDS.indexOf(c.kind);
    const ordered = [...changes].sort((a, b) => rank(a) - rank(b));
    let problem: string | null = null;
    for (let i = 0; i < ordered.length; i += 200) {
      for (const a of await this.push(ordered.slice(i, i + 200))) {
        if (a.status === "stale") problem ??= "Someone else changed this a moment ago. Their version is shown now; check it and save again.";
        if (a.status === "rejected") problem ??= a.reason ?? "The server did not accept this change.";
      }
    }
    if (!problem && log) {
      const entry: LogEntry = { id: newId(), at: this.now(), staffName: this.me.name, action: log };
      // The change itself is saved; a missing log line must not make it look as if it was not.
      await this.push([{ kind: "LogEntry", data: entry }]).catch(() => {});
    }
    this.changed();
    if (problem) throw new UserError(problem);
  }

  private async push(changes: Change[]): Promise<Answer[]> {
    const p_rows = changes.map((c) => ({ kind: c.kind, id: c.data.id, data: c.data }));
    for (let attempt = 1; ; attempt++) {
      try {
        const { answers, now } = await this.ask<{ answers: Answer[]; now: number }>("push_rows", { p_rows });
        this.learnClock(now);
        answers.forEach((a, i) => {
          const row = a.row ?? (a.status === "ok" ? changes[i].data : null);
          // Log lines come back with the next refresh, to those who may read them.
          if (row && a.kind !== "LogEntry") this.put(this.data, a.kind, a.id, row);
        });
        return answers;
      } catch (e) {
        if (!(e instanceof OfflineError) || attempt === 4) throw e;
        await wait(this.retryMs * attempt);
      }
    }
  }

  /** A time for a change to `old` that beats the version this person was looking at, and no later one. */
  private stamp = (old?: { updatedAt: number }) => Math.max(this.now(), (old?.updatedAt ?? 0) + 1);

  // --- Reading ---

  all<K extends Kind>(kind: K): Tables[K][] {
    const rows = [...((this.data.get(kind) as Map<string, Tables[K]> | undefined)?.values() ?? [])];
    return rows.filter((r) => !("deleted" in r && r.deleted));
  }
  get<K extends Kind>(kind: K, id: string): Tables[K] | undefined {
    return (this.data.get(kind) as Map<string, Tables[K]> | undefined)?.get(id);
  }

  /** False while a school has been started but its details have not all been sent. */
  get complete() { return !!this.get("School", "school") && !!this.term; }
  get school() { return this.get("School", "school")!; }
  get me() { return this.get("Staff", this.staffId)!; }
  get term() { return this.all("Term").find((t) => t.current)!; }
  get terms() { return this.all("Term").sort((a, b) => b.startDate.localeCompare(a.startDate)); }
  get classes() { return this.all("SchoolClass").sort((a, b) => levelOrder(a.level) - levelOrder(b.level) || a.stream.localeCompare(b.stream)); }
  get staff() { return this.all("Staff").sort((a, b) => a.name.localeCompare(b.name)); }
  get students() { return this.all("Student").sort(byName); }
  get log() { return this.all("LogEntry").sort((a, b) => b.at - a.at).slice(0, 300); }
  subjectsIn = (section: Section) => this.all("Subject").filter((s) => s.section === section).sort((a, b) => a.sortOrder - b.sortOrder);
  assessmentsIn = (termId: string) => this.everyAssessmentIn(termId).filter((a) => !a.deleted);
  /** With the sets the school does not take. */
  everyAssessmentIn = (termId: string): Assessment[] =>
    [...((this.data.get("Assessment") as Map<string, Assessment> | undefined)?.values() ?? [])]
      .filter((a) => a.termId === termId).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  bandsOf = (scale: Scale) => this.all("GradeBand").filter((b) => b.scale === scale).sort((a, b) => b.minMark - a.minMark);
  className = (id: string) => { const c = this.get("SchoolClass", id); return c ? classLabel(c) : ""; };
  can = (permission: Permission) => can(this.me.role, permission);

  teachingOf = (staffId: string): Teaching => ({
    classTeacherOf: new Set(this.all("SchoolClass").filter((c) => c.classTeacherId === staffId).map((c) => c.id)),
    assignments: new Set(this.all("TeachingAssignment").filter((a) => a.staffId === staffId).map((a) => `${a.classId}|${a.subjectId}`)),
  });

  /** What each pupil owes; below zero is credit. */
  balances(): Map<string, number> {
    const due = new Map<string, number>();
    for (const c of this.charges) due.set(c.studentId, (due.get(c.studentId) ?? 0) + c.amount);
    for (const p of this.all("Payment")) if (p.voidedAt === null) due.set(p.studentId, (due.get(p.studentId) ?? 0) - p.amount);
    return due;
  }

  classReport(term: Term, schoolClass: SchoolClass): ClassReport {
    const section = sectionOf(schoolClass);
    const assessments = this.assessmentsIn(term.id);
    const inTerm = new Set(assessments.map((a) => a.id));
    const marks = this.all("Mark").filter((m) => m.classId === schoolClass.id && inTerm.has(m.assessmentId));
    // Whoever has marks in this class this term, plus (for the current term) everyone in it now.
    const ids = new Set(marks.map((m) => m.studentId));
    if (term.current) for (const s of this.students) if (s.classId === schoolClass.id && s.status === "ACTIVE") ids.add(s.id);
    const students = this.students.filter((s) => ids.has(s.id));
    const results = calculate(
      section, students.map((s) => s.id), this.subjectsIn(section), assessments, new Map(marks.map((m) => [m.id, m.score])),
      this.bandsOf(scaleOf(section)), divisionsOf(this.school),
    );
    const days = new Map<string, Attendance[]>();
    for (const a of this.all("Attendance")) {
      if (a.date >= term.startDate && a.date <= term.endDate) days.set(a.studentId, [...(days.get(a.studentId) ?? []), a]);
    }
    const rows = students.map((student, i): ReportRow => {
      const id = `${term.id}|${student.id}`, mine = days.get(student.id) ?? [];
      return {
        student, result: results[i], comment: this.get("ReportComment", id) ?? { id, classTeacher: "", headteacher: "", updatedAt: 0 },
        daysPresent: mine.filter((d) => d.status === "PRESENT" || d.status === "LATE").length, daysRecorded: mine.length,
      };
    });
    return { term, className: classLabel(schoolClass), section, assessments, rows: rows.sort((a, b) => (a.result.position ?? 1e9) - (b.result.position ?? 1e9)) };
  }

  // --- Changing. Each returns once the server has the change. ---

  private require(permission: Permission) { check(this.can(permission), "Your role does not allow this."); }

  private classOrFail(id: string) {
    const c = this.get("SchoolClass", id);
    if (!c || c.deleted) throw new UserError("That class no longer exists.");
    return c;
  }

  /** `base` is the version the form was opened with. */
  saveSchool = (draft: School, base: School) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    check(!!draft.name.trim(), "Enter the school's name.");
    check(divisionsValid(divisionsOf(draft)), "Division limits must rise from I to IV, between 4 and 36.");
    check(same(base, this.school), CLASH);
    await this.send([{ kind: "School", data: { ...draft, name: draft.name.trim(), updatedAt: this.stamp(this.school) } }], "Changed school details");
  });

  saveBands = (scale: Scale, bands: Band[]) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    const problem = bandsProblem(bands);
    if (problem) throw new UserError(problem);
    const old = this.bandsOf(scale).map((b): Change => ({ kind: "GradeBand", data: { ...b, deleted: true, updatedAt: this.stamp(b) } }));
    // New ones first: if the connection drops between them, there are never too few grades.
    await this.send([...bandRows(scale, bands, this.now()), ...old], `Changed the ${scale.toLowerCase()} grading scale`);
  });

  addTerm = (year: number, number: number, startDate: string, endDate: string) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    checkTerm(year, number, startDate, endDate);
    check(!this.terms.some((t) => t.year === year && t.number === number), `Term ${number}, ${year} already exists.`);
    const old = this.terms.filter((t) => t.current).map((t): Change => ({ kind: "Term", data: { ...t, current: false, updatedAt: this.stamp(t) } }));
    const last = this.terms.filter((t) => t.year * 10 + t.number < year * 10 + number).sort((a, b) => b.year * 10 + b.number - a.year * 10 - a.number)[0];
    const sets = last ? this.everyAssessmentIn(last.id) : [];
    await this.send([...old, ...termRows(year, number, startDate, endDate, this.now(), undefined, sets)], `Added Term ${number}, ${year}`);
  });

  makeCurrent = (termId: string) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    const changes = this.terms.map((t): Change => ({ kind: "Term", data: { ...t, current: t.id === termId, updatedAt: this.stamp(t) } }));
    await this.send(changes, `Made ${termLabel(this.get("Term", termId)!)} the current term`);
  });

  saveClass = (id: string, level: Level, stream: string, classTeacherId: string | null) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    const clean = stream.trim();
    check(!this.classes.some((c) => c.id !== id && c.level === level && c.stream.toLowerCase() === clean.toLowerCase()), "That class already exists.");
    const row: SchoolClass = { id, level, stream: clean, classTeacherId, updatedAt: this.stamp(this.get("SchoolClass", id)), deleted: false };
    await this.send([{ kind: "SchoolClass", data: row }], `Saved class ${classLabel(row)}`);
  });

  deleteClass = (c: SchoolClass) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    check(!this.students.some((s) => s.classId === c.id && s.status === "ACTIVE"), "Move this class's pupils first.");
    await this.send([{ kind: "SchoolClass", data: { ...c, deleted: true, updatedAt: this.stamp(c) } }], `Removed class ${classLabel(c)}`);
  });

  saveSubject = (id: string, name: string, code: string, section: Section, counted: boolean) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    check(!!name.trim() && !!code.trim(), "Enter the subject's name and short code.");
    const old = this.get("Subject", id);
    const last = Math.max(-1, ...this.subjectsIn(section).map((s) => s.sortOrder));
    const row: Subject = {
      id, name: name.trim(), code: code.trim().toUpperCase(), section, counted: counted && aggregated(section),
      sortOrder: old?.sortOrder ?? last + 1, updatedAt: this.stamp(old), deleted: false,
    };
    await this.send([{ kind: "Subject", data: row }], `Saved subject ${row.name}`);
  });

  deleteSubject = (s: Subject) => this.inTurn(async () => {
    this.require("MANAGE_SCHOOL");
    await this.send([{ kind: "Subject", data: { ...s, deleted: true, updatedAt: this.stamp(s) } }], `Removed subject ${s.name}`);
  });

  /** `pin` is needed for a new person; for an existing one, a blank PIN keeps the old one. */
  saveStaff = (id: string, name: string, phone: string, role: Role, active: boolean, pin: string, assignments: Set<string>) => this.inTurn(async () => {
    this.require("MANAGE_STAFF");
    check(!!name.trim(), "Enter the person's name.");
    const old = this.get("Staff", id);
    if (!old || pin) checkPin(pin);
    check(
      (active && can(role, "MANAGE_STAFF")) || this.staff.some((s) => s.id !== id && s.active && can(s.role, "MANAGE_STAFF")),
      "Someone active must still be able to manage staff.",
    );
    const row: Staff = {
      id, name: name.trim(), phone: phone.trim(), role, active, pinHash: pin ? await hashPin(pin) : old!.pinHash,
      updatedAt: this.stamp(old), deleted: false,
    };
    const had = this.all("TeachingAssignment").filter((a) => a.staffId === id);
    const wanted = role === "TEACHER" ? assignments : new Set<string>();
    const gone = had.filter((a) => !wanted.has(`${a.classId}|${a.subjectId}`)).map((a) => ({ ...a, deleted: true, updatedAt: this.stamp(a) }));
    const added = [...wanted].filter((key) => !had.some((a) => `${a.classId}|${a.subjectId}` === key)).map((key): TeachingAssignment => {
      const [classId, subjectId] = key.split("|"), rowId = `${id}|${key}`;
      return { id: rowId, staffId: id, classId, subjectId, updatedAt: this.stamp(this.get("TeachingAssignment", rowId)), deleted: false };
    });
    await this.send(
      [{ kind: "Staff", data: row }, ...[...gone, ...added].map((data): Change => ({ kind: "TeachingAssignment", data }))],
      `Saved staff member ${row.name} (${ROLES[role].label})`,
    );
  });

  changeMyPin = (current: string, pin: string) => this.inTurn(async () => {
    check(await pinMatches(current, this.me.pinHash), "The current PIN is wrong.");
    checkPin(pin);
    await this.send([{ kind: "Staff", data: { ...this.me, pinHash: await hashPin(pin), updatedAt: this.stamp(this.me) } }]);
  });

  inviteCode = (staffId: string) => this.ask<string>("create_invite", { p_staff: staffId });
  endAccess = (staffId: string) => this.ask<number>("end_access", { p_staff: staffId });

  suggestAdmissionNo() {
    const prefix = this.today().slice(0, 5).replace("-", "/");
    const used = this.all("Student").filter((s) => s.admissionNo.startsWith(prefix)).map((s) => +s.admissionNo.slice(5)).filter(Number.isInteger);
    return prefix + String(Math.max(0, ...used) + 1).padStart(4, "0");
  }

  /** The saved pupil, whose admission number the server may have moved on if another device had just used it. */
  saveStudent = (draft: Student, consent: boolean, base?: Student) => this.inTurn(async () => {
    this.require("MANAGE_STUDENTS");
    const old = this.get("Student", draft.id);
    check(!base || !old || same(base, old), CLASH);
    check(!!draft.firstName.trim() && !!draft.lastName.trim(), "Enter both names.");
    check(!!draft.classId, "Choose a class.");
    check(!!draft.admissionNo.trim(), "Enter an admission number.");
    check(!!draft.guardianName.trim(), "Enter a parent or guardian.");
    const guardianPhone = normalizePhone(draft.guardianPhone);
    if (!guardianPhone) throw new UserError("Enter a valid Ugandan phone number.");
    check(!!old || consent, "The parent or guardian must agree before you register the child.");
    check(!draft.dateOfBirth || draft.dateOfBirth < this.today(), "Check the date of birth.");
    check(!!draft.admittedOn && draft.admittedOn <= this.today(), "Check the date admitted.");
    const schoolClass = this.classOrFail(draft.classId);
    const row: Student = {
      ...draft, admissionNo: draft.admissionNo.trim(), firstName: draft.firstName.trim(), lastName: draft.lastName.trim(),
      guardianName: draft.guardianName.trim(), guardianPhone, dateOfBirth: draft.dateOfBirth || null,
      consentAt: old ? old.consentAt : this.now(), updatedAt: this.stamp(old),
    };
    check(!this.all("Student").some((s) => s.id !== row.id && s.admissionNo === row.admissionNo), `Admission number ${row.admissionNo} is already used.`);
    await this.send(
      [{ kind: "Student", data: row }],
      `${old ? "Updated" : "Registered"} ${row.lastName} ${row.firstName} (${row.admissionNo}), ${classLabel(schoolClass)}`,
    );
    return this.get("Student", row.id)!;
  });

  saveRegister = (classId: string, date: string, statuses: Record<string, AttendanceStatus>) => this.inTurn(async () => {
    check(canTakeRegister(this.me.role, this.teachingOf(this.me.id), classId), "You do not take this class's register.");
    check(!!date && date <= this.today(), "You cannot take a register for a future day.");
    const schoolClass = this.classOrFail(classId);
    const rows = Object.entries(statuses).map(([studentId, status]): Change => {
      const id = `${studentId}|${date}`;
      return { kind: "Attendance", data: { id, studentId, classId, date, status, takenBy: this.me.id, updatedAt: this.stamp(this.get("Attendance", id)), deleted: false } };
    });
    await this.send(rows, `Took the register for ${classLabel(schoolClass)}, ${prettyDate(date)}`);
  });

  saveAssessment = (id: string, termId: string, name: string, maxMark: number, weight: number, locked: boolean) => this.inTurn(async () => {
    this.require("MANAGE_EXAMS");
    check(!!name.trim(), "Enter a name.");
    check(Number.isInteger(maxMark) && maxMark >= 1 && maxMark <= 1000, "The maximum mark must be between 1 and 1000.");
    check(Number.isInteger(weight) && weight >= 0 && weight <= 100, "The weight must be between 0 and 100.");
    const old = this.get("Assessment", id);
    check(!this.all("Mark").some((m) => m.assessmentId === id && m.score > maxMark), `Some marks are already above ${maxMark}.`);
    const row: Assessment = {
      id, termId, name: name.trim(), maxMark, weight, sortOrder: old?.sortOrder ?? this.everyAssessmentIn(termId).length, locked,
      updatedAt: this.stamp(old), deleted: false,
    };
    await this.send([{ kind: "Assessment", data: row }], `Saved ${row.name}: out of ${maxMark}, weight ${weight}%${locked ? ", locked" : ""}`);
  });

  /** The exam sets a school takes in a term: each one's id with its weight, or null when it is not taken. */
  chooseSets = (termId: string, weights: Record<string, number | null>) => this.inTurn(async () => {
    this.require("MANAGE_EXAMS");
    const taken = Object.values(weights).filter((w) => w !== null);
    check(taken.length > 0, "Choose at least one exam set.");
    check(taken.every((w) => Number.isInteger(w) && w >= 0 && w <= 100), "The weight must be between 0 and 100.");
    check(taken.some((w) => w > 0), "At least one set must count towards the term mark.");
    const all = this.everyAssessmentIn(termId).filter((a) => a.id in weights).map((old) => {
      const weight = weights[old.id], row: Assessment = { ...old, weight: weight ?? old.weight, deleted: weight === null };
      return { old, row };
    });
    const changes = all.filter(({ old, row }) => !same(old, row)).map(({ old, row }): Change => ({ kind: "Assessment", data: { ...row, updatedAt: this.stamp(old) } }));
    const names = all.filter(({ row }) => !row.deleted).map(({ row }) => `${row.name} (${row.weight}%)`).join(", ");
    if (changes.length) await this.send(changes, `Chose the exam sets for ${termLabel(this.get("Term", termId)!)}: ${names}`);
  });

  /** A null score clears the mark. */
  saveMarks = (assessmentId: string, classId: string, subjectId: string, scores: Record<string, number | null>) => this.inTurn(async () => {
    const schoolClass = this.classOrFail(classId), section = sectionOf(schoolClass);
    check(canEnterMarks(this.me.role, this.teachingOf(this.me.id), classId, section, subjectId), "You are not assigned this subject in this class.");
    const subject = this.subjectsIn(section).find((s) => s.id === subjectId), assessment = this.get("Assessment", assessmentId);
    if (!subject) throw new UserError("This class does not take that subject.");
    if (!assessment || assessment.deleted) throw new UserError("That assessment no longer exists.");
    check(!assessment.locked, `${assessment.name} is locked.`);
    check(Object.values(scores).every((s) => s === null || (s >= 0 && s <= assessment.maxMark)), `Marks must be from 0 to ${assessment.maxMark}.`);
    const rows = Object.entries(scores).map(([studentId, score]): Change => {
      const id = `${assessmentId}|${studentId}|${subjectId}`;
      const data: Mark = {
        id, assessmentId, studentId, subjectId, classId, score: score ?? 0, enteredBy: this.me.id,
        updatedAt: this.stamp(this.get("Mark", id)), deleted: score === null,
      };
      return { kind: "Mark", data };
    });
    await this.send(rows, `Entered ${assessment.name} marks: ${classLabel(schoolClass)} ${subject.name}`);
  });

  saveComment = (classId: string, draft: ReportComment, base: ReportComment) => this.inTurn(async () => {
    check(canSeeReports(this.me.role, this.teachingOf(this.me.id), classId), "You cannot change this class's reports.");
    const old = this.get("ReportComment", draft.id);
    const data: ReportComment = { ...draft, classTeacher: draft.classTeacher.trim(), headteacher: draft.headteacher.trim(), updatedAt: this.stamp(old) };
    // The teacher and the head may write at the same time, so each only replaces what they changed.
    if (old && draft.classTeacher === base.classTeacher) data.classTeacher = old.classTeacher;
    if (!this.can("ALL_REPORTS") || (old && draft.headteacher === base.headteacher)) data.headteacher = old?.headteacher ?? "";
    await this.send([{ kind: "ReportComment", data }]);
  });

  /** Sends changes to fees with the charges they lead to, so pupils' balances change at the same moment. */
  private async sendFees(term: Term, fees: FeeItem[], log: string, adding = false) {
    const ids = new Set(fees.map((f) => f.id));
    await this.send(fees.map((data): Change => ({ kind: "FeeItem", data })), log);
    await this.settle(term, ids, adding);
  }

  private async settle(term: Term, only?: Set<string>, adding = false) {
    // The answers bring back what others charged meanwhile, so a second look leaves nothing over.
    for (let look = 0; look < 3; look++) {
      const due = unbilled(term, this.terms, this.everyFee, this.students, this.all("Charge"), this.today(), this.me.id, this.now(), only, adding);
      if (!due.length) return;
      for (let i = 0; i < due.length; i += 200) await this.push(due.slice(i, i + 200).map((data): Change => ({ kind: "Charge", data })));
      this.changed();
    }
  }

  /** Removed fees too: what was charged for them still has to be taken off. */
  private get everyFee() { return [...((this.data.get("FeeItem") as Map<string, FeeItem> | undefined)?.values() ?? [])]; }

  private notYetCharged() {
    if (this.unbilledAt !== this.version) {
      this.unbilledNow = this.term ? unbilled(this.term, this.terms, this.everyFee, this.students, this.all("Charge"), this.today(), "", this.now()) : [];
      this.unbilledAt = this.version;
    }
    return this.unbilledNow;
  }
  private unbilledAt = -1;
  private unbilledNow: Charge[] = [];

  /**
   * What pupils are charged, with what the current term has still to charge, so a balance is right at
   * once, even for someone whose role cannot make charges. settleFees then makes them.
   */
  get charges(): Charge[] { return [...this.all("Charge"), ...this.notYetCharged()]; }
  /** Changes whenever there is something new to charge; empty when there is not. */
  get feesToSettle() { return this.notYetCharged().map((c) => `${c.id}=${c.amount}`).join(); }

  /** Makes the charges that pupils who joined or changed class are due. */
  settleFees = () => this.inTurn(async () => {
    this.require("MANAGE_FEES");
    await this.pull();
    const term = this.term, pupils = new Set(this.notYetCharged().map((c) => c.studentId)).size;
    if (!pupils) return 0;
    await this.settle(term);
    await this.send([], `Fees for ${termLabel(term)} brought up to date for ${pupils} ${pupils === 1 ? "pupil" : "pupils"}`);
    return pupils;
  });

  /** Sets a fee for the given classes, or for every class when there are none, and charges the pupils it is for. `id` is kept while the form is open. */
  addFee = (id: string, termId: string, name: string, amount: number, classIds: string[], residence: Residence | null, frequency: Frequency = "TERM", newOnly = false) => this.inTurn(async () => {
    this.require("MANAGE_FEES");
    check(!!name.trim(), "Enter what the fee is for.");
    await this.pull();
    const fees = (classIds.length ? classIds : [null]).map((classId): FeeItem => {
      const own = classIds.length > 1 ? `${id}-${classId}` : id;
      return startingIn({ id: own, termId, name: name.trim(), amount, classId, residence, frequency, newOnly, updatedAt: this.stamp(this.get("FeeItem", own)), deleted: false }, termId);
    });
    await this.sendFees(this.get("Term", termId)!, fees, `Added fee ${name.trim()}, ${ugx(amount)}, ${FREQUENCY[frequency].toLowerCase()}${fees.length > 1 ? `, for ${fees.length} classes` : ""}`, true);
  });

  /** The term whose charges follow a change to this fee: the current one, unless the fee ended before it. */
  private termToSettle = (f: FeeItem) => (inForce(f, this.term, this.terms) ? this.term : this.get("Term", startTerm(f))!);

  changeFee = (old: FeeItem, name: string, amount: number, frequency = often(old), newOnly = !!old.newOnly) => this.inTurn(async () => {
    this.require("MANAGE_FEES");
    check(!!name.trim(), "Enter what the fee is for.");
    await this.pull();
    const now = this.get("FeeItem", old.id), term = this.termToSettle(old);
    check((frequency === often(old) && newOnly === !!old.newOnly) || term.id === startTerm(old), "How often a fee is paid can only be changed in the term it was set.");
    const next = startingIn<FeeItem>({ ...old, name: name.trim(), amount, frequency, newOnly, updatedAt: this.stamp(now) }, startTerm(old));
    // Saving again after a lost answer finds the change already made.
    check(!!now && (same(now, old) || same(now, next)), CLASH);
    // A fee paid once is known by its name, so its other classes are renamed with it.
    const others = often(old) !== "ONCE" || next.name === old.name ? [] : this.all("FeeItem").filter((f) => f.id !== old.id && often(f) === "ONCE" && f.name === old.name);
    await this.sendFees(term, [next, ...others.map((f) => ({ ...f, name: next.name, updatedAt: this.stamp(f) }))],
      `Changed fee ${old.name}, ${ugx(old.amount)}, ${FREQUENCY[often(old)].toLowerCase()}, to ${next.name}, ${ugx(amount)}, ${FREQUENCY[frequency].toLowerCase()}`);
  });

  removeFee = (fee: FeeItem) => this.inTurn(async () => {
    this.require("MANAGE_FEES");
    await this.pull();
    await this.sendFees(this.termToSettle(fee), [{ ...fee, deleted: true, updatedAt: this.stamp(this.get("FeeItem", fee.id)) }], `Removed fee ${fee.name}, ${ugx(fee.amount)}`);
  });

  /** Starts a term's fees from an earlier term's. Fees for a class that no longer exists are left behind. */
  copyFees = (from: Term, to: Term) => this.inTurn(async () => {
    this.require("MANAGE_FEES");
    await this.pull();
    const fees = this.all("FeeItem"), classes = new Set(this.classes.map((c) => c.id));
    check(!hasOwn(fees, to), `${termLabel(to)} already has fees.`);
    const copies = toCopy(fees, from, to, this.terms).filter((f) => f.classId === null || classes.has(f.classId))
      .map((f) => startingIn({ ...f, id: newId(), updatedAt: this.now() }, to.id));
    check(copies.length > 0, `${termLabel(from)} has no fees to copy.`);
    await this.sendFees(to, copies, `Copied the fees of ${termLabel(from)} to ${termLabel(to)}`, true);
  });

  giveDiscount = (id: string, student: Student, termId: string, amount: number, reason: string) => this.inTurn(async () => {
    this.require("MANAGE_FEES");
    check(!!reason.trim(), "Enter the reason.");
    const now = this.now();
    const data: Charge = {
      id, studentId: student.id, termId, feeItemId: null, description: `Discount: ${reason.trim()}`, amount: -amount,
      createdBy: this.me.id, createdAt: now, updatedAt: now, deleted: false,
    };
    await this.send([{ kind: "Charge", data }], `Discount of ${ugx(amount)} for ${student.lastName} ${student.firstName}: ${reason.trim()}`);
  });

  private async device(): Promise<string> {
    if (this.deviceCode) return this.deviceCode;
    let id = this.memory.getItem("device");
    if (!id) this.memory.setItem("device", (id = newId()));
    return (this.deviceCode = await this.ask<string>("claim_device", { p_device: id }));
  }

  /**
   * `id` is made when the form opens and kept while it stays open. If every answer to the first try
   * was lost, trying again finds that payment instead of recording the money twice.
   */
  recordPayment = (
    id: string, student: Student, termId: string, amount: number, method: PaymentMethod, reference: string, payer: string, paidOn: string,
  ) => this.inTurn(async (): Promise<{ payment: Payment; already: boolean }> => {
    this.require("RECORD_PAYMENTS");
    check(!!paidOn && paidOn <= this.today(), "The payment date is in the future.");
    check(!METHODS[method].needsReference || !!reference.trim(), `Enter the ${METHODS[method].label} reference.`);
    await this.pull();
    const saved = this.get("Payment", id);
    if (saved) return { payment: saved, already: true };
    const code = await this.device();
    const mine = this.all("Payment").filter((p) => p.receiptNo.startsWith(code + "-")).map((p) => +p.receiptNo.slice(code.length + 1));
    let next = Math.max(0, ...mine) + 1;
    for (let attempt = 1; ; attempt++) {
      const now = this.now();
      const payment: Payment = {
        id, receiptNo: `${code}-${String(next).padStart(5, "0")}`, studentId: student.id, termId, amount, method,
        reference: METHODS[method].needsReference ? reference.trim() : "", payer: payer.trim(), paidOn, receivedBy: this.me.name,
        voidedAt: null, voidReason: "", createdAt: now, updatedAt: now,
      };
      try {
        await this.send(
          [{ kind: "Payment", data: payment }],
          `Receipt ${payment.receiptNo}: ${ugx(amount)} from ${student.lastName} ${student.firstName}, ${METHODS[method].label}`,
        );
        return { payment, already: false };
      } catch (e) {
        // Another tab of this browser took the number a moment ago.
        if (!(e instanceof UserError && e.message.includes("receipt number is already used")) || attempt === 5) throw e;
        next++;
      }
    }
  });

  voidPayment = (p: Payment, reason: string) => this.inTurn(async () => {
    this.require("VOID_PAYMENTS");
    check(!!reason.trim(), "Enter the reason.");
    const at = this.stamp(p);
    await this.send(
      [{ kind: "Payment", data: { ...p, voidedAt: at, voidReason: reason.trim(), updatedAt: at } }],
      `Voided receipt ${p.receiptNo} (${ugx(p.amount)}): ${reason.trim()}`,
    );
  });

  /** Fills in a school just started with create_school. */
  sendSetup = (d: Setup) => this.inTurn(async () => {
    await this.pull();
    const now = this.now(), sections = new Set(d.sections);
    const school: School = {
      id: "school", name: d.name.trim(), motto: "", address: d.address.trim(), phone: d.phone.trim(), email: "", showPositions: true, badge: "",
      divisionOneMax: 12, divisionTwoMax: 23, divisionThreeMax: 29, divisionFourMax: 34, updatedAt: now,
    };
    await this.send([
      { kind: "School", data: school },
      ...LEVELS.filter((l) => sections.has(l.section)).map((l): Change => ({
        kind: "SchoolClass", data: { id: `${this.id}-${l.id}`, level: l.id, stream: "", classTeacherId: null, updatedAt: now, deleted: false },
      })),
      ...DEFAULT_SUBJECTS.filter((s) => sections.has(s.section)).map((s, sortOrder): Change => ({
        kind: "Subject", data: { ...s, id: `${this.id}-${s.section}-${s.code}`, sortOrder, updatedAt: now, deleted: false },
      })),
      ...bandRows("PRIMARY", DEFAULT_BANDS.PRIMARY, now, this.id), ...bandRows("NURSERY", DEFAULT_BANDS.NURSERY, now, this.id),
      ...termRows(d.year, d.number, d.startDate, d.endDate, now, this.id),
    ], "Set up the school");
  });
}

export type Setup = {
  name: string; phone: string; address: string; sections: Section[]; year: number; number: number; startDate: string; endDate: string;
};

export const checkPin = (pin: string) => check(/^\d{4,8}$/.test(pin), "A PIN is 4 to 8 digits.");

export function checkTerm(year: number, number: number, start: string, end: string) {
  check(Number.isInteger(year) && year >= 2000 && year <= 2100, "Check the year.");
  check(number >= 1 && number <= 3, "A term is 1, 2 or 3.");
  check(!!start && !!end, "Choose when the term starts and ends.");
  check(end > start, "The term must end after it starts.");
}

// During setup the ids are built from the school's own, so sending it all again repeats nothing.
const idFor = (seed: string | undefined, part: string) => (seed ? `${seed}-${part}` : newId());

const bandRows = (scale: Scale, bands: Band[], now: number, seed?: string) => bands.map((b, i): Change => {
  const data: GradeBand = {
    id: idFor(seed, `${scale}-${i}`), scale, label: b.label.trim(), minMark: b.minMark, points: b.points, remark: b.remark.trim(),
    updatedAt: now, deleted: false,
  };
  return { kind: "GradeBand", data };
});

/** `sets` are the last term's exam sets, taken or not. */
function termRows(year: number, number: number, startDate: string, endDate: string, now: number, seed?: string, sets: Assessment[] = []): Change[] {
  const id = idFor(seed, "term");
  return [
    { kind: "Term", data: { id, year, number, startDate, endDate, current: true, updatedAt: now, deleted: false } },
    ...sets.map((a): Change => ({ kind: "Assessment", data: { ...a, id: newId(), termId: id, locked: false, updatedAt: now } })),
    // End of term counts for everything until the school sets its own weights.
    ...(sets.length ? [] : [["Beginning of term", 0], ["Mid term", 0], ["End of term", 100]]).map(([name, weight], i): Change => ({
      kind: "Assessment",
      data: {
        id: idFor(seed, `assessment-${i}`), termId: id, name: name as string, maxMark: 100, weight: weight as number, sortOrder: i,
        locked: false, updatedAt: now, deleted: false,
      },
    })),
  ];
}

// What pupils owe for the term's fees. The apps have the same rules in data/Fees.kt: change both together.
import type { Charge, FeeItem, Frequency, Residence, Student, Term } from "./types.ts";

export const often = (f: FeeItem): Frequency => f.frequency ?? "TERM";
/** The term a fee was set in. */
export const startTerm = (f: FeeItem) => f.sinceTermId ?? f.termId;

/** Fees that need today's rules are kept where app 1.3.0 does not look, as it would charge them to the wrong pupils. */
export function startingIn<T extends FeeItem>(f: T, term: string): T {
  const plain = !f.newOnly && (often(f) === "TERM" || often(f) === "EXTRA");
  return { ...f, termId: plain ? term : "", sinceTermId: plain ? null : term };
}

/** Whether the fee can be owed in `term`. */
export function inForce(f: FeeItem, term: Term, terms: Term[]): boolean {
  const start = terms.find((t) => t.id === startTerm(f));
  if (!start) return false;
  if (often(f) === "YEAR") return start.year === term.year && start.startDate <= term.startDate;
  return often(f) === "ONCE" ? start.startDate <= term.startDate : start.id === term.id;
}

/** What a new term takes over from an earlier one. Fees paid once carry on by themselves, and extra ones end with their term. */
export const toCopy = (fees: FeeItem[], from: Term, to: Term, terms: Term[]) => fees.filter((f) =>
  !f.deleted && (often(f) === "TERM" ? startTerm(f) === from.id : often(f) === "YEAR" && from.year !== to.year && inForce(f, from, terms)));

/** Whether this term has fees of its own that copying would double. */
export const hasOwn = (fees: FeeItem[], term: Term) =>
  fees.some((f) => !f.deleted && startTerm(f) === term.id && (often(f) === "TERM" || often(f) === "YEAR"));

/** New means having joined since the term before the fee's own ended. */
function isNew(f: FeeItem, terms: Term[]): (s: Student) => boolean {
  const start = terms.find((t) => t.id === startTerm(f))!;
  const before = terms.filter((t) => t.endDate < start.startDate).map((t) => t.endDate).sort().at(-1);
  return (s) => (before === undefined ? s.admittedOn >= start.startDate : s.admittedOn > before);
}

const sameName = (name: string) => name.trim().toLowerCase();

export const isFor = (f: FeeItem, classId: string, residence: Residence) =>
  (f.classId === null || f.classId === classId) && (f.residence === null || f.residence === residence);

/** Owed by every pupil in its classes this term, so it belongs in what a class pays. */
export const forEveryone = (f: FeeItem) => !f.newOnly && (often(f) === "TERM" || often(f) === "EXTRA");

/** What every pupil in this class pays for the term. */
export const totalFor = (fees: FeeItem[], classId: string, residence: Residence) =>
  fees.reduce((n, f) => n + (forEveryone(f) && isFor(f, classId, residence) ? f.amount : 0), 0);

/**
 * The charges still to be made for every active pupil to owe exactly what the fees structure says in
 * `term`. A charge is never changed once made: a corrected fee, a removed one, or a pupil who changes
 * class adds the difference.
 *
 * A yearly fee is owed once in its year. A fee paid once is owed once by each pupil: what was charged in
 * an earlier term stands, whatever changes later, and rules out every other once-only fee of that name,
 * such as the uniform of the pupil's next class.
 *
 * Once the term is over, pupils move up a class without being charged again: only the fees in `only`,
 * which someone has just set, are looked at. A new one is charged; a corrected or removed one changes
 * only for the pupils who were charged it.
 */
export function unbilled(
  term: Term, terms: Term[], fees: FeeItem[], students: Student[], charges: Charge[], today: string, by: string, now: number, only?: Set<string>, adding = false,
): Charge[] {
  const over = today > term.endDate;
  if (over && !only) return [];
  const once = new Map(fees.filter((f) => often(f) === "ONCE").map((f) => [f.id, sameName(f.name)]));
  const made = new Map<string, { count: number; owed: number; here: number }>(), settled = new Map<string, number>();
  for (const c of charges) {
    if (!c.feeItemId) continue;
    const key = `${c.feeItemId}|${c.studentId}`, old = made.get(key) ?? { count: 0, owed: 0, here: 0 }, name = once.get(c.feeItemId);
    made.set(key, { count: old.count + 1, owed: old.owed + c.amount, here: old.here + (c.termId === term.id ? c.amount : 0) });
    if (name !== undefined && c.termId !== term.id) settled.set(`${c.studentId}|${name}`, (settled.get(`${c.studentId}|${name}`) ?? 0) + c.amount);
  }
  const active = students.filter((s) => s.status === "ACTIVE" && !s.deleted), more: Charge[] = [];
  for (const f of fees) {
    if ((only && !only.has(f.id)) || !inForce(f, term, terms)) continue;
    const joined = f.newOnly ? isNew(f, terms) : () => true;
    for (const s of active) {
      const key = `${f.id}|${s.id}`, before = made.get(key) ?? { count: 0, owed: 0, here: 0 }, { count } = before;
      const done = once.has(f.id) && !!settled.get(`${s.id}|${once.get(f.id)}`), owed = done ? before.here : before.owed;
      const applies = !done && (over && !adding ? owed !== 0 : isFor(f, s.classId, s.residence) && joined(s));
      const target = applies && !f.deleted ? f.amount : 0;
      if (target === owed) continue;
      more.push({
        // Every device works out the same id, so two that do this at once still make one charge.
        id: count ? `${key}|${count}` : key, studentId: s.id, termId: term.id, feeItemId: f.id,
        description: f.name + (!count || owed === 0 ? "" : target === 0 ? ", no longer charged" : ", amount corrected"),
        amount: target - owed, createdBy: by, createdAt: now, updatedAt: now, deleted: false,
      });
    }
  }
  return more;
}

/** One line for each fee, under its name now, however many times it was corrected; one that came to nothing is left out. */
export function byFee(charges: Charge[], nameOf: (feeId: string) => string | undefined): Charge[] {
  const lines = new Map<string, Charge>();
  for (const c of charges) {
    const key = c.feeItemId ?? c.id, line = lines.get(key);
    lines.set(key, line ? { ...line, amount: line.amount + c.amount } : { ...c, description: (c.feeItemId && nameOf(c.feeItemId)) || c.description });
  }
  return [...lines.values()].filter((c) => c.amount !== 0);
}

// What pupils owe for the term's fees. The apps have the same rules in data/Fees.kt: change both together.
import type { Charge, FeeItem, Residence, Student, Term } from "./types.ts";

export const isFor = (f: FeeItem, classId: string, residence: Residence) =>
  (f.classId === null || f.classId === classId) && (f.residence === null || f.residence === residence);

/** What a pupil in this class pays for the term. */
export const totalFor = (fees: FeeItem[], classId: string, residence: Residence) =>
  fees.reduce((n, f) => n + (isFor(f, classId, residence) ? f.amount : 0), 0);

/**
 * The charges still to be made for every active pupil to owe exactly what the term's fees structure
 * says. A charge is never changed once made: a corrected fee, a removed one, or a pupil who changes
 * class adds the difference.
 *
 * Once the term is over, pupils move up a class without being charged again: only the fees in `only`,
 * which someone has just set, are looked at. A new one is charged; a corrected or removed one changes
 * only for the pupils who were charged it.
 */
export function unbilled(
  term: Term, fees: FeeItem[], students: Student[], charges: Charge[], today: string, by: string, now: number, only?: Set<string>, adding = false,
): Charge[] {
  const over = today > term.endDate;
  if (over && !only) return [];
  const made = new Map<string, { count: number; owed: number }>();
  for (const c of charges) {
    if (!c.feeItemId) continue;
    const key = `${c.feeItemId}|${c.studentId}`, old = made.get(key);
    made.set(key, { count: (old?.count ?? 0) + 1, owed: (old?.owed ?? 0) + c.amount });
  }
  const active = students.filter((s) => s.status === "ACTIVE" && !s.deleted), more: Charge[] = [];
  for (const f of fees) {
    if (f.termId !== term.id || (only && !only.has(f.id))) continue;
    for (const s of active) {
      const key = `${f.id}|${s.id}`, { count, owed } = made.get(key) ?? { count: 0, owed: 0 };
      const applies = over && !adding ? owed !== 0 : isFor(f, s.classId, s.residence);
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

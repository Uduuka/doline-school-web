"use client";
import { useCallback, useState } from "react";
import { ATTENDANCE, canEnterMarks, canSeeReports, canTakeRegister, classLabel, initials, sectionOf, termLabel } from "@/lib/domain";
import { drawReportCard } from "@/lib/pdf";
import { newId, UserError, type ReportRow } from "@/lib/school";
import { classResults, markSheet, registerList } from "@/lib/tables";
import type { Assessment, AttendanceStatus, SchoolClass, Student, Subject, Term } from "@/lib/types";
import { Button, Chip, Dialog, Empty, Field, Form, mayLeave, Muted, optionsOf, Page, Pick, Problem, Rows, Toggle, Two, useAct, useSay, useStore, useUnsaved } from "./kit";
import { PrintView, ReportCard } from "./print";
import { fullName } from "./pupils";
import { ShareButton } from "./share";

const classOptions = (classes: SchoolClass[]) => classes.map((c): [string, string] => [c.id, classLabel(c)]);

export function RegisterScreen() {
  const store = useStore(), teaching = store.teachingOf(store.me.id);
  const classes = store.classes.filter((c) => canTakeRegister(store.me.role, teaching, c.id));
  const [chosen, setChosen] = useState(""), [date, setDate] = useState(store.today);
  const c = classes.find((x) => x.id === chosen) ?? classes[0];
  if (!c) return <Page title="Register"><Empty>You have no classes to take a register for.</Empty></Page>;
  return <Register key={`${c.id}|${date}`} c={c} date={date}
    picks={<Two>
      <Pick label="Class" value={c.id} options={classOptions(classes)} change={(v) => mayLeave() && setChosen(v)} />
      <Field label="Date" kind="date" max={store.today()} value={date} change={(v) => v && mayLeave() && setDate(v)} />
    </Two>} />;
}

function Register({ c, date, picks }: { c: SchoolClass; date: string; picks: React.ReactNode }) {
  const store = useStore(), say = useSay(), { busy, error, act } = useAct();
  const [changes, setChanges] = useState<Record<string, AttendanceStatus>>({});
  const pupils = store.students.filter((s) => s.classId === c.id && s.status === "ACTIVE");
  const saved = store.all("Attendance").filter((a) => a.classId === c.id && a.date === date);
  const before = new Map(saved.map((a) => [a.studentId, a.status])), changed = Object.keys(changes).length > 0;
  // Everyone starts as present; the teacher marks the exceptions.
  const statusOf = (id: string) => changes[id] ?? before.get(id) ?? "PRESENT";
  useUnsaved(changed);
  return (
    <Page title="Register" actions={<>
      {/* Only what has been saved is shared. */}
      <ShareButton disabled={!saved.length || changed} table={() => registerList(c, date, pupils, before)} />
      <Button disabled={!pupils.length || busy} onClick={() => act(async () => {
      await store.saveRegister(c.id, date, Object.fromEntries(pupils.map((s) => [s.id, statusOf(s.id)])));
      setChanges({});
      say(`Register saved for ${classLabel(c)}`);
    })}>{busy ? "Please wait..." : "Save register"}</Button>
    </>}>
      {picks}
      <Problem>{error}</Problem>
      <Muted>{changed ? "You have unsaved changes." : !saved.length ? "Not taken yet. Everyone is shown as present until you save."
        : optionsOf(ATTENDANCE).map(([id, label]) => `${label} ${saved.filter((a) => a.status === id).length}`).join("  |  ")}</Muted>
      {!pupils.length ? <Empty>No active pupils in {classLabel(c)}.</Empty> : <Rows>{pupils.map((s) => (
        <div key={s.id} role="group" aria-label={fullName(s)} className="flex items-center gap-1.5 px-4 py-2">
          <span className="min-w-0 flex-1 break-words">{fullName(s)}</span>
          {optionsOf(ATTENDANCE).map(([id, label]) => (
            <Chip key={id} on={statusOf(s.id) === id} aria-label={label} disabled={busy} onClick={() => setChanges((now) => ({ ...now, [s.id]: id }))}>{label[0]}</Chip>
          ))}
        </div>))}</Rows>}
      <Muted>P present, L late, A absent, E excused</Muted>
    </Page>
  );
}

export function MarksScreen() {
  const store = useStore(), teaching = store.teachingOf(store.me.id), assessments = store.assessmentsIn(store.term.id);
  const subjectsFor = (c: SchoolClass) => store.subjectsIn(sectionOf(c)).filter((s) => canEnterMarks(store.me.role, teaching, c.id, s.section, s.id));
  const classes = store.classes.filter((c) => subjectsFor(c).length > 0);
  const [classId, setClassId] = useState(""), [subjectId, setSubjectId] = useState(""), [assessmentId, setAssessmentId] = useState("");
  const [editing, setEditing] = useState<Assessment | "new" | null>(null), [choosing, setChoosing] = useState(false);
  const c = classes.find((x) => x.id === classId) ?? classes[0], subjects = c ? subjectsFor(c) : [];
  const subject = subjects.find((s) => s.id === subjectId) ?? subjects[0];
  const assessment = assessments.find((a) => a.id === assessmentId) ?? assessments.findLast((a) => !a.locked) ?? assessments.at(-1);
  const top = <>
    {store.can("MANAGE_EXAMS") && <div className="flex flex-wrap items-center gap-2">
      <Muted>{termLabel(store.term)}:</Muted>
      {assessments.map((a) => <Button key={a.id} look="outline" onClick={() => setEditing(a)}>{a.name} ({a.weight}%){a.locked ? ", locked" : ""}</Button>)}
      <Button look="text" onClick={() => setChoosing(true)}>Choose exam sets</Button>
      <Button look="text" onClick={() => setEditing("new")}>Add assessment</Button>
    </div>}
    {choosing && <ExamSetsDialog term={store.term} close={() => setChoosing(false)} />}
    {editing && <AssessmentDialog old={editing === "new" ? undefined : editing} close={() => setEditing(null)} />}
  </>;
  if (!c || !subject) return <Page title="Marks">{top}<Empty>You have no subjects to enter marks for. The headteacher can assign them under Staff.</Empty></Page>;
  if (!assessment) return <Page title="Marks">{top}<Empty>This term has no assessments yet.</Empty></Page>;
  return <MarkSheet key={`${assessment.id}|${c.id}|${subject.id}`} c={c} subject={subject} assessment={assessment} top={<>
    {top}
    <Two>
      <Pick label="Class" value={c.id} options={classOptions(classes)} change={(v) => mayLeave() && setClassId(v)} />
      <Pick label="Subject" value={subject.id} options={subjects.map((s) => [s.id, s.name])} change={(v) => mayLeave() && setSubjectId(v)} />
    </Two>
    <Pick label="Assessment" value={assessment.id} options={assessments.map((a) => [a.id, a.name])} change={(v) => mayLeave() && setAssessmentId(v)} />
  </>} />;
}

function MarkSheet({ c, subject, assessment, top }: { c: SchoolClass; subject: Subject; assessment: Assessment; top: React.ReactNode }) {
  const store = useStore(), say = useSay(), { busy, error, act } = useAct();
  const [changes, setChanges] = useState<Record<string, string>>({});
  const pupils = store.students.filter((s) => s.classId === c.id && s.status === "ACTIVE");
  const scoreOf = (s: Student) => { const m = store.get("Mark", `${assessment.id}|${s.id}|${subject.id}`); return m && !m.deleted ? String(m.score) : ""; };
  const changed = Object.keys(changes).length > 0;
  useUnsaved(changed);
  const save = () => act(async () => {
    const scores = Object.fromEntries(Object.entries(changes).map(([id, text]) => [id, text === "" ? null : +text]));
    const high = pupils.find((s) => (scores[s.id] ?? 0) > assessment.maxMark);
    if (high) throw new UserError(`${fullName(high)}'s mark is above ${assessment.maxMark}.`);
    await store.saveMarks(assessment.id, c.id, subject.id, scores);
    setChanges({});
    say("Marks saved");
  });
  return (
    <Page title="Marks" actions={<>
      <ShareButton disabled={!pupils.length || changed} table={() => markSheet(c, subject, assessment, store.term, pupils, (s) => (scoreOf(s) === "" ? null : +scoreOf(s)))} />
      <Button disabled={!changed || assessment.locked || busy} onClick={save}>{busy ? "Please wait..." : "Save marks"}</Button>
    </>}>
      {top}
      <Problem>{error}</Problem>
      <Muted>{assessment.locked ? `${assessment.name} is locked, so marks cannot be changed.` : changed ? "You have unsaved marks."
        : `Out of ${assessment.maxMark}. Leave a pupil who did not sit it blank. ${pupils.filter((s) => scoreOf(s) !== "").length} of ${pupils.length} entered.`}</Muted>
      {!pupils.length ? <Empty>No active pupils in {classLabel(c)}.</Empty> : <Rows>{pupils.map((s) => {
        const text = changes[s.id] ?? scoreOf(s), high = +text > assessment.maxMark;
        return (
          <label key={s.id} className="flex items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1 break-words">{fullName(s)}</span>
            <input value={text} inputMode="numeric" autoComplete="off" disabled={assessment.locked || busy} aria-invalid={high || undefined} data-mark
              onChange={(e) => { const v = e.target.value; if (/^\d{0,4}$/.test(v)) setChanges((now) => ({ ...now, [s.id]: v })); }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                const boxes = [...document.querySelectorAll<HTMLInputElement>("[data-mark]")];
                boxes[boxes.indexOf(e.currentTarget) + 1]?.focus();
              }}
              className={`w-20 rounded-lg border px-3 py-2 text-right text-base disabled:bg-ground ${high ? "border-bad text-bad" : "border-field"}`} />
          </label>);
      })}</Rows>}
    </Page>
  );
}

/** The headteacher ticks the exam sets the school takes in a term. */
export function ExamSetsDialog({ term, close }: { term: Term; close: () => void }) {
  const store = useStore(), say = useSay();
  const [rows, setRows] = useState(() => store.everyAssessmentIn(term.id).map((a) => ({ id: a.id, name: a.name, on: !a.deleted, weight: String(a.weight) })));
  const tick = (id: string, on: boolean) => setRows((now) => {
    const next = now.map((r) => (r.id === id ? { ...r, on } : r));
    if (next.some((r) => r.on && r.weight !== "0")) return next;
    // Something must make the term mark: without the set that did, the last one taken does.
    const last = next.findLast((r) => r.on);
    return next.map((r) => (r === last ? { ...r, weight: "100" } : r));
  });
  const counting = rows.filter((r) => r.on && +r.weight > 0), sum = counting.reduce((n, r) => n + +r.weight, 0);
  return (
    <Dialog title={`Exam sets for ${termLabel(term)}`} close={close}>
      <Form label="Save" cancel={close} save={async () => {
        await store.chooseSets(term.id, Object.fromEntries(rows.map((r) => [r.id, r.on ? (/^\d+$/.test(r.weight.trim()) ? +r.weight : NaN) : null])));
        say("Exam sets saved"); close();
      }}>
        <Muted>Tick the sets the school takes this term. Only these are marked and shown on report cards.</Muted>
        {rows.map((r) => <div key={r.id}>
          <Toggle label={`${r.name} (${initials(r.name)})`} on={r.on} change={(on) => tick(r.id, on)} />
          {r.on && <div className="pl-8"><Field label={`${initials(r.name)} counts towards the term mark (%)`} kind="number" value={r.weight}
            change={(weight) => setRows((now) => now.map((x) => (x.id === r.id ? { ...x, weight } : x)))} /></div>}
        </div>)}
        {/* Weights are shares of their sum, so 100 and 100 count half each. */}
        {sum > 0 && <p>Term mark: {counting.map((r) => `${initials(r.name)} ${Math.floor((+r.weight * 100) / sum)}%`).join(" + ")}</p>}
        <Muted>0% shows a set on the report card without counting it. Marks already entered for a set you untick are kept.</Muted>
      </Form>
    </Dialog>
  );
}

function AssessmentDialog({ old, close }: { old?: Assessment; close: () => void }) {
  const store = useStore(), say = useSay(), [id] = useState(() => old?.id ?? newId());
  const [name, setName] = useState(old?.name ?? ""), [max, setMax] = useState(String(old?.maxMark ?? 100));
  const [weight, setWeight] = useState(String(old?.weight ?? 0)), [locked, setLocked] = useState(old?.locked ?? false);
  const number = (text: string) => (/^\d+$/.test(text.trim()) ? +text : NaN);
  return (
    <Dialog title={old ? "Edit assessment" : "Add assessment"} close={close}>
      <Form label="Save" cancel={close} save={async () => {
        await store.saveAssessment(id, old?.termId ?? store.term.id, name, number(max), number(weight), locked);
        say("Saved"); close();
      }}>
        <Field label="Name" value={name} change={setName} />
        <Field label="Marked out of" kind="number" value={max} change={setMax} />
        <Field label="Counts towards the term mark (%)" kind="number" value={weight} change={setWeight} note="0 shows it on the report without counting it" />
        {old && <Toggle label="Locked: marks can no longer be changed" on={locked} change={setLocked} />}
      </Form>
    </Dialog>
  );
}

export function ReportsScreen() {
  const store = useStore(), teaching = store.teachingOf(store.me.id);
  const classes = store.classes.filter((c) => canSeeReports(store.me.role, teaching, c.id));
  const [chosen, setChosen] = useState(""), [termId, setTermId] = useState(store.term.id);
  const [commenting, setCommenting] = useState<ReportRow | null>(null), [printing, setPrinting] = useState<"all" | string | null>(null);
  const stop = useCallback(() => setPrinting(null), []);
  const c = classes.find((x) => x.id === chosen) ?? classes[0], term = store.terms.find((t) => t.id === termId) ?? store.term;
  if (!c) return <Page title="Reports"><Empty>You are not a class teacher, so there are no reports to show.</Empty></Page>;
  const r = store.classReport(term, c), missing = r.rows.filter((row) => row.result.subjects.some((x) => x.finalMark === null)).length;
  const nextTerm = store.terms.filter((t) => t.startDate > term.endDate).at(-1);
  const toPrint = r.rows.filter((row) => printing === "all" || row.student.id === printing);
  return (
    <Page title="Reports" actions={r.rows.length > 0 && <>
      <ShareButton table={() => classResults(store.school, r)} />
      <Button onClick={() => setPrinting("all")}>Print all</Button>
    </>}>
      <Two>
        <Pick label="Class" value={c.id} options={classOptions(classes)} change={setChosen} />
        <Pick label="Term" value={term.id} options={store.terms.map((t) => [t.id, termLabel(t)])} change={setTermId} />
      </Two>
      {!r.assessments.some((a) => a.weight > 0) && <Muted>No assessment counts towards the term mark. Set a weight under Marks.</Muted>}
      {missing > 0 && <Muted>{missing} of {r.rows.length} pupils still have marks missing.</Muted>}
      {!r.rows.length ? <Empty>No pupils or marks for {classLabel(c)} in {termLabel(term)}.</Empty> : <Rows>{r.rows.map((row) => {
        const x = row.result;
        return (
          <div key={x.studentId} className="flex flex-wrap items-center gap-2 px-4 py-3">
            <div className="min-w-48 flex-1">
              <p className="font-medium break-words">{fullName(row.student)}</p>
              <Muted>{x.aggregate !== null ? `Aggregate ${x.aggregate}, Division ${x.division}  |  Total ${x.total}  |  Position ${x.position}`
                : x.total !== null ? `Total ${x.total}  |  Position ${x.position}`
                : `${x.subjects.filter((s) => s.finalMark !== null).length} of ${x.subjects.length} subjects complete`}</Muted>
            </div>
            <Button look="text" onClick={() => setCommenting(row)}>Comment</Button>
            <Button look="text" onClick={() => setPrinting(x.studentId)}>Print</Button>
          </div>);
      })}</Rows>}
      {commenting && <CommentDialog row={commenting} classId={c.id} close={() => setCommenting(null)} />}
      {printing && toPrint.length > 0 && (
        <PrintView name={`${toPrint.length === 1 ? fullName(toPrint[0].student) : r.className} report, ${termLabel(term)}`} close={stop}
          draw={(pages) => toPrint.forEach((row) => drawReportCard(pages, store.school, r, row, nextTerm, store.today()))}>
          {toPrint.map((row) => <ReportCard key={row.student.id} school={store.school} report={r} row={row} nextTerm={nextTerm} today={store.today()} />)}
        </PrintView>
      )}
    </Page>
  );
}

function CommentDialog({ row, classId, close }: { row: ReportRow; classId: string; close: () => void }) {
  const store = useStore(), say = useSay();
  const [teacher, setTeacher] = useState(row.comment.classTeacher), [head, setHead] = useState(row.comment.headteacher);
  return (
    <Dialog title={`Comments for ${fullName(row.student)}`} close={close}>
      <Form label="Save" cancel={close} save={async () => {
        await store.saveComment(classId, { ...row.comment, classTeacher: teacher, headteacher: head }, row.comment);
        say("Comment saved"); close();
      }}>
        <Field label="Class teacher" value={teacher} change={setTeacher} lines={3} limit={250} />
        {store.can("ALL_REPORTS") && <Field label="Headteacher" value={head} change={setHead} lines={3} limit={250} />}
      </Form>
    </Dialog>
  );
}

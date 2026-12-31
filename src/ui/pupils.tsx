"use client";
import { useState } from "react";
import { ATTENDANCE, classLabel, GENDER, prettyDate, RESIDENCE, STATUS, termLabel } from "@/lib/domain";
import { newId } from "@/lib/school";
import type { AttendanceStatus, Residence, Student, StudentStatus } from "@/lib/types";
import { pupilList } from "@/lib/tables";
import { FeesSection } from "./fees";
import { Button, Empty, Field, Form, go, goSaved, Muted, optionsOf, Page, Pick, rowLink, Rows, Section, Toggle, Two, useSay, useStore, useUnsaved } from "./kit";
import { Picture, PicturePicker } from "./picture";
import { ShareButton } from "./share";

export const fullName = (s: Student) => `${s.lastName} ${s.firstName}`;
export function matches(s: Student, search: string) {
  const text = `${fullName(s)} ${s.admissionNo}`.toLowerCase();
  return search.toLowerCase().split(" ").every((word) => text.includes(word));
}

export function PupilsScreen({ path: [id, edit] }: { path: string[] }) {
  const store = useStore(), student = id && id !== "new" ? store.get("Student", id) : undefined;
  if (store.can("MANAGE_STUDENTS")) {
    if (id === "new") return <PupilForm key="new" />;
    if (student && edit) return <PupilForm key={id} old={student} />;
  }
  if (student) return <PupilPage s={student} />;
  if (id && id !== "new") return <Page title="Pupils" back="pupils"><Empty>This pupil is no longer here.</Empty></Page>;
  return <PupilList />;
}

function PupilList() {
  const store = useStore();
  const [search, setSearch] = useState(""), [classId, setClassId] = useState(""), [status, setStatus] = useState<StudentStatus>("ACTIVE");
  const shown = store.students.filter((s) => s.status === status && (!classId || s.classId === classId) && matches(s, search));
  return (
    <Page title="Pupils" actions={<>
      <ShareButton disabled={!shown.length} table={() => pupilList(shown, store.className,
        [classId ? store.className(classId) : "All classes", STATUS[status], search.trim() && `matching "${search.trim()}"`].filter(Boolean).join(", "))} />
      {store.can("MANAGE_STUDENTS") && <Button onClick={() => go("pupils/new")}>Register pupil</Button>}
    </>}>
      <Field label="Search by name or admission number" value={search} change={setSearch} />
      <Two>
        <Pick label="Class" value={classId} change={setClassId} options={[["", "All classes"], ...store.classes.map((c): [string, string] => [c.id, classLabel(c)])]} />
        <Pick label="Status" value={status} change={(v) => setStatus(v as StudentStatus)} options={optionsOf(STATUS)} />
      </Two>
      <Muted>{shown.length === 1 ? "1 pupil" : `${shown.length} pupils`}</Muted>
      {shown.length > 0 && <Rows>{shown.map((s) => (
        <a key={s.id} href={`#/pupils/${s.id}`} className={rowLink}>
          <span className="min-w-0"><span className="block font-medium break-words">{fullName(s)}</span>
            <span className="text-sm text-muted">{store.className(s.classId)}  |  {s.admissionNo}  |  {RESIDENCE[s.residence]}</span></span>
        </a>))}</Rows>}
    </Page>
  );
}

function PupilForm({ old }: { old?: Student }) {
  const store = useStore(), say = useSay();
  // Kept while the form is open: the first is what the change is compared with, the second the draft.
  const [base] = useState(() => old ?? {
    id: newId(), admissionNo: store.suggestAdmissionNo(), firstName: "", lastName: "", gender: "FEMALE", dateOfBirth: null, classId: "",
    residence: "DAY", lin: "", status: "ACTIVE", guardianName: "", guardianPhone: "", guardianRelation: "", notes: "",
    admittedOn: store.today(), consentAt: 0, updatedAt: 0, deleted: false,
  } satisfies Student as Student);
  const [d, setD] = useState(base), [consent, setConsent] = useState(false);
  const set = <K extends keyof Student>(key: K) => (value: Student[K]) => setD((now) => ({ ...now, [key]: value }));
  useUnsaved(d !== base);
  return (
    <Page title={old ? "Edit pupil" : "Register pupil"} back={old ? `pupils/${old.id}` : "pupils"}>
      <Form label={old ? "Save changes" : "Register pupil"} save={async () => {
        const saved = await store.saveStudent(d, consent, old && base);
        say(saved.admissionNo === d.admissionNo.trim() ? `Saved ${fullName(saved)}` : `Saved. That number was just used, so ${fullName(saved)} is ${saved.admissionNo}.`);
        goSaved(`pupils/${saved.id}`);
      }}>
        <Section title="Pupil">
          <PicturePicker title="Photo (optional)" name="photo" use="PHOTO" data={d.photo ?? ""} change={set("photo")}
            note="Printed on the report card. Add one only if the parent or guardian agrees." />
          <Two>
            <Field label="Surname" value={d.lastName} change={set("lastName")} /><Field label="Other names" value={d.firstName} change={set("firstName")} />
            <Pick label="Sex" value={d.gender} change={(v) => set("gender")(v as Student["gender"])} options={optionsOf(GENDER)} />
            <Field label="Date of birth" kind="date" max={store.today()} value={d.dateOfBirth ?? ""} change={(v) => set("dateOfBirth")(v || null)} />
            <Pick label="Class" value={d.classId} change={set("classId")}
              options={[...(d.classId ? [] : [["", "Choose a class"] as [string, string]]), ...store.classes.map((c): [string, string] => [c.id, classLabel(c)])]} />
            <Pick label="Day or boarding" value={d.residence} change={(v) => set("residence")(v as Residence)} options={optionsOf(RESIDENCE)} />
            <Field label="Admission number" value={d.admissionNo} change={set("admissionNo")} /><Field label="LIN (optional)" value={d.lin} change={set("lin")} />
            <Field label="Date admitted" kind="date" max={store.today()} value={d.admittedOn} change={set("admittedOn")} />
            {old && <Pick label="Status" value={d.status} change={(v) => set("status")(v as StudentStatus)} options={optionsOf(STATUS)} />}
          </Two>
        </Section>
        <Section title="Parent or guardian">
          <Field label="Full name" value={d.guardianName} change={set("guardianName")} />
          <Two><Field label="Phone" kind="tel" value={d.guardianPhone} change={set("guardianPhone")} /><Field label="Relationship" value={d.guardianRelation} change={set("guardianRelation")} /></Two>
          {!old && <Toggle label="The parent or guardian agrees to the school keeping this child's records" on={consent} change={setConsent} />}
        </Section>
        <Section title="Notes"><Field label="Allergies, health or other needs (optional)" value={d.notes} change={set("notes")} lines={2} limit={2000} /></Section>
      </Form>
    </Page>
  );
}

function PupilPage({ s }: { s: Student }) {
  const store = useStore(), term = store.term;
  const days = store.all("Attendance").filter((a) => a.studentId === s.id && a.date >= term.startDate && a.date <= term.endDate).sort((a, b) => b.date.localeCompare(a.date));
  const facts = [
    ["Class", store.className(s.classId)], ["Admission number", s.admissionNo], ["LIN", s.lin], ["Sex", GENDER[s.gender]],
    ["Date of birth", s.dateOfBirth && prettyDate(s.dateOfBirth)], ["Residence", RESIDENCE[s.residence]], ["Admitted", prettyDate(s.admittedOn)],
    ["Status", STATUS[s.status]], ["Guardian", [s.guardianName, s.guardianRelation].filter(Boolean).join(", ")], ["Phone", s.guardianPhone], ["Notes", s.notes],
  ].filter(([, value]) => value);
  return (
    <Page title={fullName(s)} back="pupils" actions={store.can("MANAGE_STUDENTS") && <Button look="outline" onClick={() => go(`pupils/${s.id}/edit`)}>Edit</Button>}>
      <Section title="Details">{s.photo && <Picture data={s.photo} alt={`Photo of ${fullName(s)}`} className="h-32 w-26" />}<Facts rows={facts as [string, string][]} /></Section>
      {store.can("VIEW_FEES") && <FeesSection s={s} />}
      {days.length > 0 && (
        <Section title={`Attendance, ${termLabel(term)}`}>
          <p>{optionsOf(ATTENDANCE).map(([id, label]) => `${label} ${days.filter((d) => d.status === id).length}`).join("  |  ")}</p>
          <Facts rows={days.filter((d) => d.status !== "PRESENT").slice(0, 10).map((d) => [prettyDate(d.date), ATTENDANCE[d.status as AttendanceStatus]])} />
        </Section>
      )}
    </Page>
  );
}

const Facts = ({ rows }: { rows: [string, string][] }) => (
  <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-2 xl:grid-cols-[9rem_1fr_9rem_1fr]">{rows.map(([label, value]) => (
    <div key={label} className="contents"><dt className="text-sm text-muted">{label}</dt><dd className="min-w-0 break-words whitespace-pre-line">{value}</dd></div>
  ))}</dl>
);

"use client";
import { useRef, useState } from "react";
import { badgeUrl, shrinkBadge } from "@/lib/badge";
import { signOut } from "@/lib/cloud";
import { classLabel, divisionsOf, initials, LEVELS, prettyDate, prettyTime, ranked, ROLES, sectionOf, SECTIONS, termLabel, type Permission } from "@/lib/domain";
import { newId, UserError } from "@/lib/school";
import type { Level, Role, Scale, School, SchoolClass, Section as SchoolSection, Staff, Subject, Term } from "@/lib/types";
import { ExamSetsDialog } from "./classes";
import { Button, Chip, Dialog, Empty, Field, Form, go, goSaved, mayLeave, Muted, optionsOf, Page, Pick, Problem, rowLink, Rows, Section, Toggle, Two, useAct, useSay, useStore, useUnsaved } from "./kit";

type Account = { id: string; email: string | null };

export function StaffScreen({ path: [id] }: { path: string[] }) {
  const store = useStore(), person = id && id !== "new" ? store.get("Staff", id) : undefined;
  if (id === "new" || person) return <StaffForm key={id} old={person} />;
  return (
    <Page title="Staff" actions={<Button onClick={() => go("staff/new")}>Add staff</Button>}>
      <Rows>{store.staff.map((s) => (
        <a key={s.id} href={`#/staff/${s.id}`} className={rowLink}>
          <span className="min-w-0 flex-1"><span className="block font-medium break-words">{s.name}</span>
            <span className="text-sm text-muted">{ROLES[s.role].label}{s.active ? "" : ", inactive"}</span></span>
          <span className="text-sm text-muted">{s.phone}</span>
        </a>))}</Rows>
    </Page>
  );
}

function StaffForm({ old }: { old?: Staff }) {
  const store = useStore(), say = useSay(), [id] = useState(() => old?.id ?? newId());
  const [name, setName] = useState(old?.name ?? ""), [phone, setPhone] = useState(old?.phone ?? ""), [role, setRole] = useState<Role>(old?.role ?? "TEACHER");
  const [active, setActive] = useState(old?.active ?? true), [pin, setPin] = useState(""), [chosen, setChosen] = useState("");
  const [before] = useState(() => store.teachingOf(id).assignments), [assigned, setAssigned] = useState(before);
  useUnsaved(name !== (old?.name ?? "") || phone !== (old?.phone ?? "") || role !== (old?.role ?? "TEACHER") || active !== (old?.active ?? true) || !!pin || assigned !== before);
  const c = store.classes.find((x) => x.id === chosen) ?? store.classes[0];
  const toggle = (key: string) => setAssigned((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });
  return (
    <Page title={old?.name ?? "Add staff"} back="staff">
      <Form label="Save" save={async () => {
        await store.saveStaff(id, name, phone, role, active, pin, assigned);
        say(`Saved ${name.trim()}`);
        // A new person's page is where their joining code is made.
        goSaved(old ? "staff" : `staff/${id}`);
      }}>
        <Section title="Person">
          <Field label="Full name" value={name} change={setName} />
          <Two>
            <Field label="Phone (optional)" kind="tel" value={phone} change={setPhone} />
            <Pick label="Role" value={role} change={(v) => setRole(v as Role)} options={Object.entries(ROLES).map(([v, r]) => [v, r.label])} />
          </Two>
          <Field label={old ? "New PIN (leave blank to keep the current one)" : "PIN, 4 to 8 digits"} kind="secret" complete="new-password" value={pin} change={setPin} />
          {old && <Toggle label="Active: can sign in" on={active} change={setActive} />}
        </Section>
        {role === "TEACHER" && c && (
          <Section title="Subjects taught">
            <Pick label="Class" value={c.id} change={setChosen} options={store.classes.map((x) => [x.id, classLabel(x)])} />
            <div className="flex flex-wrap gap-2">{store.subjectsIn(sectionOf(c)).map((s) => {
              const key = `${c.id}|${s.id}`;
              return <Chip key={key} on={assigned.has(key)} onClick={() => toggle(key)}>{s.name}</Chip>;
            })}</div>
            {store.classes.map((x) => {
              const taught = store.subjectsIn(sectionOf(x)).filter((s) => assigned.has(`${x.id}|${s.id}`));
              return taught.length > 0 && <Muted key={x.id}>{classLabel(x)}: {taught.map((s) => s.name).join(", ")}</Muted>;
            })}
            <Muted>Class teachers are chosen under Settings, Classes.</Muted>
          </Section>
        )}
      </Form>
      {old?.active && <StaffDevices person={old} />}
    </Page>
  );
}

/** Letting a person in on their own phone, computer or browser, and shutting them out. */
function StaffDevices({ person }: { person: Staff }) {
  const store = useStore(), say = useSay(), { busy, error, act } = useAct();
  const [code, setCode] = useState(""), [ending, setEnding] = useState(false);
  return (
    <Section title="Their own phone or computer">
      <Muted>A joining code lets {person.name} open the school in the app or on this website, seeing only what their role allows.</Muted>
      {code && <>
        <p className="font-mono text-2xl font-semibold tracking-wider select-all">{code.slice(0, 5)}-{code.slice(5)}</p>
        <Muted>Works once, within 7 days. Give it only to {person.name}.</Muted>
      </>}
      <Problem>{error}</Problem>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => act(async () => setCode(await store.inviteCode(person.id)))}>{code ? "Make a new code" : "Make a joining code"}</Button>
        <Button look="text" disabled={busy} onClick={() => setEnding(true)}>End access on their devices</Button>
      </div>
      {ending && (
        <Dialog title={`End ${person.name}'s access?`} close={() => setEnding(false)}>
          <Form label="End access" look="bad" cancel={() => setEnding(false)} save={async () => {
            const n = await store.endAccess(person.id);
            setCode(""); setEnding(false);
            say(n === 0 ? "They had no devices of their own." : "Access ended.");
          }}>
            <p>The school is removed from their devices the next time those connect. They can still sign in on the school&apos;s own devices.</p>
          </Form>
        </Dialog>
      )}
    </Section>
  );
}

// --- Settings ---

const TABS: { id: string; label: string; needs?: Permission }[] = [
  { id: "school", label: "School", needs: "MANAGE_SCHOOL" }, { id: "terms", label: "Terms", needs: "MANAGE_SCHOOL" },
  { id: "classes", label: "Classes", needs: "MANAGE_SCHOOL" }, { id: "subjects", label: "Subjects", needs: "MANAGE_SCHOOL" },
  { id: "grading", label: "Grading", needs: "MANAGE_SCHOOL" }, { id: "account", label: "My account" },
  { id: "activity", label: "Activity", needs: "VIEW_LOG" },
];

export function SettingsScreen({ path: [id], account, lock }: { path: string[]; account: Account; lock: () => void }) {
  const store = useStore(), tabs = TABS.filter((t) => !t.needs || store.can(t.needs)), tab = tabs.find((t) => t.id === id) ?? tabs[0];
  return (
    <Page title="Settings">
      {tabs.length > 1 && <nav aria-label="Settings" className="flex flex-wrap gap-2">{tabs.map((t) => (
        <a key={t.id} href={`#/settings/${t.id}`} aria-current={t === tab ? "page" : undefined}
          className={`rounded-lg border px-3 py-2 text-sm font-medium ${t === tab ? "border-primary bg-primary text-white" : "border-field bg-white hover:bg-primary-soft"}`}>{t.label}</a>))}</nav>}
      {tab.id === "school" && <SchoolSettings />}
      {tab.id === "terms" && <TermSettings />}
      {tab.id === "classes" && <ClassSettings />}
      {tab.id === "subjects" && <SubjectSettings />}
      {tab.id === "grading" && <GradingSettings />}
      {tab.id === "account" && <AccountSettings account={account} lock={lock} />}
      {tab.id === "activity" && <Activity />}
    </Page>
  );
}

function SchoolSettings() {
  const store = useStore(), say = useSay(), [base, setBase] = useState(store.school), [d, setD] = useState(base);
  const set = <K extends keyof School>(key: K) => (value: School[K]) => setD((now) => ({ ...now, [key]: value }));
  useUnsaved(d !== base);
  return (
    <Section title="School details">
      <Form label="Save" disabled={d === base} save={async () => { await store.saveSchool(d, base); setBase(store.school); setD(store.school); say("School details saved"); }}>
        <Field label="Name" value={d.name} change={set("name")} limit={120} /><Field label="Motto" value={d.motto} change={set("motto")} />
        <Field label="Address" value={d.address} change={set("address")} />
        <Two><Field label="Phone" kind="tel" value={d.phone} change={set("phone")} /><Field label="Email" kind="email" value={d.email} change={set("email")} /></Two>
        <h3 className="font-semibold">Report cards</h3>
        <BadgePicker badge={d.badge ?? ""} change={set("badge")} />
        <Toggle label="Show the pupil's position on report cards" on={d.showPositions} change={set("showPositions")} />
      </Form>
    </Section>
  );
}

function BadgePicker({ badge, change }: { badge: string; change: (badge: string) => void }) {
  const { busy, error, act } = useAct(), input = useRef<HTMLInputElement>(null);
  const read = (file: File) => act(async () => {
    const small = await shrinkBadge(file);
    if (!small) throw new UserError("That picture could not be used. Choose a PNG or JPG file.");
    change(small);
  });
  return (
    <div className="flex items-center gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- it is part of the school's own record */}
      {badge && <img src={badgeUrl(badge)} alt="The school badge" className="size-20 shrink-0 object-contain" />}
      <div className="min-w-0">
        <p>School badge</p>
        <Muted>{badge ? "Printed at the top of every report card." : "Choose a picture to print it at the top of every report card."}</Muted>
        <input ref={input} type="file" accept="image/*" hidden aria-label="Badge picture"
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) read(file); }} />
        <Button look="text" className="-ml-3" disabled={busy} onClick={() => input.current!.click()}>{badge ? "Change badge" : "Choose badge"}</Button>
        {badge && <Button look="text" disabled={busy} onClick={() => change("")}>Remove badge</Button>}
        <Problem>{error}</Problem>
      </div>
    </div>
  );
}

function TermSettings() {
  const store = useStore(), say = useSay(), { busy, error, act } = useAct(), [adding, setAdding] = useState(false), [choosing, setChoosing] = useState<Term | null>(null);
  return (
    <Section title="Terms" action={<Button look="text" onClick={() => setAdding(true)}>Add term</Button>}>
      <Problem>{error}</Problem>
      {store.terms.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center gap-x-3">
          <div className="min-w-48 flex-1"><p>{termLabel(t)}</p><Muted>{prettyDate(t.startDate)} to {prettyDate(t.endDate)}</Muted>
            <Muted>Exam sets: {store.assessmentsIn(t.id).map((a) => initials(a.name)).join(", ") || "none"}</Muted></div>
          <Button look="text" onClick={() => setChoosing(t)}>Exam sets</Button>
          {t.current ? <span className="font-medium">Current</span>
            : <Button look="text" disabled={busy} onClick={() => act(async () => { await store.makeCurrent(t.id); say(`${termLabel(t)} is now the current term`); })}>Make current</Button>}
        </div>))}
      {adding && <AddTerm close={() => setAdding(false)} />}
      {choosing && <ExamSetsDialog term={choosing} close={() => setChoosing(null)} />}
    </Section>
  );
}

function AddTerm({ close }: { close: () => void }) {
  const store = useStore(), say = useSay(), last = store.terms[0];
  const [year, setYear] = useState(String(last.number === 3 ? last.year + 1 : last.year)), [number, setNumber] = useState(String((last.number % 3) + 1));
  const [start, setStart] = useState(""), [end, setEnd] = useState("");
  return (
    <Dialog title="Add term" close={close}>
      <Form label="Add term" cancel={close} save={async () => { await store.addTerm(+year, +number, start, end); say("Term added"); close(); }}>
        <Two>
          <Field label="Year" kind="number" value={year} change={setYear} />
          <Pick label="Term" value={number} change={setNumber} options={[["1", "Term 1"], ["2", "Term 2"], ["3", "Term 3"]]} />
          <Field label="Starts" kind="date" value={start} change={setStart} /><Field label="Ends" kind="date" value={end} change={setEnd} />
        </Two>
        <Muted>The new term becomes the current one. It starts with the last term&apos;s exam sets.</Muted>
      </Form>
    </Dialog>
  );
}

function ClassSettings() {
  const store = useStore(), [open, setOpen] = useState<SchoolClass | "new" | null>(null);
  return (
    <Section title="Classes and streams" action={<Button look="text" onClick={() => setOpen("new")}>Add class</Button>}>
      <div className="divide-y divide-line">{store.classes.map((c) => (
        <button key={c.id} type="button" onClick={() => setOpen(c)} className="flex w-full justify-between gap-3 py-2.5 text-left hover:bg-ground">
          <span>{classLabel(c)}</span><span className="text-sm text-muted">{(c.classTeacherId && store.get("Staff", c.classTeacherId)?.name) || "No class teacher"}</span>
        </button>))}</div>
      {open && <ClassDialog old={open === "new" ? undefined : open} close={() => setOpen(null)} />}
    </Section>
  );
}

function ClassDialog({ old, close }: { old?: SchoolClass; close: () => void }) {
  const store = useStore(), say = useSay(), remove = useAct(), [id] = useState(() => old?.id ?? newId());
  const [level, setLevel] = useState<Level>(old?.level ?? "P1"), [stream, setStream] = useState(old?.stream ?? ""), [teacher, setTeacher] = useState(old?.classTeacherId ?? "");
  return (
    <Dialog title={old ? `Edit ${classLabel(old)}` : "Add class"} close={close}>
      <Form label="Save" cancel={close} save={async () => { await store.saveClass(id, level, stream, teacher || null); say("Class saved"); close(); }}>
        {/* Changing a used class's level would regrade its old reports, so it is fixed. */}
        {!old && <Pick label="Level" value={level} change={(v) => setLevel(v as Level)} options={LEVELS.map((l) => [l.id, l.label])} />}
        <Field label="Stream, such as East or Blue (optional)" value={stream} change={setStream} />
        <Pick label="Class teacher" value={teacher} change={setTeacher}
          options={[["", "None"], ...store.staff.filter((s) => s.active || s.id === teacher).map((s): [string, string] => [s.id, s.name])]} />
        {old && <div><Button look="text" disabled={remove.busy} onClick={() => remove.act(async () => { await store.deleteClass(old); say("Class removed"); close(); })}>Remove class</Button><Problem>{remove.error}</Problem></div>}
      </Form>
    </Dialog>
  );
}

function SubjectSettings() {
  const store = useStore(), [open, setOpen] = useState<{ section: SchoolSection; old?: Subject } | null>(null);
  return <>
    {optionsOf(SECTIONS).map(([section, label]) => {
      const list = store.subjectsIn(section), counted = list.filter((s) => s.counted).length;
      return (
        <Section key={section} title={label} action={<Button look="text" onClick={() => setOpen({ section })}>Add subject</Button>}>
          <div className="divide-y divide-line">{list.map((s) => (
            <button key={s.id} type="button" onClick={() => setOpen({ section, old: s })} className="flex w-full justify-between gap-3 py-2.5 text-left hover:bg-ground">
              <span>{s.name}</span>{ranked(section) && <span className="text-sm text-muted">{s.counted ? "Counts to aggregate" : "Not counted"}</span>}
            </button>))}</div>
          {ranked(section) && list.length > 0 && counted !== 4 && <p className="text-sm font-medium text-bad">{counted} subjects count. Aggregates and divisions need exactly 4.</p>}
        </Section>);
    })}
    {open && <SubjectDialog section={open.section} old={open.old} close={() => setOpen(null)} />}
  </>;
}

function SubjectDialog({ section, old, close }: { section: SchoolSection; old?: Subject; close: () => void }) {
  const store = useStore(), say = useSay(), remove = useAct(), [id] = useState(() => old?.id ?? newId());
  const [name, setName] = useState(old?.name ?? ""), [code, setCode] = useState(old?.code ?? ""), [counted, setCounted] = useState(old?.counted ?? false);
  return (
    <Dialog title={old ? "Edit subject" : "Add subject"} close={close}>
      <Form label="Save" cancel={close} save={async () => { await store.saveSubject(id, name, code, section, counted); say("Subject saved"); close(); }}>
        <Muted>{SECTIONS[section]}</Muted>
        <Field label="Name" value={name} change={setName} /><Field label="Short code" value={code} change={setCode} />
        {ranked(section) && <Toggle label="Counts to the total and aggregate" on={counted} change={setCounted} />}
        {old && <div><Button look="text" disabled={remove.busy} onClick={() => remove.act(async () => { await store.deleteSubject(old); say("Subject removed"); close(); })}>Remove from report cards</Button><Problem>{remove.error}</Problem></div>}
      </Form>
    </Dialog>
  );
}

const whole = (text: string, message: string) => { if (!/^\d+$/.test(text.trim())) throw new UserError(message); return +text; };

function GradingSettings() {
  return <>
    <Muted>Check these limits against the ones your school uses. UNEB sets its own for each examination.</Muted>
    <Grades scale="PRIMARY" title="Primary grades" /><Grades scale="NURSERY" title="Nursery grades" /><DivisionSettings />
  </>;
}

type BandDraft = { key: string; label: string; min: string; points: string; remark: string };
function Grades({ scale, title }: { scale: Scale; title: string }) {
  const store = useStore(), say = useSay();
  const read = () => store.bandsOf(scale).map((b): BandDraft => ({ key: b.id, label: b.label, min: String(b.minMark), points: String(b.points), remark: b.remark }));
  const [base, setBase] = useState(read), [rows, setRows] = useState(base);
  const change = (key: string, part: Partial<BandDraft>) => setRows((now) => now.map((r) => (r.key === key ? { ...r, ...part } : r)));
  const cell = "min-w-0 rounded-lg border border-field bg-white px-2 py-2 text-base";
  const cols = scale === "PRIMARY" ? "grid-cols-[1.3fr_1fr_1fr_2.500fr_auto]" : "grid-cols-[1.6fr_1fr_2.500fr_auto]";
  return (
    <Section title={title} action={<Button look="text" onClick={() => setRows((now) => [...now, { key: newId(), label: "", min: "", points: "0", remark: "" }])}>Add grade</Button>}>
      <Form label="Save grades" disabled={rows === base} save={async () => {
        await store.saveBands(scale, rows.map((r) => ({
          label: r.label, remark: r.remark, minMark: whole(r.min, `Enter the lowest mark for ${r.label || "every grade"}.`), points: whole(r.points, `Enter the points for ${r.label || "every grade"}.`),
        })));
        const now = read(); setBase(now); setRows(now); say("Grades saved");
      }}>
        <div className="flex flex-col gap-2">
          <div className={`grid ${cols} gap-2 text-sm text-muted`} aria-hidden><span>Grade</span><span>From</span>{scale === "PRIMARY" && <span>Points</span>}<span>Remark</span><span className="w-8" /></div>
          {rows.map((r, i) => (
            <div key={r.key} className={`grid ${cols} items-center gap-2`}>
              <input aria-label={`Grade ${i + 1}`} value={r.label} onChange={(e) => change(r.key, { label: e.target.value })} className={cell} />
              <input aria-label={`Lowest mark for ${r.label}`} inputMode="numeric" value={r.min} onChange={(e) => change(r.key, { min: e.target.value })} className={cell} />
              {scale === "PRIMARY" && <input aria-label={`Points for ${r.label}`} inputMode="numeric" value={r.points} onChange={(e) => change(r.key, { points: e.target.value })} className={cell} />}
              <input aria-label={`Remark for ${r.label}`} value={r.remark} onChange={(e) => change(r.key, { remark: e.target.value })} className={cell} />
              <button type="button" aria-label={`Remove ${r.label}`} onClick={() => setRows((now) => now.filter((x) => x.key !== r.key))} className="size-8 rounded-full text-lg text-muted hover:bg-primary-soft">&times;</button>
            </div>))}
        </div>
      </Form>
    </Section>
  );
}

function DivisionSettings() {
  const store = useStore(), say = useSay(), [base, setBase] = useState(store.school);
  const text = (s: School) => divisionsOf(s).map(String), [draft, setDraft] = useState(() => text(base));
  return (
    <Section title="Divisions">
      <Muted>The highest aggregate for each division. Anything above Division IV is ungraded (U).</Muted>
      <Form label="Save divisions" disabled={draft.join() === text(base).join()} save={async () => {
        const [a, b, c, d] = draft.map((t) => whole(t, "Enter a number for every division."));
        await store.saveSchool({ ...base, divisionOneMax: a, divisionTwoMax: b, divisionThreeMax: c, divisionFourMax: d }, base);
        setBase(store.school); say("Divisions saved");
      }}>
        <div className="grid grid-cols-4 gap-2">{["I", "II", "III", "IV"].map((label, i) => (
          <Field key={label} label={label} kind="number" value={draft[i]} change={(v) => setDraft((now) => now.map((t, n) => (n === i ? v : t)))} />))}</div>
      </Form>
    </Section>
  );
}

export function SignOutButton({ account }: { account: Account }) {
  const [asking, setAsking] = useState(false), { busy, error, act } = useAct();
  // Signing back in with an email is easy; a joining code has been used up.
  return (
    <div>
      <Button look="outline" disabled={busy} onClick={() => { if (!account.email) setAsking(true); else if (mayLeave()) act(signOut); }}>Sign out</Button>
      <Problem>{error}</Problem>
      {asking && (
        <Dialog title="Sign out?" close={() => setAsking(false)}>
          <Form label="Sign out" look="bad" cancel={() => setAsking(false)} save={async () => { await signOut(); }}>
            <p>You joined with a code, and it worked only once. To open the school here again you will need a new code from the headteacher. To step away for a while, use Lock instead.</p>
          </Form>
        </Dialog>
      )}
    </div>
  );
}

function AccountSettings({ account, lock }: { account: Account; lock: () => void }) {
  const store = useStore(), say = useSay(), [old, setOld] = useState(""), [pin, setPin] = useState(""), [again, setAgain] = useState("");
  return <>
    <Section title="This browser">
      <p>{store.me.name}, {ROLES[store.me.role].label}</p>
      <Muted>{account.email ? `Signed in as ${account.email}.` : "Joined with a code."} After 15 minutes without use, the page asks for your PIN.</Muted>
      <div className="flex flex-wrap gap-2"><Button onClick={lock}>Lock now</Button><SignOutButton account={account} /></div>
    </Section>
    <Section title="Change my PIN">
      <Form label="Change PIN" disabled={!old || !pin} save={async () => {
        if (pin !== again) throw new UserError("The two new PINs are different.");
        await store.changeMyPin(old, pin);
        setOld(""); setPin(""); setAgain(""); say("PIN changed");
      }}>
        <Field label="Current PIN" kind="secret" value={old} change={setOld} />
        <Two>
          <Field label="New PIN, 4 to 8 digits" kind="secret" complete="new-password" value={pin} change={setPin} />
          <Field label="New PIN again" kind="secret" complete="new-password" value={again} change={setAgain} bad={!!again && again !== pin} />
        </Two>
      </Form>
    </Section>
  </>;
}

function Activity() {
  const log = useStore().log;
  return (
    <Section title="Recent activity">
      {!log.length && <Empty>Nothing yet.</Empty>}
      {log.map((l) => <div key={l.id}><p className="break-words">{l.action}</p><Muted>{l.staffName}, {prettyTime(l.at)}</Muted></div>)}
    </Section>
  );
}

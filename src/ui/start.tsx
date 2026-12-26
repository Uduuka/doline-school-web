"use client";
import { useState, type ReactNode } from "react";
import { call, confirmCode, joinWithoutEmail, sendCode, signOut } from "@/lib/cloud";
import { SECTIONS } from "@/lib/domain";
import { hashPin } from "@/lib/pin";
import { checkPin, checkTerm, newId, SchoolStore, UserError } from "@/lib/school";
import type { Section as SchoolSection } from "@/lib/types";
import { Button, Field, Form, Muted, Pick, Problem, Section, Toggle, Two, useAct } from "./kit";

export type MySchool = { school: string; name: string; staffName: string };

export const Centered = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 py-10">
    <div className="flex items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon.svg" alt="" className="size-11" /><h1 className="text-2xl font-semibold">{title}</h1>
    </div>
    {children}
  </main>
);

/** The code works once. An account already signed in with email keeps the school under that email. */
export function JoinForm({ signedIn, done }: { signedIn: boolean; done: () => Promise<unknown> }) {
  const [code, setCode] = useState("");
  return (
    <Section title="Join with a code">
      <Muted>Your headteacher can make a code for you under Staff. It works once.</Muted>
      <Form label="Join" disabled={code.replace(/[^A-Z0-9]/g, "").length !== 10} save={async () => {
        if (!signedIn) await joinWithoutEmail();
        try { await call("redeem_invite", { p_code: code }); } catch (e) {
          if (!signedIn) await signOut();
          throw e;
        }
        await done();
      }}>
        <Field label="Joining code" value={code} change={(v) => setCode(v.toUpperCase())} />
      </Form>
    </Section>
  );
}

function EmailForm({ done }: { done: () => Promise<unknown> }) {
  const [email, setEmail] = useState(""), [code, setCode] = useState(""), [sent, setSent] = useState(false);
  const again = useAct();
  const send = async () => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) throw new UserError("Check the email address.");
    await sendCode(email.trim());
    setSent(true);
  };
  return (
    <Section title="Sign in with email">
      <Muted>For the head or director, with the email used for cloud backup in the app. Use it to start a new school too.</Muted>
      <Form label={sent ? "Continue" : "Send code"} disabled={sent ? code.length < 6 : !email.trim()}
        save={sent ? async () => { await confirmCode(email.trim(), code); await done(); } : send}>
        <Field label="Email" kind="email" complete="email" value={email} change={(v) => { setEmail(v); setSent(false); setCode(""); }} />
        {sent && <>
          <Muted>A code is on its way to {email.trim()}. It can take a minute to arrive.</Muted>
          <Field label="Code from the email" kind="number" complete="one-time-code" focus value={code} change={(v) => setCode(v.replace(/\D/g, ""))} />
          <div><Button look="text" disabled={again.busy} onClick={() => again.act(send)}>Send again</Button><Problem>{again.error}</Problem></div>
        </>}
      </Form>
    </Section>
  );
}

export const Welcome = ({ done }: { done: () => Promise<unknown> }) => (
  <Centered title="Doline School">
    <EmailForm done={done} />
    <JoinForm signedIn={false} done={done} />
  </Centered>
);

export function ChooseSchool({ schools, email, open, reload, start }: {
  schools: MySchool[]; email: string | null; open: (id: string) => void; reload: () => Promise<unknown>; start: () => void;
}) {
  const out = useAct();
  return (
    <Centered title={schools.length ? "Your schools" : "Open your school"}>
      {schools.length > 0 && <Section title="Open a school">
        {schools.map((s) => <Button key={s.school} onClick={() => open(s.school)}>{s.name} ({s.staffName})</Button>)}
      </Section>}
      {!schools.length && <Muted>{email ? `${email} has no school yet. Join one with a code, or start a new one.` : "Your access here has ended. Ask your headteacher for a new code."}</Muted>}
      <JoinForm signedIn done={reload} />
      {email && <Section title="Start a new school">
        <Muted>For a school that does not use Doline School yet. If yours is already on a phone or computer, turn on cloud backup there under Settings instead.</Muted>
        <div><Button look="outline" onClick={start}>Set up a new school</Button></div>
      </Section>}
      <Problem>{out.error}</Problem>
      <Button look="text" disabled={out.busy} onClick={() => out.act(signOut)}>Sign out</Button>
    </Centered>
  );
}

/** Starts a school, or with `store` finishes one whose setup was cut off. */
export function SetupSchool({ store, done, back }: { store?: SchoolStore; done: (id: string) => Promise<unknown>; back: () => void }) {
  // Kept while the form is open, so trying again after a lost connection does not start a second school.
  const [ids] = useState(() => ({ school: newId(), staff: newId() }));
  const [name, setName] = useState(""), [phone, setPhone] = useState(""), [address, setAddress] = useState("");
  const [nursery, setNursery] = useState(true), [primary, setPrimary] = useState(true);
  const [year, setYear] = useState(() => String(new Date().getFullYear())), [number, setNumber] = useState("1");
  const [start, setStart] = useState(""), [end, setEnd] = useState("");
  const [head, setHead] = useState(""), [pin, setPin] = useState(""), [again, setAgain] = useState(""), [agreed, setAgreed] = useState(false);

  const save = async () => {
    if (!name.trim()) throw new UserError("Enter the school's name.");
    const sections: SchoolSection[] = [...(nursery ? ["NURSERY" as const] : []), ...(primary ? ["LOWER_PRIMARY" as const, "UPPER_PRIMARY" as const] : [])];
    if (!sections.length) throw new UserError("Choose nursery, primary or both.");
    checkTerm(+year, +number, start, end);
    let school = store;
    if (!school) {
      if (!head.trim()) throw new UserError("Enter the headteacher's name.");
      checkPin(pin);
      if (pin !== again) throw new UserError("The two PINs are different.");
      if (!agreed) throw new UserError("Tick the box about guardians to continue.");
      await call("create_school", {
        p_school: ids.school, p_name: name.trim(),
        p_staff: { id: ids.staff, name: head.trim(), phone: "", role: "HEADTEACHER", pinHash: await hashPin(pin), active: true, updatedAt: Date.now(), deleted: false },
      });
      school = new SchoolStore(ids.school, call, localStorage);
    }
    await school.sendSetup({ name, phone, address, sections, year: +year, number: +number, startDate: start, endDate: end });
    await done(school.id);
  };

  return (
    <Centered title={store ? "Finish setting up" : "Set up your school"}>
      <Form label={store ? "Finish" : "Create school"} save={save} cancel={back}>
        <Section title="School">
          <Field label="School name" value={name} change={setName} limit={120} />
          <Two><Field label="Phone" kind="tel" value={phone} change={setPhone} /><Field label="Address" value={address} change={setAddress} /></Two>
          <Toggle label={`${SECTIONS.NURSERY} (Baby, Middle, Top)`} on={nursery} change={setNursery} />
          <Toggle label="Primary (P1 to P7)" on={primary} change={setPrimary} />
        </Section>
        <Section title="Current term">
          <Two>
            <Field label="Year" kind="number" value={year} change={setYear} />
            <Pick label="Term" value={number} change={setNumber} options={[["1", "Term 1"], ["2", "Term 2"], ["3", "Term 3"]]} />
            <Field label="Starts" kind="date" value={start} change={setStart} /><Field label="Ends" kind="date" value={end} change={setEnd} />
          </Two>
        </Section>
        {!store && <Section title="Headteacher">
          <Field label="Full name" value={head} change={setHead} />
          <Two>
            <Field label="PIN, 4 to 8 digits" kind="secret" value={pin} change={setPin} complete="new-password" />
            <Field label="PIN again" kind="secret" value={again} change={setAgain} complete="new-password" bad={!!again && again !== pin} />
          </Two>
          <Muted>The PIN opens the school on shared devices, and here after a break.</Muted>
          <Toggle label="Guardians agree to the school keeping their children's details, marks and fees online" on={agreed} change={setAgreed} />
        </Section>}
      </Form>
    </Centered>
  );
}

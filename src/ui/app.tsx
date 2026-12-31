"use client";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { call, signOut, supabase } from "@/lib/cloud";
import { ATTENDANCE, can, canTakeRegister, classLabel, prettyDate, ROLES, termLabel, ugx } from "@/lib/domain";
import { pinMatches } from "@/lib/pin";
import { CloudError, OfflineError, SchoolStore, UserError } from "@/lib/school";
import type { Role } from "@/lib/types";
import { MarksScreen, RegisterScreen, ReportsScreen } from "./classes";
import { FeesScreen } from "./fees";
import { Button, Empty, Field, Form, go, LockedContext, Muted, Page, SayContext, Section, StoreContext, useAct, useRoute, useStore } from "./kit";
import { SettingsScreen, SignOutButton, StaffScreen } from "./office";
import { PupilsScreen } from "./pupils";
import { Centered, ChooseSchool, SetupSchool, Welcome, type MySchool } from "./start";

type Account = { id: string; email: string | null };
type Open = { account: Account; schools: MySchool[] };

/** This tab was opened by its user a short while ago, so a reload need not ask for the PIN again. */
const unlocked = {
  get: (account: string) => sessionStorage.getItem("unlocked") === account,
  set: (account: string) => sessionStorage.setItem("unlocked", account),
  clear: () => sessionStorage.removeItem("unlocked"),
};

export function App() {
  // undefined while looking; null when nobody is signed in.
  const [open, setOpen] = useState<Open | null | undefined>(undefined);
  const [chosen, setChosen] = useState<string | null>(null), [starting, setStarting] = useState(false);
  const [toast, setToast] = useState("");
  const { error, act } = useAct();

  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error && isAuthRetryableFetchError(error)) throw new OfflineError();
    if (!data.session) return setOpen(null);
    const { id, email } = data.session.user;
    const schools = (await call("my_schools", {})) as MySchool[];
    setOpen({ account: { id, email: email || null }, schools });
  }, []);

  useEffect(() => {
    act(load);
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      unlocked.clear();
      sessionStorage.removeItem("school");
      setChosen(null); setStarting(false); setOpen(null);
      history.replaceState(null, "", "#/");
    });
    return () => data.subscription.unsubscribe();
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  /** After a code by email or a joining code, which prove more than a PIN does. */
  const entered = async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) unlocked.set(data.session.user.id);
    await load();
  };
  const choose = (id: string | null) => {
    if (id) sessionStorage.setItem("school", id); else sessionStorage.removeItem("school");
    setChosen(id);
  };

  let screen: ReactNode;
  if (open === undefined) {
    screen = error
      ? <Centered title="Doline School"><p role="alert">{error}</p><div><Button onClick={() => act(load)}>Try again</Button></div></Centered>
      : <Waiting />;
  } else if (!open) screen = <Welcome done={entered} />;
  else if (starting) {
    screen = <SetupSchool back={() => setStarting(false)} done={async (id) => { await entered(); choose(id); setStarting(false); }} />;
  } else {
    const wanted = chosen ?? sessionStorage.getItem("school");
    const school = open.schools.find((s) => s.school === wanted) ?? (open.schools.length === 1 ? open.schools[0] : null);
    screen = school
      ? <OpenSchool key={school.school + open.account.id} id={school.school} account={open.account} leave={async () => { choose(null); setOpen(undefined); await load(); }} />
      : <ChooseSchool schools={open.schools} email={open.account.email} open={choose} reload={entered} start={() => setStarting(true)} />;
  }
  return (
    <SayContext value={setToast}>
      {screen}
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 md:bottom-6">
        {toast && <p className="rounded-lg bg-ink px-4 py-3 text-sm text-white shadow-lg">{toast}</p>}
      </div>
    </SayContext>
  );
}

const Waiting = () => <p className="p-10 text-center text-muted" role="status">Opening...</p>;

const REFRESH_MS = 60_000, IDLE_MS = 15 * 60_000;

function OpenSchool({ id, account, leave }: { id: string; account: Account; leave: () => Promise<unknown> }) {
  const [store] = useState(() => new SchoolStore(id, call, localStorage));
  const [locked, setLocked] = useState(() => !unlocked.get(account.id));
  const first = useAct();

  useEffect(() => {
    first.act(store.refresh);
    const quiet = () => { if (!document.hidden && store.status !== "loading" && store.status !== "removed") store.refresh().catch((e) => { if (!(e instanceof OfflineError || e instanceof CloudError)) console.error(e); }); };
    const timer = setInterval(quiet, REFRESH_MS);
    document.addEventListener("visibilitychange", quiet);
    addEventListener("online", quiet);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", quiet); removeEventListener("online", quiet); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  // Staff rooms share computers: after a while with nobody at it, the page asks for the PIN.
  useEffect(() => {
    let last = Date.now();
    const lock = () => { if (Date.now() - last > IDLE_MS) { unlocked.clear(); setLocked(true); } };
    const active = () => { lock(); last = Date.now(); };
    const timer = setInterval(lock, 30_000);
    addEventListener("pointerdown", active, true); addEventListener("keydown", active, true);
    document.addEventListener("visibilitychange", lock);
    return () => {
      clearInterval(timer); removeEventListener("pointerdown", active, true); removeEventListener("keydown", active, true);
      document.removeEventListener("visibilitychange", lock);
    };
  }, []);

  return (
    <StoreContext value={store}>
      <SchoolGate account={account} error={first.error} retry={() => first.act(store.refresh)} leave={leave}
        locked={locked} lock={() => { unlocked.clear(); setLocked(true); }} unlock={() => { unlocked.set(account.id); setLocked(false); }} />
    </StoreContext>
  );
}

function SchoolGate({ account, error, retry, leave, locked, lock, unlock }: {
  account: Account; error: string; retry: () => void; leave: () => Promise<unknown>; locked: boolean; lock: () => void; unlock: () => void;
}) {
  const store = useStore(), leaving = useAct();
  if (store.status === "removed") {
    return (
      <Centered title="Doline School">
        <p>The school ended your access, so its records are no longer shown here.</p>
        <div><Button disabled={leaving.busy} onClick={() => leaving.act(leave)}>Continue</Button></div>
      </Centered>
    );
  }
  if (store.status === "loading") {
    return error
      ? <Centered title="Doline School"><p role="alert">{error}</p><div><Button onClick={retry}>Try again</Button></div></Centered>
      : <Waiting />;
  }
  if (!store.complete) {
    return store.can("MANAGE_SCHOOL")
      ? <SetupSchool store={store} back={signOut} done={async () => {}} />
      : <Centered title="Doline School"><p>The headteacher is still setting this school up. Try again later.</p><SignOutButton account={account} /></Centered>;
  }
  return (
    <>
      {locked && <Lock account={account} unlock={unlock} />}
      {/* Kept, only hidden, so marks being typed in are still there afterwards. */}
      <LockedContext value={locked}><div hidden={locked}><Shell account={account} lock={lock} /></div></LockedContext>
    </>
  );
}

const MAX_TRIES = 5, WAIT_MS = 5 * 60_000;

function Lock({ account, unlock }: { account: Account; unlock: () => void }) {
  const store = useStore(), [pin, setPin] = useState("");
  const key = "tries-" + account.id;
  return (
    <Centered title={store.school.name}>
      <Section title={store.me.name}>
        <Muted>{ROLES[store.me.role].label}. Enter your PIN to continue.</Muted>
        <Form label="Open" disabled={!pin} save={async () => {
          const [tries, until] = (localStorage.getItem(key) ?? "0:0").split(":").map(Number);
          if (until > Date.now()) throw new UserError(`Too many wrong PINs. Try again in ${Math.ceil((until - Date.now()) / 60_000)} min.`);
          const right = await pinMatches(pin, store.me.pinHash);
          setPin("");
          if (right) { localStorage.removeItem(key); return unlock(); }
          localStorage.setItem(key, tries + 1 >= MAX_TRIES ? `0:${Date.now() + WAIT_MS}` : `${tries + 1}:0`);
          throw new UserError("Wrong PIN.");
        }}>
          <Field label="PIN" kind="secret" value={pin} change={setPin} focus />
        </Form>
      </Section>
      <Muted>{account.email ? "Forgotten it? Sign out, then sign in again with your email." : "Forgotten it? The headteacher can set a new one under Staff."}</Muted>
      <SignOutButton account={account} />
    </Centered>
  );
}

const TABS: { id: string; label: string; icon: string; shows: (role: Role) => boolean }[] = [
  { id: "", label: "Home", icon: "M4 11 12 4l8 7v9h-5v-6H9v6H4Z", shows: () => true },
  { id: "pupils", label: "Pupils", icon: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-4 2.500-6 6-6s6 2 6 6M16 4.500a3.500 3.500 0 0 1 0 6.500m2 3.500c2 .8 3 2.700 3 5.500", shows: (r) => r !== "TEACHER" },
  { id: "register", label: "Register", icon: "M5 5h14v15H5ZM9 3v4m6-4v4m-7 6 3 3 5-5", shows: (r) => r === "TEACHER" || can(r, "ALL_REGISTERS") },
  { id: "marks", label: "Marks", icon: "M4 20h4L19 9l-4-4L4 16Zm9-13 4 4", shows: (r) => r === "TEACHER" || can(r, "ALL_MARKS") },
  { id: "reports", label: "Reports", icon: "M6 3h9l4 4v14H6Zm3 8h7m-7 4h7M9 7h3", shows: (r) => r === "TEACHER" || can(r, "ALL_REPORTS") },
  { id: "fees", label: "Fees", icon: "M3 7h18v11H3Zm9 8a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM6 10v5m12-5v5", shows: (r) => can(r, "VIEW_FEES") },
  { id: "staff", label: "Staff", icon: "M4 5h16v14H4Zm5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm-3 4c0-1.500 1-2.500 3-2.500s3 1 3 2.500m3-7h3m-3 3h3", shows: (r) => can(r, "MANAGE_STAFF") },
  { id: "settings", label: "Settings", icon: "M4 7h9m5 0h2M4 17h2m5 0h9M15.500 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Zm-7 10a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z", shows: () => true },
];

function Shell({ account, lock }: { account: Account; lock: () => void }) {
  const store = useStore(), [tab, ...rest] = useRoute();
  const tabs = TABS.filter((t) => t.shows(store.me.role));
  const here = tabs.find((t) => t.id === tab) ?? tabs[0];
  const more = useRef<HTMLDetailsElement>(null);
  // Charges pupils who join, or change class, soon after it happens. Balances are right meanwhile.
  const toSettle = store.can("MANAGE_FEES") ? store.feesToSettle : "";
  useEffect(() => {
    if (!toSettle) return;
    const soon = setTimeout(() => { store.settleFees().catch(() => {}); }, 3000);
    return () => clearTimeout(soon);
  }, [store, toSettle]);
  // A phone has room for five; the rest are behind More.
  const shown = tabs.length <= 5 ? tabs : tabs.slice(0, 4), hidden = tabs.slice(shown.length);
  const link = (t: (typeof tabs)[number], place: string) => (
    <a key={t.id} href={`#/${t.id}`} aria-current={t === here ? "page" : undefined} onClick={() => more.current?.removeAttribute("open")}
      className={`${place} ${t === here ? "bg-primary-soft font-semibold text-primary" : "text-muted hover:bg-ground"}`}>
      <Icon path={t.icon} />{t.label}
    </a>
  );
  const phone = "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-xs", wide = "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm";
  return (
    <div className="md:flex">
      <nav aria-label="Main" className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-white p-3 md:flex">
        <p className="px-3 py-2 font-semibold break-words text-primary">{store.school.name}</p>
        {tabs.map((t) => link(t, wide))}
        <div className="mt-auto border-t border-line pt-3">
          <p className="px-3 text-sm font-medium">{store.me.name}</p><p className="px-3 text-xs text-muted">{ROLES[store.me.role].label}</p>
          <Button look="text" onClick={lock}>Lock</Button>
        </div>
      </nav>
      <div className="min-w-0 flex-1">
        {store.status === "offline" && (
          <p role="alert" className="bg-amber-soft px-4 py-2 text-center text-sm text-amber">No connection. You can look, but nothing can be saved until it is back.</p>
        )}
        <Screen key={here.id} tab={here.id} rest={here.id === tab ? rest : []} account={account} lock={lock} />
      </div>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex gap-1 border-t border-line bg-white p-1.5 md:hidden">
        {shown.map((t) => link(t, phone))}
        {hidden.length > 0 && (
          <details ref={more} className="relative flex-1">
            <summary className={`${phone} list-none ${hidden.includes(here) ? "bg-primary-soft font-semibold text-primary" : "text-muted"}`}>
              <Icon path="M6 12h.01M12 12h.01M18 12h.01" />More
            </summary>
            <div className="absolute right-0 bottom-full mb-2 flex w-48 flex-col rounded-2xl border border-line bg-white p-2 shadow-lg">{hidden.map((t) => link(t, wide))}</div>
          </details>
        )}
      </nav>
    </div>
  );
}

const Icon = ({ path }: { path: string }) => (
  <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={path} /></svg>
);

function Screen({ tab, rest, account, lock }: { tab: string; rest: string[]; account: Account; lock: () => void }) {
  switch (tab) {
    case "pupils": return <PupilsScreen path={rest} />;
    case "register": return <RegisterScreen />;
    case "marks": return <MarksScreen />;
    case "reports": return <ReportsScreen />;
    case "fees": return <FeesScreen path={rest} />;
    case "staff": return <StaffScreen path={rest} />;
    case "settings": return <SettingsScreen path={rest} account={account} lock={lock} />;
    default: return <Home />;
  }
}

function Stat({ label, value, to }: { label: string; value: string; to: string }) {
  return (
    <a href={`#/${to}`} className="rounded-2xl border border-line bg-white p-4 hover:border-primary">
      <span className="block text-sm text-muted">{label}</span><span className="text-xl font-semibold">{value}</span>
    </a>
  );
}

function Home() {
  const s = useStore(), today = s.today(), teaching = s.teachingOf(s.me.id);
  const active = s.students.filter((p) => p.status === "ACTIVE"), inClass = new Set(active.map((p) => p.classId));
  const attendance = s.all("Attendance").filter((a) => a.date === today), taken = new Set(attendance.map((a) => a.classId));
  const present = attendance.filter((a) => a.status === "PRESENT" || a.status === "LATE").length;
  const mine = s.classes.filter((c) => canTakeRegister(s.me.role, teaching, c.id)), due = mine.filter((c) => inClass.has(c.id));
  return (
    <Page title={s.school.name}>
      <Muted>{s.me.name}, {ROLES[s.me.role].label}  |  {termLabel(s.term)}  |  {prettyDate(today)}</Muted>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {s.me.role !== "TEACHER" && <Stat label="Pupils" value={String(active.length)} to="pupils" />}
        {s.can("ALL_REGISTERS") && <Stat label={`${ATTENDANCE.PRESENT} today`} value={attendance.length ? `${present} of ${attendance.length}` : "-"} to="register" />}
        {s.can("VIEW_FEES") && <>
          <Stat label="Received today" value={ugx(s.all("Payment").filter((p) => p.paidOn === today && p.voidedAt === null).reduce((n, p) => n + p.amount, 0))} to="fees" />
          <Stat label="Fees owed" value={ugx([...s.balances().values()].reduce((n, b) => n + Math.max(0, b), 0))} to="fees" />
        </>}
      </div>
      {!active.length && s.can("MANAGE_STUDENTS") && (
        <Section title="Getting started">
          <p>Register your pupils to start taking registers, entering marks and recording fees.</p>
          <div><Button onClick={() => go("pupils/new")}>Register pupils</Button></div>
        </Section>
      )}
      {due.length > 0 && (
        <Section title="Today's registers" action={<a href="#/register" className="text-sm font-semibold text-primary">Open</a>}>
          <ul className="divide-y divide-line">
            {due.map((c) => (
              <li key={c.id} className="flex justify-between py-2"><span>{classLabel(c)}</span>
                {taken.has(c.id) ? <span>Taken</span> : <span className="font-medium text-amber">Not taken</span>}</li>
            ))}
          </ul>
        </Section>
      )}
      {s.me.role === "TEACHER" && !mine.length && <Empty>You have no classes yet. The headteacher can assign them under Staff.</Empty>}
    </Page>
  );
}

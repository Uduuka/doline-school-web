"use client";
import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { prettyDate } from "@/lib/domain";
import { CloudError, OfflineError, UserError, type SchoolStore } from "@/lib/school";

// --- The open school ---

export const StoreContext = createContext<SchoolStore | null>(null);
/** The open school; the screen redraws whenever anything in it changes. */
export function useStore(): SchoolStore {
  const store = useContext(StoreContext)!;
  useSyncExternalStore(store.subscribe, () => store.version, () => 0);
  return store;
}

/** True while the page waits for a PIN. What was open is kept, but must not show or be in the way. */
export const LockedContext = createContext(false);

// --- Moving between screens. The address holds the screen, so Back and reload work. ---

let unsaved = false;
let shown = "";
export const mayLeave = () => !unsaved || window.confirm("You have changes that are not saved. Leave without saving?");

function onRoute(changed: () => void) {
  const listen = () => {
    if (location.hash === shown) return;
    if (!mayLeave()) return history.pushState(null, "", shown || "#/");
    unsaved = false;
    shown = location.hash;
    window.scrollTo(0, 0);
    changed();
  };
  shown = location.hash;
  addEventListener("hashchange", listen);
  return () => removeEventListener("hashchange", listen);
}
export const useRoute = () => useSyncExternalStore(onRoute, () => shown || location.hash, () => "").replace(/^#\/?/, "").split("/");
export const go = (path: string) => { location.hash = "#/" + path; };
/** Moves on from a form that has just been saved. */
export const goSaved = (path: string) => { unsaved = false; go(path); };

/** Asks before a page with unsaved work is left or closed. */
export function useUnsaved(on: boolean) {
  useEffect(() => {
    unsaved = on;
    if (!on) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", stop);
    return () => { unsaved = false; removeEventListener("beforeunload", stop); };
  }, [on]);
}

// --- Doing things ---

export const SayContext = createContext<(message: string) => void>(() => {});
export const useSay = () => useContext(SayContext);

export function useAct() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const running = useRef(false);
  const act = async (work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError("");
    try { await work(); } catch (e) {
      const known = e instanceof UserError || e instanceof CloudError || e instanceof OfflineError;
      if (!known) console.error(e);
      setError(known ? e.message : "Something went wrong. Try again.");
    } finally { running.current = false; setBusy(false); }
  };
  return { busy, error, act };
}

// --- Parts of a screen ---

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { look?: "main" | "outline" | "text" | "bad" };
const LOOKS = {
  main: "bg-primary text-white hover:bg-primary-hover px-4", bad: "bg-bad text-white hover:opacity-90 px-4",
  outline: "border border-field bg-white text-primary hover:bg-primary-soft px-4", text: "text-primary hover:bg-primary-soft px-3",
};
export const Button = ({ look = "main", className = "", ...rest }: ButtonProps) => (
  <button type="button" {...rest} className={`min-h-10 rounded-full py-2 text-sm font-semibold disabled:opacity-45 ${LOOKS[look]} ${className}`} />
);

export const Muted = ({ children, className = "" }: { children: ReactNode; className?: string }) => <p className={`text-sm text-muted ${className}`}>{children}</p>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-8 text-center text-muted">{children}</p>;
export const Problem = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="text-sm font-medium text-bad">{children}</p> : null);

export function Page({ title, back, actions, children }: { title: string; back?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 pb-28 md:p-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {back !== undefined && <a href={`#/${back}`} className="rounded-full px-2 py-1 text-sm font-semibold text-primary hover:bg-primary-soft">&larr; Back</a>}
        <h1 className="min-w-0 flex-1 text-2xl font-semibold break-words">{title}</h1>
        {actions}
      </div>
      {children}
    </main>
  );
}

export const Section = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-4 md:p-5">
    <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">{title}</h2>{action}</div>
    {children}
  </section>
);
export const Two = ({ children }: { children: ReactNode }) => <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
export const Rows = ({ children }: { children: ReactNode }) => <div className="rows divide-y divide-line rounded-2xl border border-line bg-white">{children}</div>;
export const rowLink = "flex items-center gap-3 px-4 py-3 text-left hover:bg-primary-soft/40 w-full";

const box = "mt-1 block w-full rounded-lg border bg-white px-3 py-2.5 text-base disabled:bg-ground disabled:text-muted";
type FieldProps = {
  label: string; value: string; change: (value: string) => void; note?: ReactNode; bad?: boolean; lines?: number;
  kind?: "text" | "number" | "tel" | "email" | "secret" | "date"; max?: string; complete?: string; limit?: number; focus?: boolean;
};
export function Field({ label, value, change, note, bad, lines, kind = "text", max, complete = "off", limit, focus }: FieldProps) {
  const id = useId();
  // Browsers order day and month by their own language, so the date is spelt out as well.
  if (kind === "date" && value) note ??= prettyDate(value);
  const shared = {
    id, value, maxLength: limit, "aria-invalid": bad || undefined, "aria-describedby": note ? id + "n" : undefined, autoComplete: complete, autoFocus: focus,
    onChange: (e: { target: { value: string } }) => change(e.target.value), className: `${box} ${bad ? "border-bad" : "border-field"}`,
  };
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium text-muted">{label}</label>
      {lines ? <textarea {...shared} rows={lines} /> : (
        <input {...shared} max={max} type={kind === "secret" ? "password" : kind === "number" ? "text" : kind}
          inputMode={kind === "number" || kind === "secret" ? "numeric" : undefined} />
      )}
      {note && <p id={id + "n"} className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

export function Pick({ label, value, options, change }: { label: string; value: string; options: [string, string][]; change: (value: string) => void }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium text-muted">{label}</label>
      <select id={id} value={value} onChange={(e) => change(e.target.value)} className={`${box} border-field`}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  );
}
export const optionsOf = <T extends string>(labels: Record<T, string>) => Object.entries(labels) as [T, string][];

export const Toggle = ({ label, on, change }: { label: string; on: boolean; change: (on: boolean) => void }) => (
  <label className="flex min-h-10 items-center gap-3"><input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} className="size-5 shrink-0 accent-primary" />{label}</label>
);
export const Chip = ({ on, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }) => (
  <button type="button" aria-pressed={on} {...rest}
    className={`min-h-10 rounded-lg border px-3 text-sm font-medium ${on ? "border-primary bg-primary text-white" : "border-field bg-white hover:bg-primary-soft"}`} />
);

/** Fields with one button that saves them. What went wrong is shown beside the button. */
export function Form({ save, label, look, disabled, cancel, children }: {
  save: () => Promise<unknown>; label: string; look?: ButtonProps["look"]; disabled?: boolean; cancel?: () => void; children?: ReactNode;
}) {
  const { busy, error, act } = useAct();
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (!disabled) act(save); }}>
      {children}
      <Problem>{error}</Problem>
      <div className="flex flex-wrap justify-end gap-2">
        {cancel && <Button look="text" onClick={cancel}>Cancel</Button>}
        <Button type="submit" look={look} disabled={busy || disabled}>{busy ? "Please wait..." : label}</Button>
      </div>
    </form>
  );
}

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), locked = useContext(LockedContext);
  useEffect(() => {
    if (locked) ref.current!.close(); else if (!ref.current!.open) ref.current!.showModal();
  }, [locked]);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={() => { if (!locked) close(); }} className="m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl bg-white p-5 text-ink">
      <h2 id={id} className="mb-4 text-xl font-semibold">{title}</h2>
      {children}
    </dialog>
  );
}

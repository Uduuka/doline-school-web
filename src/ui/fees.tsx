"use client";
import { useCallback, useState } from "react";
import { classLabel, grouped, METHODS, parseAmount, prettyDate, FREQUENCY, RESIDENCE, termLabel, ugx } from "@/lib/domain";
import { byFee, forEveryone, hasOwn, inForce, often, startTerm, toCopy, totalFor } from "@/lib/fees";
import { newId, UserError } from "@/lib/school";
import { drawReceipt } from "@/lib/pdf";
import { feeBalances, feeStatement } from "@/lib/tables";
import type { FeeItem, Frequency, Payment, PaymentMethod, Residence, Student } from "@/lib/types";
import { Button, Chip, Dialog, Empty, Field, Form, go, Muted, optionsOf, Page, Pick, Problem, rowLink, Rows, Section, Toggle, Two, useAct, useSay, useStore } from "./kit";
import { PrintView, Receipt } from "./print";
import { fullName, matches } from "./pupils";
import { ShareButton } from "./share";

export function FeesScreen({ path: [id] }: { path: string[] }) {
  const store = useStore(), student = id ? store.get("Student", id) : undefined;
  if (id === "term") return <FeesStructure />;
  if (student) return <Page title={fullName(student)} back="fees"><Muted>{store.className(student.classId)}  |  {student.admissionNo}</Muted><FeesSection s={student} /></Page>;
  return <FeesList />;
}

function FeesList() {
  const store = useStore(), due = store.balances(), charged = new Map<string, number>();
  for (const c of store.charges) charged.set(c.studentId, (charged.get(c.studentId) ?? 0) + c.amount);
  const [search, setSearch] = useState(""), [classId, setClassId] = useState(""), [owing, setOwing] = useState(false);
  const shown = store.students.filter((s) => {
    const d = due.get(s.id) ?? 0;
    // Someone who has left stays listed while money is still owed either way.
    return (s.status === "ACTIVE" || d !== 0) && (!classId || s.classId === classId) && (!owing || d > 0) && matches(s, search);
  });
  return (
    <Page title="Fees" actions={<>
      <ShareButton disabled={!shown.length} table={() => feeBalances(shown, store.className, store.charges, store.all("Payment"),
        [classId ? store.className(classId) : "All classes", owing && "owing only", search.trim() && `matching "${search.trim()}"`].filter(Boolean).join(", "), store.today())} />
      <Button look="outline" onClick={() => go("fees/term")}>Fees structure</Button>
    </>}>
      {store.can("MANAGE_FEES") && !store.all("FeeItem").some((f) => startTerm(f) === store.term.id) && (
        <Section title={`Set the fees for ${termLabel(store.term)}`}>
          <p>Say what the school charges, and each pupil&apos;s balance is worked out for you as they pay.</p>
          <div><Button onClick={() => go("fees/term")}>Set fees</Button></div>
        </Section>
      )}
      <Field label="Search by name or admission number" value={search} change={setSearch} />
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <Pick label="Class" value={classId} change={setClassId} options={[["", "All classes"], ...store.classes.map((c): [string, string] => [c.id, classLabel(c)])]} />
        <Toggle label="Owing only" on={owing} change={setOwing} />
      </div>
      <Muted>Owed by these pupils: {ugx(shown.reduce((n, s) => n + Math.max(0, due.get(s.id) ?? 0), 0))}</Muted>
      {shown.length > 0 && <Rows>{shown.map((s) => {
        const d = due.get(s.id) ?? 0;
        return (
          <a key={s.id} href={`#/fees/${s.id}`} className={rowLink}>
            <span className="min-w-0 flex-1"><span className="block font-medium break-words">{fullName(s)}</span>
              <span className="text-sm text-muted">{[store.className(s.classId), s.admissionNo, paidSoFar(charged.get(s.id) ?? 0, (charged.get(s.id) ?? 0) - d)].filter(Boolean).join("  |  ")}</span></span>
            <span className="shrink-0">{d < 0 ? `Credit ${ugx(-d)}` : ugx(d)}</span>
          </a>);
      })}</Rows>}
    </Page>
  );
}

const paidSoFar = (charged: number, paid: number) => charged <= 0 ? "" : paid >= charged ? "Fully paid" : !paid ? "Nothing paid" : `Paid ${grouped(paid)} of ${grouped(charged)}`;
const balanceText = (due: number) => (due < 0 ? `In credit: ${ugx(-due)}` : `Balance: ${ugx(due)}`);

/** What the school charges this term. Pupils owe it as soon as it is set. */
function FeesStructure() {
  const store = useStore(), say = useSay(), { busy, error, act } = useAct();
  const [open, setOpen] = useState<"add" | { change: FeeItem } | { remove: FeeItem } | null>(null);
  const term = store.term, manage = store.can("MANAGE_FEES"), every = store.all("FeeItem"), close = () => setOpen(null);
  const order = new Map(store.classes.map((c, i) => [c.id, i])), place = (f: FeeItem) => (f.classId ? order.get(f.classId) ?? -1 : -1);
  const fees = every.filter((f) => inForce(f, term, store.terms)).sort((a, b) => a.name.localeCompare(b.name) || place(a) - place(b));
  // The newest earlier term with fees; terms come newest first.
  const last = store.terms.find((t) => t.startDate < term.startDate && toCopy(every, t, term, store.terms).length > 0);
  return (
    <Page title="Fees structure" back="fees" actions={manage && <Button onClick={() => setOpen("add")}>Add fee</Button>}>
      <Muted>{termLabel(term)}. Pupils owe these fees at once. Anyone who joins, changes class or moves between day and boarding is charged what they should pay.</Muted>
      {store.today() > term.endDate && <p>{termLabel(term)} ended on {prettyDate(term.endDate)}. Pupils who join now are not charged for it. Add the next term under Settings, Terms, to set its fees.</p>}
      <Problem>{error}</Problem>
      {!fees.length && <Empty>No fees set for this term.</Empty>}
      {manage && last && !hasOwn(every, term) && (
        <div className="text-center"><Button disabled={busy} onClick={() => act(async () => { await store.copyFees(last, term); say("Fees copied"); })}>{busy ? "Please wait..." : `Copy fees from ${termLabel(last)}`}</Button></div>
      )}
      {(Object.keys(FREQUENCY) as Frequency[]).map((kind) => [kind, fees.filter((f) => often(f) === kind)] as const).filter(([, list]) => list.length).map(([kind, list]) => (
      <section key={kind}><h2 className="mb-2 font-medium">{FREQUENCY[kind]}</h2><Rows>{list.map((f) => (
        <div key={f.id} className="flex flex-wrap items-center gap-x-3 px-4 py-3">
          <span className="min-w-40 flex-1"><span className="block break-words">{f.name}</span>
            <span className="text-sm text-muted">{[f.classId ? store.className(f.classId) : "All classes", f.residence ? RESIDENCE[f.residence] : "Day and boarding", f.newOnly && "New pupils only",
              startTerm(f) !== term.id && `Since ${termLabel(store.get("Term", startTerm(f))!)}`].filter(Boolean).join(", ")}</span></span>
          <span>{ugx(f.amount)}</span>
          {manage && <span><Button look="text" aria-label={`Change ${f.name}`} onClick={() => setOpen({ change: f })}>Change</Button>
            <Button look="text" aria-label={`Remove ${f.name}`} onClick={() => setOpen({ remove: f })}>Remove</Button></span>}
        </div>))}</Rows></section>))}
      {fees.some(forEveryone) && (
        <Section title="What every pupil pays this term">
          <table className="w-full text-left">
            <thead><tr className="text-sm text-muted">{["Class", "Day", "Boarding"].map((h) => <th key={h} className="py-1 font-medium">{h}</th>)}</tr></thead>
            <tbody>{store.classes.map((c) => (
              <tr key={c.id} className="border-t border-line"><td className="py-2">{classLabel(c)}</td>
                <td>{grouped(totalFor(fees, c.id, "DAY"))}</td><td>{grouped(totalFor(fees, c.id, "BOARDING"))}</td></tr>))}</tbody>
          </table>
          {!fees.every(forEveryone) && <Muted>Fees paid yearly, paid once or for new pupils only are on top of this.</Muted>}
        </Section>
      )}
      {open === "add" && <AddFee close={close} />}
      {open && open !== "add" && "change" in open && <ChangeFee fee={open.change} close={close} />}
      {open && open !== "add" && "remove" in open && (
        <Dialog title={`Remove ${open.remove.name}?`} close={close}>
          <Form label="Remove fee" look="bad" cancel={close} save={async () => { await store.removeFee(open.remove); say("Fee removed"); close(); }}>
            <p>{ugx(open.remove.amount)} comes off the balance of every pupil charged this fee{often(open.remove) === "ONCE" && " this term, and no one else will pay it"}. Payments already made stay, as credit if need be.</p>
          </Form>
        </Dialog>
      )}
    </Page>
  );
}

function amountOf(text: string) {
  const value = parseAmount(text);
  if (!value) throw new UserError("Enter an amount in whole shillings.");
  return value;
}
const Amount = ({ value, change }: { value: string; change: (v: string) => void }) => {
  const read = parseAmount(value);
  return <Field label="Amount (UGX)" kind="number" value={value} change={change} note={read ? ugx(read) : undefined} />;
};

/** How often a fee is paid, and by whom. */
function WhenPaid({ kind, newOnly, change }: { kind: Frequency; newOnly: boolean; change: (kind: Frequency, newOnly: boolean) => void }) {
  const { term } = useStore(), label = termLabel(term);
  const about: Record<Frequency, string> = {
    TERM: `Charged for ${label}, and copied with the other fees when the next term starts.`,
    EXTRA: `Charged for ${label} only, for something that comes up during the term.`,
    YEAR: `Charged once in ${term.year}. Pupils who join later in the year pay it when they join.`,
    ONCE: "Each pupil pays it once, even after changing class. Those who join later pay it when they join.",
  };
  return (
    <>
      {/* Pupils already here have mostly paid a once-only fee before the school started using this. */}
      <Pick label="How often it is paid" value={kind} options={optionsOf(FREQUENCY)} change={(v) => change(v as Frequency, v === "ONCE")} />
      <Muted>{about[kind]}</Muted>
      <Pick label="Who pays it" value={newOnly ? "new" : "all"} options={[["all", "All pupils"], ["new", "New pupils only"]]} change={(v) => change(kind, v === "new")} />
      {newOnly && <Muted>New means admitted since the last term ended. You can correct the date admitted on a pupil&apos;s page.</Muted>}
    </>
  );
}

function AddFee({ close }: { close: () => void }) {
  const store = useStore(), say = useSay(), [id] = useState(newId);
  const [name, setName] = useState(""), [amount, setAmount] = useState(""), [chosen, setChosen] = useState<string[]>([]), [residence, setResidence] = useState("");
  const [kind, setKind] = useState<Frequency>("TERM"), [newOnly, setNewOnly] = useState(false);
  return (
    <Dialog title="Add fee" close={close}>
      <Form label="Add fee" cancel={close} save={async () => {
        await store.addFee(id, store.term.id, name, amountOf(amount), chosen, (residence || null) as Residence | null, kind, newOnly);
        say("Fee added"); close();
      }}>
        <Field label="What it is for, such as Tuition" value={name} change={setName} />
        <Amount value={amount} change={setAmount} />
        <WhenPaid kind={kind} newOnly={newOnly} change={(k, n) => { setKind(k); setNewOnly(n); }} />
        <Pick label="Day or boarding" value={residence} change={setResidence} options={[["", "Day and boarding"], ...optionsOf(RESIDENCE)]} />
        <div role="group" aria-label="Classes that pay this amount" className="flex flex-col gap-2">
          <Muted>Classes that pay this amount</Muted>
          <div className="flex flex-wrap gap-2">
            <Chip on={!chosen.length} onClick={() => setChosen([])}>All classes</Chip>
            {store.classes.map((c) => <Chip key={c.id} on={chosen.includes(c.id)}
              onClick={() => setChosen((now) => (now.includes(c.id) ? now.filter((x) => x !== c.id) : [...now, c.id]))}>{classLabel(c)}</Chip>)}
          </div>
        </div>
      </Form>
    </Dialog>
  );
}

function ChangeFee({ fee, close }: { fee: FeeItem; close: () => void }) {
  const store = useStore(), say = useSay(), [name, setName] = useState(fee.name), [amount, setAmount] = useState(grouped(fee.amount));
  const [kind, setKind] = useState(often(fee)), [newOnly, setNewOnly] = useState(!!fee.newOnly);
  return (
    <Dialog title="Change fee" close={close}>
      <Form label="Save" cancel={close} save={async () => { await store.changeFee(fee, name, amountOf(amount), kind, newOnly); say("Fee changed"); close(); }}>
        <Field label="What it is for" value={name} change={setName} />
        <Amount value={amount} change={setAmount} />
        {startTerm(fee) === store.term.id && <WhenPaid kind={kind} newOnly={newOnly} change={(k, n) => { setKind(k); setNewOnly(n); }} />}
        <Muted>{kind === "ONCE" ? "Balances of pupils charged this term change to match. What was charged in earlier terms stays." : "The balance of every pupil charged this fee changes to match."}</Muted>
      </Form>
    </Dialog>
  );
}

/** A pupil's statement, with payments, discounts and receipts. */
export function FeesSection({ s }: { s: Student }) {
  const store = useStore(), [open, setOpen] = useState<"pay" | "discount" | Payment | null>(null), [receipt, setReceipt] = useState<string | null>(null);
  const close = () => setOpen(null), stop = useCallback(() => setReceipt(null), []);
  const charges = store.charges.filter((c) => c.studentId === s.id).sort((a, b) => a.createdAt - b.createdAt);
  const payments = store.all("Payment").filter((p) => p.studentId === s.id).sort((a, b) => a.createdAt - b.createdAt);
  const due = store.balances().get(s.id) ?? 0, printing = payments.find((p) => p.id === receipt);
  const term = (id: string) => { const t = store.get("Term", id); return t ? termLabel(t) : ""; };
  return (
    <Section title="Fees" action={<ShareButton disabled={!charges.length && !payments.length}
      table={() => feeStatement(s, store.className(s.classId), charges, payments, term, store.today())} />}>
      <p className="text-xl font-semibold">{balanceText(due)}</p>
      <div className="flex flex-wrap gap-2">
        {store.can("RECORD_PAYMENTS") && <Button onClick={() => setOpen("pay")}>Record payment</Button>}
        {store.can("MANAGE_FEES") && <Button look="outline" onClick={() => setOpen("discount")}>Give discount</Button>}
      </div>
      {!charges.length && <Muted>No fees are set for this pupil yet.</Muted>}
      {byFee(charges, (id) => store.get("FeeItem", id)?.name).map((c) => <p key={c.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{c.description}, {term(c.termId)}</span><span>{grouped(c.amount)}</span></p>)}
      {payments.length > 0 && <hr className="border-line" />}
      {payments.map((p) => {
        const voided = p.voidedAt !== null, struck = voided ? "line-through" : "";
        return (
          <div key={p.id} className="flex flex-wrap items-center gap-x-3">
            <div className="min-w-40 flex-1"><p className={struck}>{METHODS[p.method].label}, {prettyDate(p.paidOn)}</p>
              <Muted>{voided ? `${p.receiptNo}, voided: ${p.voidReason}` : p.receiptNo}</Muted></div>
            <span className={struck}>{grouped(-p.amount)}</span>
            <Button look="text" onClick={() => setReceipt(p.id)}>Receipt</Button>
            {!voided && store.can("VOID_PAYMENTS") && <Button look="text" onClick={() => setOpen(p)}>Void</Button>}
          </div>);
      })}
      {open === "pay" && <PayDialog s={s} close={close} />}
      {open === "discount" && <DiscountDialog s={s} close={close} />}
      {open && typeof open === "object" && <VoidDialog p={open} close={close} />}
      {printing && (
        <PrintView name={`Receipt ${printing.receiptNo}`} close={stop}
          draw={(c) => drawReceipt(c, store.school, s, store.className(s.classId), store.get("Term", printing.termId), printing, due, store.today())}>
          <Receipt school={store.school} student={s} className={store.className(s.classId)} term={store.get("Term", printing.termId)} payment={printing} due={due} today={store.today()} />
        </PrintView>
      )}
    </Section>
  );
}

function PayDialog({ s, close }: { s: Student; close: () => void }) {
  const store = useStore(), say = useSay(), [id] = useState(newId);
  const [amount, setAmount] = useState(""), [method, setMethod] = useState<PaymentMethod>("CASH"), [reference, setReference] = useState("");
  const [payer, setPayer] = useState(""), [date, setDate] = useState(store.today);
  const due = store.balances().get(s.id) ?? 0, paying = parseAmount(amount);
  return (
    <Dialog title={`Payment for ${fullName(s)}`} close={close}>
      <Form label="Save payment" cancel={close} save={async () => {
        const { payment: p, already } = await store.recordPayment(id, s, store.term.id, amountOf(amount), method, reference, payer, date);
        say(already ? `This was already saved as receipt ${p.receiptNo} for ${ugx(p.amount)}.` : `Saved receipt ${p.receiptNo}. ${balanceText(store.balances().get(s.id) ?? 0)}`);
        close();
      }}>
        <Amount value={amount} change={setAmount} />
        <Muted>{balanceText(due)}{paying ? <><br />After this payment: {ugx(Math.abs(due - paying))}{due < paying && " in credit"}</> : null}</Muted>
        <Two>
          <Pick label="Method" value={method} change={(v) => setMethod(v as PaymentMethod)} options={Object.entries(METHODS).map(([v, m]) => [v, m.label])} />
          <Field label="Date paid" kind="date" max={store.today()} value={date} change={setDate} />
        </Two>
        {METHODS[method].needsReference && <Field label="Reference number" value={reference} change={setReference} />}
        <Field label="Paid by (optional)" value={payer} change={setPayer} />
      </Form>
    </Dialog>
  );
}

function DiscountDialog({ s, close }: { s: Student; close: () => void }) {
  const store = useStore(), say = useSay(), [id] = useState(newId), [amount, setAmount] = useState(""), [reason, setReason] = useState("");
  return (
    <Dialog title={`Discount for ${fullName(s)}`} close={close}>
      <Form label="Give discount" cancel={close} save={async () => {
        await store.giveDiscount(id, s, store.term.id, amountOf(amount), reason);
        say("Discount saved"); close();
      }}>
        <Amount value={amount} change={setAmount} /><Field label="Reason" value={reason} change={setReason} />
      </Form>
    </Dialog>
  );
}

function VoidDialog({ p, close }: { p: Payment; close: () => void }) {
  const store = useStore(), say = useSay(), [reason, setReason] = useState("");
  return (
    <Dialog title={`Void receipt ${p.receiptNo}?`} close={close}>
      <Form label="Void payment" look="bad" cancel={close} save={async () => { await store.voidPayment(p, reason); say("Payment voided"); close(); }}>
        <p>{ugx(p.amount)} goes back onto the pupil&apos;s balance. This cannot be undone.</p>
        <Field label="Reason" value={reason} change={setReason} />
      </Form>
    </Dialog>
  );
}

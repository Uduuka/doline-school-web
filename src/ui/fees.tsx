"use client";
import { useCallback, useState } from "react";
import { classLabel, grouped, METHODS, parseAmount, prettyDate, RESIDENCE, termLabel, ugx } from "@/lib/domain";
import { newId, UserError } from "@/lib/school";
import { drawReceipt } from "@/lib/pdf";
import { feeBalances, feeStatement } from "@/lib/tables";
import type { Payment, PaymentMethod, Residence, Student } from "@/lib/types";
import { Button, Dialog, Empty, Field, Form, go, Muted, optionsOf, Page, Pick, Problem, rowLink, Rows, Section, Toggle, Two, useAct, useSay, useStore } from "./kit";
import { PrintView, Receipt } from "./print";
import { fullName, matches } from "./pupils";
import { ShareButton } from "./share";

export function FeesScreen({ path: [id] }: { path: string[] }) {
  const store = useStore(), student = id ? store.get("Student", id) : undefined;
  if (id === "term") return <TermFees />;
  if (student) return <Page title={fullName(student)} back="fees"><Muted>{store.className(student.classId)}  |  {student.admissionNo}</Muted><FeesSection s={student} /></Page>;
  return <FeesList />;
}

function FeesList() {
  const store = useStore(), due = store.balances();
  const [search, setSearch] = useState(""), [classId, setClassId] = useState(""), [owing, setOwing] = useState(false);
  const shown = store.students.filter((s) => {
    const d = due.get(s.id) ?? 0;
    // Someone who has left stays listed while money is still owed either way.
    return (s.status === "ACTIVE" || d !== 0) && (!classId || s.classId === classId) && (!owing || d > 0) && matches(s, search);
  });
  return (
    <Page title="Fees" actions={<>
      <ShareButton disabled={!shown.length} table={() => feeBalances(shown, store.className, store.all("Charge"), store.all("Payment"),
        [classId ? store.className(classId) : "All classes", owing && "owing only", search.trim() && `matching "${search.trim()}"`].filter(Boolean).join(", "), store.today())} />
      <Button look="outline" onClick={() => go("fees/term")}>Term fees</Button>
    </>}>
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
              <span className="text-sm text-muted">{store.className(s.classId)}  |  {s.admissionNo}</span></span>
            <span className="shrink-0">{d < 0 ? `Credit ${ugx(-d)}` : ugx(d)}</span>
          </a>);
      })}</Rows>}
    </Page>
  );
}

function TermFees() {
  const store = useStore(), say = useSay(), { busy, error, act } = useAct(), [adding, setAdding] = useState(false);
  const term = store.term, manage = store.can("MANAGE_FEES");
  const items = store.all("FeeItem").filter((f) => f.termId === term.id).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Page title={`Fees for ${termLabel(term)}`} back="fees" actions={manage && <Button onClick={() => setAdding(true)}>Add fee</Button>}>
      {!items.length && <Empty>No fees set for this term.</Empty>}
      <Problem>{error}</Problem>
      {items.length > 0 && <Rows>{items.map((f) => (
        <div key={f.id} className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1"><span className="block break-words">{f.name}</span>
            <span className="text-sm text-muted">{f.classId ? store.className(f.classId) : "All classes"}, {f.residence ? RESIDENCE[f.residence] : "Day and boarding"}</span></span>
          <span>{ugx(f.amount)}</span>
          {manage && <Button look="text" disabled={busy} aria-label={`Remove ${f.name}`} onClick={() => act(async () => { await store.deleteFeeItem(f); say("Fee removed"); })}>Remove</Button>}
        </div>))}</Rows>}
      {manage && items.length > 0 && (
        <Section title="Bill pupils">
          <p>Charges every active pupil the fees that apply to them. You can run it again for pupils who join later; nobody is charged twice.</p>
          <Form label={`Bill pupils for ${termLabel(term)}`} save={async () => {
            const n = await store.billTerm(term);
            say(n === 0 ? "Everyone is already billed." : n === 1 ? "1 charge added." : `${n} charges added.`);
          }} />
        </Section>
      )}
      {adding && <AddFee close={() => setAdding(false)} />}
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

function AddFee({ close }: { close: () => void }) {
  const store = useStore(), say = useSay(), [id] = useState(newId);
  const [name, setName] = useState(""), [amount, setAmount] = useState(""), [classId, setClassId] = useState(""), [residence, setResidence] = useState("");
  return (
    <Dialog title="Add fee" close={close}>
      <Form label="Add fee" cancel={close} save={async () => {
        await store.addFeeItem(id, store.term.id, name, amountOf(amount), classId || null, (residence || null) as Residence | null);
        say("Fee added"); close();
      }}>
        <Field label="What it is for" value={name} change={setName} />
        <Amount value={amount} change={setAmount} />
        <Pick label="Class" value={classId} change={setClassId} options={[["", "All classes"], ...store.classes.map((c): [string, string] => [c.id, classLabel(c)])]} />
        <Pick label="Pupils" value={residence} change={setResidence} options={[["", "Day and boarding"], ...optionsOf(RESIDENCE)]} />
      </Form>
    </Dialog>
  );
}

/** A pupil's statement, with payments, discounts and receipts. */
export function FeesSection({ s }: { s: Student }) {
  const store = useStore(), [open, setOpen] = useState<"pay" | "discount" | Payment | null>(null), [receipt, setReceipt] = useState<string | null>(null);
  const close = () => setOpen(null), stop = useCallback(() => setReceipt(null), []);
  const charges = store.all("Charge").filter((c) => c.studentId === s.id).sort((a, b) => a.createdAt - b.createdAt);
  const payments = store.all("Payment").filter((p) => p.studentId === s.id).sort((a, b) => a.createdAt - b.createdAt);
  const due = store.balances().get(s.id) ?? 0, printing = payments.find((p) => p.id === receipt);
  const term = (id: string) => { const t = store.get("Term", id); return t ? termLabel(t) : ""; };
  return (
    <Section title="Fees" action={<ShareButton disabled={!charges.length && !payments.length}
      table={() => feeStatement(s, store.className(s.classId), charges, payments, term, store.today())} />}>
      <p className="text-xl font-semibold">{due < 0 ? `In credit: ${ugx(-due)}` : `Balance: ${ugx(due)}`}</p>
      <div className="flex flex-wrap gap-2">
        {store.can("RECORD_PAYMENTS") && <Button onClick={() => setOpen("pay")}>Record payment</Button>}
        {store.can("MANAGE_FEES") && <Button look="outline" onClick={() => setOpen("discount")}>Give discount</Button>}
      </div>
      {!charges.length && <Muted>Not billed yet.</Muted>}
      {charges.map((c) => <p key={c.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{c.description}, {term(c.termId)}</span><span>{grouped(c.amount)}</span></p>)}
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
  return (
    <Dialog title={`Payment for ${fullName(s)}`} close={close}>
      <Form label="Save payment" cancel={close} save={async () => {
        const { payment: p, already } = await store.recordPayment(id, s, store.term.id, amountOf(amount), method, reference, payer, date);
        say(already ? `This was already saved as receipt ${p.receiptNo} for ${ugx(p.amount)}.` : `Saved receipt ${p.receiptNo}`);
        close();
      }}>
        <Amount value={amount} change={setAmount} />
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

"use client";
import { useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { METHODS, prettyDate, ranked, termLabel, ugx } from "@/lib/domain";
import type { ClassReport, ReportRow } from "@/lib/school";
import type { Payment, School, Student, Term } from "@/lib/types";
import type { Draw } from "@/lib/pdf";
import { Button, LockedContext } from "./kit";
import { SharePdf } from "./share";

/** Shows pages as they will print. `draw` makes the same pages as a PDF file to share. */
export function PrintView({ name, close, draw, children }: { name: string; close: () => void; draw: Draw; children: ReactNode }) {
  const locked = useContext(LockedContext);
  useEffect(() => {
    const before = document.title;
    // Browsers offer the page's title as the PDF's file name.
    document.title = name;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) close(); };
    addEventListener("keydown", key);
    return () => { document.title = before; removeEventListener("keydown", key); };
  }, [name, close]);
  return !locked && createPortal(
    <div className="print-root fixed inset-0 z-50 overflow-auto bg-[#dfe3e8]" role="dialog" aria-modal="true" aria-label={name}>
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-end gap-2 border-b border-line bg-white p-3">
        <Button look="text" onClick={close}>Close</Button>
        <SharePdf name={name} draw={draw} />
        <Button autoFocus onClick={() => window.print()}>Print</Button>
      </div>
      {children}
    </div>, document.body);
}

const Sheet = ({ children }: { children: ReactNode }) => (
  <article className="sheet mx-auto my-4 flex flex-col gap-4 p-[8mm] text-[10pt] leading-snug shadow">{children}</article>
);

const Head = ({ school, title }: { school: School; title: string }) => (
  <header className="text-center">
    <p className="text-[17pt] font-bold uppercase">{school.name}</p>
    {[school.address, [school.phone, school.email].filter(Boolean).join("  |  "), school.motto].filter(Boolean).map((line) => <p key={line}>{line}</p>)}
    <hr className="my-2 border-t-2 border-black" />
    <h1 className="text-[13pt] font-bold uppercase">{title}</h1>
  </header>
);
const Pair = ({ label, children }: { label: string; children: ReactNode }) => <p>{label} <b>{children}</b></p>;
const initials = (name: string) => name.split(" ").filter(Boolean).map((w) => w[0].toUpperCase()).join("");

export function ReportCard({ school, report, row, nextTerm, today }: { school: School; report: ClassReport; row: ReportRow; nextTerm?: Term; today: string }) {
  const { student: s, result: r } = row, columns = report.assessments, cell = "py-1 pr-2 text-left align-top";
  return (
    <Sheet>
      <Head school={school} title={`Pupil's report: ${termLabel(report.term)}`} />
      <div className="grid grid-cols-2 gap-1">
        <Pair label="Name:">{s.lastName} {s.firstName}</Pair><Pair label="Class:">{report.className}</Pair>
        <Pair label="Admission no:">{s.admissionNo}</Pair>
        {row.daysRecorded > 0 && <Pair label="Days attended:">{row.daysPresent} of {row.daysRecorded}</Pair>}
      </div>
      <table className="w-full border-collapse">
        <thead className="shade bg-[#e0e0e0]"><tr>
          <th className={cell + " pl-1"}>Subject</th>
          {columns.map((a) => <th key={a.id} className={cell}>{initials(a.name)} /{a.maxMark}</th>)}
          <th className={cell}>Mark</th><th className={cell}>Grade</th><th className={cell}>Remark</th>
        </tr></thead>
        <tbody>{r.subjects.map((x) => (
          <tr key={x.subject.id} className="border-b border-[#999]">
            <td className={cell + " pl-1"}>{x.subject.name}</td>
            {columns.map((a) => <td key={a.id} className={cell}>{x.scores[a.id] ?? "-"}</td>)}
            <td className={cell + " font-bold"}>{x.finalMark ?? "-"}</td><td className={cell + " font-bold"}>{x.grade?.label ?? "-"}</td>
            <td className={cell}>{x.grade?.remark}</td>
          </tr>))}</tbody>
      </table>
      {ranked(report.section) && (r.total === null
        ? <p>Results incomplete: a mark is missing, so no aggregate or position is given.</p>
        : <div className="flex flex-wrap gap-x-6 gap-y-1">
            <Pair label="Total:">{r.total}</Pair><Pair label="Average:">{r.average}%</Pair>
            {r.aggregate !== null && <Pair label="Aggregate:">{r.aggregate}</Pair>}
            {r.division !== null && <Pair label="Division:">{r.division}</Pair>}
            {school.showPositions && <Pair label="Position:">{r.position} of {r.classSize}</Pair>}
          </div>)}
      {[["Class teacher's comment", row.comment.classTeacher], ["Headteacher's comment", row.comment.headteacher]].map(([title, text]) => (
        <div key={title}>
          <p className="font-bold">{title}</p>
          <p className={`min-h-6 break-words ${text ? "" : "border-b border-black"}`}>{text}</p>
          <p className="mt-3">Signature: ______________________</p>
        </div>))}
      {nextTerm && <p className="font-bold">Next term begins: {prettyDate(nextTerm.startDate)}</p>}
      <p className="text-[8pt]">{columns.map((a) => `${initials(a.name)}: ${a.name}, counts ${a.weight}%`).join("; ")}</p>
      <p className="text-[8pt]">Printed {prettyDate(today)} with Doline School. Not valid without the school&apos;s stamp.</p>
    </Sheet>
  );
}

/** `due` is the pupil's balance now, not at the time of an older payment. */
export function Receipt({ school, student, className, term, payment: p, due, today }: {
  school: School; student: Student; className: string; term?: Term; payment: Payment; due: number; today: string;
}) {
  const rows = [
    ["Receipt no:", p.receiptNo], ["Date:", prettyDate(p.paidOn)], ["Pupil:", `${student.lastName} ${student.firstName} (${student.admissionNo})`],
    ["Class:", className], ["Term:", term ? termLabel(term) : ""], ["Paid by:", p.payer],
    ["Method:", [METHODS[p.method].label, p.reference].filter(Boolean).join(", ref ")],
  ].filter(([, value]) => value);
  return (
    <Sheet>
      <Head school={school} title={p.voidedAt === null ? "Fees receipt" : "Fees receipt (voided)"} />
      {rows.map(([label, value]) => <Pair key={label} label={label}>{value}</Pair>)}
      <p className="shade flex justify-between bg-[#e0e0e0] p-2 text-[13pt] font-bold"><span>Amount received</span><span>{ugx(p.amount)}</span></p>
      <p>{due > 0 ? `Balance as at ${prettyDate(today)}: ${ugx(due)}` : due < 0 ? `In credit as at ${prettyDate(today)}: ${ugx(-due)}` : `Fees fully paid as at ${prettyDate(today)}`}</p>
      {p.voidedAt !== null && <p className="font-bold">Voided: {p.voidReason}</p>}
      <p className="mt-4 flex flex-wrap justify-between gap-4"><span>Received by: {p.receivedBy}</span><span>Signature: ______________________</span></p>
    </Sheet>
  );
}

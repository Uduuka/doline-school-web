"use client";
import { useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { countedIn, initials, METHODS, outOf, prettyDate, termLabel, totalIn, totalLabel, ugx } from "@/lib/domain";
import type { ClassReport, ReportRow } from "@/lib/school";
import type { Payment, School, Student, Term } from "@/lib/types";
import { aboutPupil, incomplete, type Draw } from "@/lib/pdf";
import { Button, LockedContext } from "./kit";
import { Picture } from "./picture";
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

const Head = ({ school, title, badge, photo }: { school: School; title: string; badge?: string; photo?: string }) => (
  <header className="text-center">
    <div className={badge || photo ? "relative min-h-[70pt] px-[78pt]" : ""}>
      {badge && <Picture data={badge} alt="School badge" className="absolute top-0 left-0 size-[70pt]" />}
      {photo && <Picture data={photo} alt="Photo of the pupil" className="absolute top-0 right-0 size-[70pt]" />}
      <p className="text-[17pt] font-bold break-words uppercase">{school.name}</p>
      {[school.address, [school.phone, school.email].filter(Boolean).join("  |  "), school.motto].filter(Boolean).map((line) => <p key={line} className="break-words">{line}</p>)}
    </div>
    <hr className="my-2 border-t-2 border-black" />
    <h1 className="text-[13pt] font-bold uppercase">{title}</h1>
  </header>
);
const Pair = ({ label, children }: { label: string; children: ReactNode }) => <p>{label} <b>{children}</b></p>;

export function ReportCard({ school, report, row, nextTerm, today }: { school: School; report: ClassReport; row: ReportRow; nextTerm?: Term; today: string }) {
  const { result: r } = row, columns = report.assessments, counted = countedIn(r).length, cell = "py-1 pr-2 text-left align-top";
  return (
    <Sheet>
      <Head school={school} title={`Pupil's report: ${termLabel(report.term)}`} badge={school.badge} photo={row.student.photo} />
      <div className="grid grid-cols-2 gap-1">{aboutPupil(school, report, row).map(([label, value]) => <Pair key={label} label={label}>{value}</Pair>)}</div>
      <table className="w-full border-collapse max-sm:text-[8pt]">
        <thead className="shade bg-[#e0e0e0]"><tr>
          <th className={cell + " pl-1"}>Subject</th>
          {columns.map((a) => <th key={a.id} className={cell}>{initials(a.name)} /{a.maxMark}</th>)}
          <th className={cell}>Mark</th><th className={cell}>Grade</th>
        </tr></thead>
        <tbody>{r.subjects.map((x) => (
          <tr key={x.subject.id} className="border-b border-[#999]">
            <td className={cell + " pl-1"}>{x.subject.name}</td>
            {columns.map((a) => <td key={a.id} className={cell}>{x.scores[a.id] ?? "-"}</td>)}
            <td className={cell + " font-bold"}>{x.finalMark ?? "-"}</td><td className={cell + " font-bold"}>{x.grade?.label ?? "-"}</td>
          </tr>))}</tbody>
        {counted > 0 && <tfoot className="shade bg-[#f0f0f0] font-bold"><tr>
          <td className={cell + " pl-1"}>{totalLabel(r)}</td>
          {columns.map((a) => <td key={a.id} className={cell}>{outOf(totalIn(r, a.id), a.maxMark * counted)}</td>)}
          <td className={cell}>{outOf(r.total, 100 * counted)}</td><td className={cell} />
        </tr></tfoot>}
      </table>
      {counted > 0 && (r.total === null
        ? <p>{incomplete(school, report)}</p>
        : <div className="flex flex-wrap gap-x-6 gap-y-1">
            <Pair label="Average:">{r.average}%</Pair>
            {r.aggregate !== null && <Pair label="Aggregate:">{r.aggregate}</Pair>}
            {r.division !== null && <Pair label="Division:">{r.division}</Pair>}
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

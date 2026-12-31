// The rows as the phone and computer apps store them (doline-school's data/Entities.kt). Those apps
// must be able to read every row written here, so keep names, enum values and required fields the same.

export type Role = "DIRECTOR" | "HEADTEACHER" | "DEPUTY" | "DOS" | "BURSAR" | "TEACHER" | "SECRETARY";
export type Section = "NURSERY" | "LOWER_PRIMARY" | "UPPER_PRIMARY";
export type Level = "BABY" | "MIDDLE" | "TOP" | "P1" | "P2" | "P3" | "P4" | "P5" | "P6" | "P7";
export type AttendanceStatus = "PRESENT" | "LATE" | "ABSENT" | "EXCUSED";
export type Residence = "DAY" | "BOARDING";
export type StudentStatus = "ACTIVE" | "LEFT" | "COMPLETED";
export type PaymentMethod = "CASH" | "BANK" | "MTN" | "AIRTEL" | "SCHOOLPAY";
export type Scale = "PRIMARY" | "NURSERY";

type Base = { id: string; updatedAt: number };
type Row = Base & { deleted: boolean };

export type School = Base & {
  name: string; motto: string; address: string; phone: string; email: string; showPositions: boolean;
  /** A small JPEG in base64, or empty. Missing from schools last saved before app 1.5.0. */
  badge?: string;
  divisionOneMax: number; divisionTwoMax: number; divisionThreeMax: number; divisionFourMax: number;
};
export type Staff = Row & { name: string; phone: string; role: Role; pinHash: string; active: boolean };
export type TeachingAssignment = Row & { staffId: string; classId: string; subjectId: string };
export type Term = Row & { year: number; number: number; startDate: string; endDate: string; current: boolean };
export type SchoolClass = Row & { level: Level; stream: string; classTeacherId: string | null };
export type Subject = Row & { name: string; code: string; section: Section; counted: boolean; sortOrder: number };
export type GradeBand = Row & { scale: Scale; label: string; minMark: number; points: number; remark: string };
export type Student = Row & {
  admissionNo: string; firstName: string; lastName: string; gender: "FEMALE" | "MALE"; dateOfBirth: string | null;
  classId: string; residence: Residence; lin: string; status: StudentStatus; guardianName: string; guardianPhone: string;
  guardianRelation: string; notes: string; admittedOn: string; consentAt: number;
  /** A small JPEG in base64. Rows from before 1.6.0 lack it. */
  photo?: string;
};
export type Attendance = Row & { studentId: string; classId: string; date: string; status: AttendanceStatus; takenBy: string };
/** One is `deleted` when the school does not take that set in the term. Its marks are kept, for when it is chosen again. */
export type Assessment = Row & { termId: string; name: string; maxMark: number; weight: number; sortOrder: number; locked: boolean };
export type Mark = Row & {
  assessmentId: string; studentId: string; subjectId: string; classId: string; score: number; enteredBy: string;
};
export type ReportComment = Base & { classTeacher: string; headteacher: string };
export type Frequency = "TERM" | "EXTRA" | "YEAR" | "ONCE";
export type FeeItem = Row & {
  termId: string; name: string; amount: number; classId: string | null; residence: Residence | null;
  /** Missing on fees from before version 1.4.0, which are paid every term by all pupils. */
  frequency?: Frequency; newOnly?: boolean;
  /** Holds the term in place of termId, which is then empty; see startingIn in lib/fees.ts. */
  sinceTermId?: string | null;
};
export type Charge = Row & {
  studentId: string; termId: string; feeItemId: string | null; description: string; amount: number; createdBy: string; createdAt: number;
};
export type Payment = Base & {
  receiptNo: string; studentId: string; termId: string; amount: number; method: PaymentMethod; reference: string; payer: string;
  paidOn: string; receivedBy: string; voidedAt: number | null; voidReason: string; createdAt: number;
};
export type LogEntry = { id: string; at: number; staffName: string; action: string };

export type Tables = {
  School: School; Staff: Staff; Term: Term; SchoolClass: SchoolClass; Subject: Subject; GradeBand: GradeBand;
  TeachingAssignment: TeachingAssignment; Assessment: Assessment; Student: Student; Attendance: Attendance; Mark: Mark;
  ReportComment: ReportComment; FeeItem: FeeItem; Charge: Charge; Payment: Payment; LogEntry: LogEntry;
};
export type Kind = keyof Tables;

/** In the order they are sent: a row goes after the rows the server checks it against. */
export const KINDS: Kind[] = [
  "School", "Staff", "Term", "SchoolClass", "Subject", "GradeBand", "TeachingAssignment", "Assessment", "Student",
  "Attendance", "Mark", "ReportComment", "FeeItem", "Charge", "Payment", "LogEntry",
];

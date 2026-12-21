// ============================================================
// Where each record behind a number opens (spec 10.5: every number opens
// exactly the records it counts). Client-safe. The target page does its own
// access check; a link is never the check.
// ============================================================

import type { Ref } from "./scorecard";

/** "<rowId>@<what>" → rowId (expectations with no row of their own, scorecard-data.ts). */
export const rowIdOf = (id: string) => id.split("@")[0];

/** Types with no page of their own under their id: /hr-ops/open finds the exact record (A5). */
const RESOLVED = new Set(["RecStageEvent", "RecManagementClock", "RecBenchRole", "RecBenchEntry", "JourneyTask", "ExitInterview", "HrPayrollRun", "HrKraDocument", "HrTaskExclusion", "HrTaskExtension", "HrChecklistInstance", "LeaveRequest"]);
/** Kept by hand on the records page: opened filtered to exactly that record. */
const RECORDS = new Set(["HrStatutoryFiling", "HrStatutoryNotice", "HrPayrollCorrection", "HrGrievance"]);

export function refLink(ref: Ref): string | null {
  const id = rowIdOf(ref.id);
  if (RECORDS.has(ref.type)) return `/hr-ops/records?ids=${encodeURIComponent(id)}`;
  if (RESOLVED.has(ref.type)) return `/hr-ops/open?type=${ref.type}&id=${encodeURIComponent(id)}`;
  switch (ref.type) {
    case "HrTask":
      return `/hr-ops/tasks/${id}`;
    case "RecRequisition":
      return `/hr-ops/recruitment/${id}`;
    case "HrEodReport":
      return `/hr-ops/eod/${id}`;
    case "HrHireReview":
      return `/hr-ops/reviews?review=${id}`;
    case "Employee":
      return `/people/${id}`;
    case "KraScorecard":
      return `/performance/kra/${id}`;
    case "HrIntegrityFlag":
      return `/hr-ops/integrity?flag=${id}`;
    default:
      return null;
  }
}

/** Several records of one kind kept on the records page, as one filtered list (A5). */
export function recordsListLink(ids: readonly string[]): string {
  return `/hr-ops/records?ids=${ids.map((x) => encodeURIComponent(rowIdOf(x))).join(",")}`;
}

export const REF_TYPE_LABEL: Record<string, string> = {
  HrTask: "Task",
  RecRequisition: "Requisition",
  RecManagementClock: "Management clock",
  RecStageEvent: "Hiring history",
  RecBenchRole: "Bench role",
  RecBenchEntry: "Bench entry",
  HrEodReport: "End-of-day report",
  HrChecklistInstance: "Checklist item",
  HrHireReview: "Review",
  Employee: "Employee",
  KraScorecard: "KRA scorecard",
  HrKraDocument: "KRA document",
  JourneyTask: "Onboarding task",
  ExitInterview: "Exit interview",
  HrStatutoryFiling: "Statutory filing",
  HrStatutoryNotice: "Statutory notice",
  HrPayrollRun: "Payroll run",
  HrPayrollCorrection: "Payroll correction",
  HrGrievance: "Grievance",
  LeaveRequest: "Leave",
  HrTaskExclusion: "Confirmed dependency",
  HrTaskExtension: "Extension",
  HrScoreDispute: "Dispute",
  HrIntegrityFlag: "Integrity flag",
  HrExitDetail: "Exit type",
  HrEmployeeProbation: "Probation",
};

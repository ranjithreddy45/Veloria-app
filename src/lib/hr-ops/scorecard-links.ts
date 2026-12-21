// ============================================================
// Where each record behind a number opens (spec 10.5: every number opens
// exactly the records it counts). Client-safe. The target page does its own
// access check; a link is never the check.
// ============================================================

import type { Ref } from "./scorecard";

/** "<rowId>@<what>" → rowId (expectations with no row of their own, scorecard-data.ts). */
export const rowIdOf = (id: string) => id.split("@")[0];

export function refLink(ref: Ref): string | null {
  const id = rowIdOf(ref.id);
  switch (ref.type) {
    case "HrTask":
      return `/hr-ops/tasks/${id}`;
    case "RecRequisition":
      return `/hr-ops/recruitment/${id}`;
    case "HrEodReport":
      return `/hr-ops/eod/${id}`;
    case "HrChecklistInstance":
      return "/hr-ops/checklists";
    case "HrHireReview":
      return `/hr-ops/reviews?review=${id}`;
    case "Employee":
      return `/people/${id}`;
    case "KraScorecard":
      return `/performance/kra/${id}`;
    case "HrStatutoryFiling":
    case "HrStatutoryNotice":
    case "HrPayrollCorrection":
    case "HrGrievance":
      return `/hr-ops/records#${ref.type}`;
    case "HrIntegrityFlag":
      return `/hr-ops/integrity?flag=${id}`;
    default:
      return null;
  }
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
};

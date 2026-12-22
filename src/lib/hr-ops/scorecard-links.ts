// ============================================================
// Where each record behind a number opens (spec 10.5: every number opens
// exactly the records it counts). Client-safe. The target page does its own
// access check; a link is never the check. A link into a CRM page (/people,
// /performance, /recruitment) is built only when the viewer's CRM permissions
// open it (pass `crm`); otherwise the record shows as plain text.
// ============================================================

import { claimsAllow, type ClaimsSession } from "@/lib/permission-claims";
import { routePermission, type Permission } from "@/lib/permissions";
import type { AttentionAction } from "./dashboards";
import type { Ref } from "./scorecard";

/** CRM pages HR-ops links into, one per route permission they need (the same lookup middleware uses). */
const CRM_TARGETS = ["/people/x", "/people/attendance/regularizations", "/performance/kra/x", "/recruitment/candidates/x", "/recruitment/jobs/x"];
const CRM_PERMS: Permission[] = Array.from(new Set(CRM_TARGETS.map(routePermission).filter((p): p is Permission => !!p)));

/**
 * Which of those CRM permissions the viewer holds, under the same
 * override-aware rule middleware applies. Plain data, so a server page can
 * pass it to a client component.
 */
export interface CrmAccess {
  perms: string[];
}

/** Build it from the session (`await auth()`). */
export function crmAccessFrom(session: ClaimsSession): CrmAccess {
  const user = session?.user;
  return { perms: CRM_PERMS.filter((p) => claimsAllow(user?.role, user, p)) };
}

/** May the viewer open this app path? A path with no route permission (every /hr-ops page) is always open here; the page checks its own access. */
export function canOpenHref(href: string, crm: CrmAccess): boolean {
  if (!href.startsWith("/") || href.startsWith("//")) return true;
  const end = href.search(/[?#]/);
  const need = routePermission(end === -1 ? href : href.slice(0, end));
  return !need || crm.perms.includes(need);
}

/** "<rowId>@<what>" → rowId (expectations with no row of their own, scorecard-data.ts). */
export const rowIdOf = (id: string) => id.split("@")[0];

/** Types with no page of their own under their id: /hr-ops/open finds the exact record (A5). */
const RESOLVED = new Set([
  "RecStageEvent", "RecManagementClock", "RecBenchRole", "RecBenchEntry", "JourneyTask", "ExitInterview", "HrPayrollRun", "HrKraDocument", "HrTaskExclusion", "HrTaskExtension", "HrChecklistInstance", "LeaveRequest",
  // Phase 6 drill-downs.
  "RecDelayFlag", "RecApplication", "RecInterview", "RecApproval", "RecConflict", "HrScorecardSnapshot", "HrExitDetail", "HrEmployeeProbation", "HrNewHireFeedback",
]);
/** Kept by hand on the records page: opened filtered to exactly that record. */
const RECORDS = new Set(["HrStatutoryFiling", "HrStatutoryNotice", "HrPayrollCorrection", "HrGrievance"]);

/**
 * Where a record opens. With `crm`, a CRM page the viewer can't open gives
 * null (show the label as plain text). Without it, the link is built as
 * before: callers that know the viewer should pass it.
 */
export function refLink(ref: Ref, crm?: CrmAccess): string | null {
  const href = rawRefLink(ref);
  return href && crm && !canOpenHref(href, crm) ? null : href;
}

function rawRefLink(ref: Ref): string | null {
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
    // Phase 6 drill-downs.
    case "RecCandidate":
      return `/recruitment/candidates/${id}`;
    case "Regularization":
      return "/people/attendance/regularizations";
    case "HrRecruitmentCost":
      return `/hr-ops/recruitment/costs?id=${encodeURIComponent(id)}`;
    case "EodDue": {
      // "<employeeId>|<dayKey>": a report that was due and has no row; the day's list shows who wrote one.
      const day = ref.id.split("|")[1] ?? "";
      return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `/hr-ops/eod?day=${day}` : "/hr-ops/eod";
    }
    default:
      return null;
  }
}

/**
 * Where an attention action opens (A4, D184): the page that holds the
 * server-checked action for the item's main record. Null = no such page, and
 * the button is not shown.
 */
export function attentionActionHref(a: AttentionAction, main: Ref | undefined, crm?: CrmAccess): string | null {
  if (!main) return null;
  if (a === "APPROVE") {
    switch (main.type) {
      case "HrTask":
      case "HrTaskExtension":
        return "/hr-ops/approvals";
      case "HrChecklistInstance":
        return "/hr-ops/checklists";
      case "RecApproval":
      case "RecRequisition":
      case "RecConflict":
        return "/hr-ops/recruitment/approvals";
      case "HrExitDetail":
      case "HrStatutoryFiling":
        return "/hr-ops/records";
      default:
        return null;
    }
  }
  // Comment and reassign are on the task page only.
  if (a === "COMMENT" || a === "REASSIGN") return main.type === "HrTask" ? refLink(main, crm) : null;
  return refLink(main, crm);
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
  // Phase 6
  RecDelayFlag: "Hiring delay",
  RecApplication: "Application",
  RecInterview: "Interview",
  RecApproval: "Hiring approval",
  RecConflict: "Possible conflict",
  RecCandidate: "Candidate",
  HrScorecardSnapshot: "Scorecard",
  HrNewHireFeedback: "New employee's feedback",
  HrRecruitmentCost: "Recruitment cost",
  Regularization: "Attendance correction",
  EodDue: "End-of-day report (missing)",
};

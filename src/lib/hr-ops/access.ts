// ============================================================
// HR-ops access rules — pure. The server builds a Viewer (grants + who the
// person manages) and every HR-ops page, action, export and link asks these
// functions; hiding a button is never the check (spec 2.1).
// Roles, not names: nothing here knows who anyone is.
// ============================================================

import type { Actor } from "./task-machine";

export const HR_OPS_ROLES = [
  "CEO",
  "MANAGEMENT",
  "HR_HEAD",
  "HR_EXECUTIVE",
  "RECRUITER",
  "DEPARTMENT_HEAD",
  "AUDITOR",
  "VERIFIER",
  "POSH_COMMITTEE",
  "FINANCE",
  "EVENT_OPERATIONS",
] as const;
export type HrOpsRole = (typeof HR_OPS_ROLES)[number];

export const HR_OPS_ROLE_LABEL: Record<HrOpsRole, string> = {
  CEO: "CEO / Founder",
  MANAGEMENT: "Management",
  HR_HEAD: "HR Head",
  HR_EXECUTIVE: "HR Executive",
  RECRUITER: "Recruiter",
  DEPARTMENT_HEAD: "Department Head",
  AUDITOR: "Auditor (read-only)",
  VERIFIER: "Verifier",
  POSH_COMMITTEE: "POSH Internal Committee",
  FINANCE: "Finance (prepares payments)",
  EVENT_OPERATIONS: "Event Operations (confirms vendor work)",
};

export interface Grant {
  role: HrOpsRole;
  /** null = every company. */
  legalEntityId: string | null;
  departmentId: string | null;
  location: string | null;
}

export interface Viewer {
  userId: string;
  /** The viewer's own Employee id, if their login is linked to one. */
  employeeId: string | null;
  grants: Grant[];
  /** Holds the CRM's SUPER_ADMIN role. */
  isSuperAdmin: boolean;
  /**
   * True while nobody holds an unscoped CEO or Management grant. Only then may a
   * Super Admin administer HR-ops — to make the first grants. Afterwards the
   * Super Admin role gives no HR-ops power (an HR person who is also a Super
   * Admin can't grant themselves Management or switch on auto-verify).
   */
  bootstrapOpen: boolean;
  /** Employee ids that report to the viewer, directly or indirectly. */
  managedEmployeeIds: ReadonlySet<string>;
}

export interface Scope {
  legalEntityId: string;
  departmentId?: string | null;
  location?: string | null;
}

export function grantCovers(g: Grant, scope: Scope): boolean {
  return (
    (g.legalEntityId == null || g.legalEntityId === scope.legalEntityId) &&
    (g.departmentId == null || g.departmentId === (scope.departmentId ?? null)) &&
    (g.location == null || g.location === (scope.location ?? null))
  );
}

/** Does the viewer hold any of these roles for this scope? Without a scope: anywhere, unscoped grants only. */
export function holds(v: Viewer, roles: readonly HrOpsRole[], scope?: Scope): boolean {
  return v.grants.some((g) => roles.includes(g.role) && (scope ? grantCovers(g, scope) : g.legalEntityId == null && g.departmentId == null && g.location == null));
}

/** Holds the role anywhere (any scope) — for showing a menu, never for a record check. */
export function holdsAnywhere(v: Viewer, roles: readonly HrOpsRole[]): boolean {
  return v.grants.some((g) => roles.includes(g.role));
}

const MANAGEMENT_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT"];
const ASSIGNER_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD"];
const READ_ALL_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "VERIFIER", "AUDITOR"];

/** May this viewer change HR-ops flags, settings, grants, calendars and categories? */
export function canAdministerHrOps(v: Viewer): boolean {
  return holds(v, MANAGEMENT_ROLES) || (v.isSuperAdmin && v.bootstrapOpen);
}

/** May this viewer assign tasks in this scope? */
export function canAssignTasks(v: Viewer, scope: Scope): boolean {
  return holds(v, ASSIGNER_ROLES, scope);
}

export interface TaskRef extends Scope {
  assigneeEmployeeId: string;
  assignedById: string;
}

export interface TaskAccess {
  canView: boolean;
  /** Flags for the transition rules (task-machine). An auditor gets none. */
  actor: Actor;
  isAuditorOnly: boolean;
  /** May comment, attach evidence, request an extension. */
  canWork: boolean;
}

export function taskAccess(v: Viewer, t: TaskRef): TaskAccess {
  const isAssignee = v.employeeId != null && v.employeeId === t.assigneeEmployeeId;
  const isAssigner = v.userId === t.assignedById;
  const isManagement = holds(v, MANAGEMENT_ROLES, t);
  // The verifier can never be the assignee (spec 3.2) — the transition rules check it too.
  // This is the Verifier grant only. The task actions replace it with mayVerifyTask()
  // (task-verifier.ts, D189), which adds management while no Verifier is named.
  const isVerifier = holds(v, ["VERIFIER"], t) && !isAssignee;
  const managesAssignee = v.managedEmployeeIds.has(t.assigneeEmployeeId);
  const readAll = holds(v, READ_ALL_ROLES, t);
  const canView = isAssignee || isAssigner || managesAssignee || readAll;
  const isAuditorOnly = canView && !isAssignee && !isAssigner && !isManagement && !isVerifier && !managesAssignee && holds(v, ["AUDITOR"], t) && !holds(v, ["HR_HEAD"], t);
  return {
    canView,
    actor: { isAssignee, isAssigner, isManagement, isVerifier },
    isAuditorOnly,
    canWork: isAssignee || isAssigner || isManagement || isVerifier,
  };
}

/** A record owned by one employee in one company: a checklist item or an end-of-day report. */
export interface OwnedRef {
  ownerEmployeeId: string;
  legalEntityId: string;
}

export interface OwnedAccess {
  canView: boolean;
  isOwner: boolean;
  /** May confirm or reject a completion — never the owner (spec 3.2). */
  canVerify: boolean;
  isManagement: boolean;
}

/** Checklist items and end-of-day reports: the owner, their managers, and the read-all roles for the company. */
export function ownedAccess(v: Viewer, r: OwnedRef): OwnedAccess {
  const scope = { legalEntityId: r.legalEntityId };
  const isOwner = v.employeeId != null && v.employeeId === r.ownerEmployeeId;
  const isManagement = holds(v, MANAGEMENT_ROLES, scope);
  return {
    canView: isOwner || v.managedEmployeeIds.has(r.ownerEmployeeId) || holds(v, READ_ALL_ROLES, scope),
    isOwner,
    canVerify: !isOwner && holds(v, ["VERIFIER", ...MANAGEMENT_ROLES], scope),
    isManagement,
  };
}

/** Companies whose owned records this viewer may read in full ("all" for an unscoped read role). */
export function readableCompanies(v: Viewer): "all" | string[] {
  const g = v.grants.filter((x) => READ_ALL_ROLES.includes(x.role) && x.departmentId == null && x.location == null);
  if (g.some((x) => x.legalEntityId == null)) return "all";
  return Array.from(new Set(g.map((x) => x.legalEntityId!)));
}

/** Everyone who reports to `managerId`, directly or indirectly (cycle-safe). */
export function reportsOf(employees: { id: string; reportingManagerId: string | null }[], managerId: string): Set<string> {
  const byManager = new Map<string, string[]>();
  for (const e of employees) {
    if (!e.reportingManagerId) continue;
    const list = byManager.get(e.reportingManagerId) ?? [];
    list.push(e.id);
    byManager.set(e.reportingManagerId, list);
  }
  const out = new Set<string>();
  const queue = [...(byManager.get(managerId) ?? [])];
  while (queue.length) {
    const id = queue.shift()!;
    if (out.has(id) || id === managerId) continue;
    out.add(id);
    queue.push(...(byManager.get(id) ?? []));
  }
  return out;
}

// ------------------------------------------------------------
// Recruitment (Phase 4)
// ------------------------------------------------------------
/** Roles that run hiring for a company: move candidates, own requisitions. */
export const RECRUIT_WORK_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE", "RECRUITER"];
const RECRUIT_READ_ROLES: HrOpsRole[] = [...RECRUIT_WORK_ROLES, "AUDITOR", "VERIFIER", "DEPARTMENT_HEAD"];

export interface RequisitionRef {
  legalEntityId: string;
  ownerUserId: string;
  raisedById: string;
  /** The position's department (the opening's free-text department matched to a Department, M2). A department-scoped grant needs it (S-7). */
  departmentId?: string | null;
}

export interface RequisitionAccess {
  canView: boolean;
  /** Owner or a hiring role for the company: steps, candidates, delay reasons. */
  canWork: boolean;
  /** Approve or decline, hold, resume, cancel. */
  isManagement: boolean;
  isOwner: boolean;
}

export function requisitionAccess(v: Viewer, r: RequisitionRef): RequisitionAccess {
  // The department is part of the scope, so a Department Head's grant (which names one) matches its own department's requisitions only (S-7).
  const scope = { legalEntityId: r.legalEntityId, departmentId: r.departmentId ?? null };
  const isOwner = v.userId === r.ownerUserId;
  const isManagement = holds(v, MANAGEMENT_ROLES, scope);
  const canWork = isOwner || holds(v, RECRUIT_WORK_ROLES, scope);
  return { canView: canWork || v.userId === r.raisedById || holds(v, RECRUIT_READ_ROLES, scope), canWork, isManagement, isOwner };
}

/** May raise a requisition for this company and department (hiring roles; department heads for their own department — S-7). */
export function canRaiseRequisition(v: Viewer, legalEntityId: string, departmentId: string | null = null): boolean {
  return holds(v, [...RECRUIT_WORK_ROLES, "DEPARTMENT_HEAD"], { legalEntityId, departmentId });
}

/** Companies where the viewer holds a department-scoped read grant (a Department Head's): their requisitions are listed, then checked one by one (S-7). */
export function departmentScopedRecruitCompanies(v: Viewer): "all" | string[] {
  const g = v.grants.filter((x) => RECRUIT_READ_ROLES.includes(x.role) && x.departmentId != null);
  if (g.some((x) => x.legalEntityId == null)) return "all";
  return Array.from(new Set(g.map((x) => x.legalEntityId!)));
}

/** Companies whose requisitions this viewer may list ("all" for an unscoped read role). */
export function recruitCompanies(v: Viewer): "all" | string[] {
  const g = v.grants.filter((x) => RECRUIT_READ_ROLES.includes(x.role) && x.departmentId == null && x.location == null);
  if (g.some((x) => x.legalEntityId == null)) return "all";
  return Array.from(new Set(g.map((x) => x.legalEntityId!)));
}


/**
 * May this viewer read candidate records (HR panel, bench) for this company?
 * A company-wide grant of a hiring or read role — a department-scoped grant
 * doesn't open other departments' candidates (D75). The CRM's own recruit:read
 * role (single-company ATS) is checked by the caller.
 */
export function canReadCandidates(v: Viewer, legalEntityId: string): boolean {
  return holds(v, RECRUIT_READ_ROLES, { legalEntityId });
}

/**
 * Spec 2.1: salaries need their own permission. An offer's pay is shown to
 * management and the HR head for the company, to the CRM's payroll permission,
 * and to people taking part in that offer (who drafted it, asked for or decides
 * its approvals) — not to every recruitment reader (D75).
 */
export function canSeeOfferPay(v: Viewer, legalEntityId: string | null, p: { crmPayroll: boolean; involved: boolean }): boolean {
  if (p.crmPayroll || p.involved) return true;
  return legalEntityId ? holds(v, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId }) : holds(v, ["CEO", "MANAGEMENT", "HR_HEAD"]);
}

// ------------------------------------------------------------
// Quality of hire, scorecard, integrity (Phase 5)
// ------------------------------------------------------------
const P5_MGMT: HrOpsRole[] = ["CEO", "MANAGEMENT"];

export interface ScorecardRef {
  subjectEmployeeId: string;
  subjectUserId: string | null;
  /** The subject's own company. */
  legalEntityId: string;
  /** Every company the scorecard covers (the HR Head grant's). Defaults to the subject's own company. */
  companies?: string[];
}

export interface ScorecardAccess {
  canView: boolean;
  isSubject: boolean;
  /** Decides disputes, recalculates, sees the shadow rating — never on their own scorecard. */
  isManagement: boolean;
  /** Sees what a shadow month's rating would be (spec 8.3: visible to management). */
  canSeeShadowRating: boolean;
  /**
   * The companies whose records this viewer sees in the scorecard: "all" for
   * the person scored and their managers, otherwise the covered companies the
   * viewer holds management or auditor for (A4).
   */
  companies: "all" | string[];
}

/**
 * The person scored, their managers, and Management/CEO or auditors (read only)
 * for any company the scorecard covers — limited to those companies (A4).
 */
export function scorecardAccess(v: Viewer, r: ScorecardRef): ScorecardAccess {
  const covered = r.companies?.length ? r.companies : [r.legalEntityId];
  const isSubject = (v.employeeId != null && v.employeeId === r.subjectEmployeeId) || (r.subjectUserId != null && v.userId === r.subjectUserId);
  const mgmtIn = covered.filter((c) => holds(v, P5_MGMT, { legalEntityId: c }));
  const auditIn = covered.filter((c) => holds(v, ["AUDITOR"], { legalEntityId: c }));
  const isManagement = !isSubject && mgmtIn.length > 0;
  const auditor = auditIn.length > 0;
  const managesSubject = v.managedEmployeeIds.has(r.subjectEmployeeId);
  const held = Array.from(new Set([...mgmtIn, ...auditIn])).sort();
  return {
    canView: isSubject || isManagement || auditor || managesSubject,
    isSubject,
    isManagement,
    canSeeShadowRating: isManagement || (auditor && !isSubject),
    companies: isSubject || managesSubject || held.length === covered.length ? "all" : held,
  };
}

/** Management for this company of the scorecard, never the person scored (taking a snapshot, deciding a dispute — A8). */
export function isScorecardManagementFor(v: Viewer, r: ScorecardRef, legalEntityId: string): boolean {
  const isSubject = (v.employeeId != null && v.employeeId === r.subjectEmployeeId) || (r.subjectUserId != null && v.userId === r.subjectUserId);
  return !isSubject && holds(v, P5_MGMT, { legalEntityId });
}

export interface IntegrityAccess {
  canView: boolean;
  isSubject: boolean;
  /** Management or CEO, and never the person concerned (spec 9, D101). */
  canReview: boolean;
}

/**
 * The person concerned (by login or employee record), management and auditors
 * for the company. The person concerned never reviews it (A3: matched by
 * employee id too, so an HR Head who also holds Management can't review a flag
 * that would revise their own scorecard).
 */
export function integrityAccess(v: Viewer, f: { subjectUserId: string | null; subjectEmployeeId?: string | null; legalEntityId: string | null }): IntegrityAccess {
  const isSubject = (f.subjectUserId != null && f.subjectUserId === v.userId) || (f.subjectEmployeeId != null && v.employeeId != null && f.subjectEmployeeId === v.employeeId);
  const inScope = (roles: HrOpsRole[]) => (f.legalEntityId ? holds(v, roles, { legalEntityId: f.legalEntityId }) : holds(v, roles));
  const canReview = !isSubject && inScope(P5_MGMT);
  return { canView: isSubject || canReview || inScope(["AUDITOR"]), isSubject, canReview };
}

/** Spec 2.1: grievances need their own permission. POSH complaints need the committee (canSeePosh) on top. */
export function canSeeGrievances(v: Viewer, legalEntityId: string): boolean {
  return holds(v, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId });
}

/**
 * One grievance row (A1, spec 2.1): the grievance permission (POSH: the
 * committee), and never a grievance about the viewer — not even for a
 * committee member or manager who is its subject.
 */
export function canSeeGrievanceRow(v: Viewer, g: { legalEntityId: string; type: string; aboutEmployeeId: string | null }): boolean {
  if (g.aboutEmployeeId != null && v.employeeId != null && g.aboutEmployeeId === v.employeeId) return false;
  return g.type === "POSH" ? canSeePosh(v, g.legalEntityId) : canSeeGrievances(v, g.legalEntityId);
}

/**
 * A probation decision or end date (A2): management or the HR head for the
 * company, never the employee themself, nor anyone in the employee's reporting
 * line below them (`viewerManagerChain` = the viewer's managers, upwards).
 */
export function canDecideProbation(v: Viewer, p: { employeeId: string; legalEntityId: string }, viewerManagerChain: readonly string[]): boolean {
  if (v.employeeId != null && v.employeeId === p.employeeId) return false;
  if (viewerManagerChain.includes(p.employeeId)) return false;
  return holds(v, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId: p.legalEntityId });
}

/**
 * D121: confirming an entry the HR Head recorded — management for the company,
 * not the recorder, and not anyone who holds the HR Head role there (their own
 * scorecard would gain).
 */
export function canConfirmHrRecord(v: Viewer, r: { legalEntityId: string; recordedById: string }): boolean {
  return v.userId !== r.recordedById && holds(v, P5_MGMT, { legalEntityId: r.legalEntityId }) && !holds(v, ["HR_HEAD"], { legalEntityId: r.legalEntityId });
}

/** POSH complaints: the Internal Committee only (spec 2.1, D20) — not management, not HR. */
export function canSeePosh(v: Viewer, legalEntityId: string): boolean {
  return holds(v, ["POSH_COMMITTEE"], { legalEntityId });
}

/** Records the scorecard reads that HR keeps: statutory filings and notices, payroll corrections, exit types, probation. */
export function canRecordHrFacts(v: Viewer, legalEntityId: string): boolean {
  return holds(v, ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE"], { legalEntityId });
}

/** Companies where the viewer holds one of these roles ("all" for an unscoped grant). */
export function companiesHolding(v: Viewer, roles: readonly HrOpsRole[]): "all" | string[] {
  const g = v.grants.filter((x) => roles.includes(x.role) && x.departmentId == null && x.location == null);
  if (g.some((x) => x.legalEntityId == null)) return "all";
  return Array.from(new Set(g.map((x) => x.legalEntityId!)));
}

export interface HireReviewRef {
  employeeId: string;
  ownerEmployeeId: string | null;
  legalEntityId: string;
}

export interface HireReviewAccess {
  canView: boolean;
  /** The reporting manager (or management when there is none); never the new employee. */
  canSubmit: boolean;
  /** The new employee's own comment (owner question 34): management and the HR head only. */
  canSeeFeedbackComment: boolean;
}

export function hireReviewAccess(v: Viewer, r: HireReviewRef): HireReviewAccess {
  const scope = { legalEntityId: r.legalEntityId };
  const isEmployee = v.employeeId != null && v.employeeId === r.employeeId;
  const mgmt = holds(v, P5_MGMT, scope);
  const canSubmit = !isEmployee && (r.ownerEmployeeId ? v.employeeId === r.ownerEmployeeId : mgmt);
  const hrRead = holds(v, ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"], scope);
  return {
    canView: !isEmployee && (canSubmit || hrRead || v.managedEmployeeIds.has(r.employeeId)),
    canSubmit,
    canSeeFeedbackComment: !isEmployee && holds(v, ["CEO", "MANAGEMENT", "HR_HEAD"], scope),
  };
}

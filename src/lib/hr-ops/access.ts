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
  const scope = { legalEntityId: r.legalEntityId };
  const isOwner = v.userId === r.ownerUserId;
  const isManagement = holds(v, MANAGEMENT_ROLES, scope);
  const canWork = isOwner || holds(v, RECRUIT_WORK_ROLES, scope);
  return { canView: canWork || v.userId === r.raisedById || holds(v, RECRUIT_READ_ROLES, scope), canWork, isManagement, isOwner };
}

/** May raise a requisition for this company (hiring roles and department heads). */
export function canRaiseRequisition(v: Viewer, legalEntityId: string): boolean {
  return holds(v, [...RECRUIT_WORK_ROLES, "DEPARTMENT_HEAD"], { legalEntityId });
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

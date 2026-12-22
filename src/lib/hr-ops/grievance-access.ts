// ============================================================
// Who may see and handle one grievance (spec 2.1, security review S-1) — pure.
//
// "A grievance about HR or a manager is never routed to that person and is
// not visible to them." On top of the grievance permission (`canSeeGrievanceRow`
// in access.ts: CEO / Management / HR Head; POSH: the Internal Committee; never
// about the viewer), a viewer is CONFLICTED on a grievance about person P when:
//   1. SUBJECT            — the viewer is P (by employee record or login);
//   2. REPORTS_TO_SUBJECT — P is above the viewer in the viewer's reporting
//                           line (the viewer can't judge their own manager);
//   3. MANAGES_SUBJECT    — the viewer is above P in P's reporting line (their
//                           manager, or a manager further up). A CEO grant
//                           holder for the company is the last level up, so a
//                           CEO is not conflicted by this rule alone (else a
//                           grievance about a member of management, who
//                           reports to the CEO, would reach nobody). Not
//                           exempt for POSH: the committee has other members.
//   4. LEVEL              — GENERAL / DISCIPLINE go to the next level up from
//                           P: about anyone in HR (HR Head, HR Executive,
//                           Recruiter grant) → Management or the CEO; about a
//                           member of Management → the CEO; about a CEO →
//                           another CEO grant holder. Everyone else's → the HR
//                           Head, Management or the CEO.
// A grievance with no about-person has no conflict. Nobody here knows anyone's
// name; the server supplies the reporting chains and the about-person's roles.
// ============================================================

import { canSeeGrievanceRow, canSeeGrievances, canSeePosh, holds, type HrOpsRole, type Viewer } from "./access";

export interface GrievanceRowRef {
  legalEntityId: string;
  type: string;
  aboutEmployeeId: string | null;
}

/** The person a grievance is about, as far as the rule needs them. */
export interface GrievanceSubject {
  employeeId: string;
  userId: string | null;
  /** Their managers' employee ids, upwards (nearest first). */
  managerChain: readonly string[];
  /** Their HR-ops roles that cover the grievance's company. */
  roles: readonly HrOpsRole[];
}

export interface GrievanceLine {
  /** Null when the grievance names nobody, or the person is not found. */
  subject: GrievanceSubject | null;
  /** The viewer's managers' employee ids, upwards. */
  viewerChain: readonly string[];
}

export type GrievanceLevel = "STAFF" | "HR" | "MANAGEMENT" | "CEO";
export type GrievanceConflict = "SUBJECT" | "REPORTS_TO_SUBJECT" | "MANAGES_SUBJECT" | "LEVEL";

const HR_ROLES: readonly HrOpsRole[] = ["HR_HEAD", "HR_EXECUTIVE", "RECRUITER"];

/** How senior the person complained about is, from their HR-ops roles for the company. */
export function subjectLevel(roles: readonly HrOpsRole[]): GrievanceLevel {
  if (roles.includes("CEO")) return "CEO";
  if (roles.includes("MANAGEMENT")) return "MANAGEMENT";
  if (roles.some((r) => HR_ROLES.includes(r))) return "HR";
  return "STAFF";
}

/** Who handles a GENERAL or DISCIPLINE grievance about someone at this level: the next level up. */
export function handlerRolesFor(level: GrievanceLevel): HrOpsRole[] {
  switch (level) {
    case "CEO":
    case "MANAGEMENT":
      return ["CEO"];
    case "HR":
      return ["CEO", "MANAGEMENT"];
    default:
      return ["CEO", "MANAGEMENT", "HR_HEAD"];
  }
}

/** Is the viewer conflicted on this grievance, and why? Null = not conflicted (the permission is checked separately). */
export function grievanceConflict(v: Viewer, g: GrievanceRowRef, line: GrievanceLine): GrievanceConflict | null {
  if (!g.aboutEmployeeId) return null;
  const s = line.subject;
  if ((v.employeeId != null && v.employeeId === g.aboutEmployeeId) || (s?.userId != null && s.userId === v.userId)) return "SUBJECT";
  if (line.viewerChain.includes(g.aboutEmployeeId)) return "REPORTS_TO_SUBJECT";
  const scope = { legalEntityId: g.legalEntityId };
  if (s && v.employeeId != null && s.managerChain.includes(v.employeeId) && (g.type === "POSH" || !holds(v, ["CEO"], scope))) return "MANAGES_SUBJECT";
  if (g.type !== "POSH" && s && !holds(v, handlerRolesFor(subjectLevel(s.roles)), scope)) return "LEVEL";
  return null;
}

/** May the viewer see (and so close or confirm) this grievance? The permission and no conflict. */
export function canHandleGrievance(v: Viewer, g: GrievanceRowRef, line: GrievanceLine): boolean {
  return canSeeGrievanceRow(v, g) && grievanceConflict(v, g, line) == null;
}

/** Holds the grievance permission for this row's type and company (regardless of who it is about). */
export function hasGrievancePermission(v: Viewer, g: { legalEntityId: string; type: string }): boolean {
  return g.type === "POSH" ? canSeePosh(v, g.legalEntityId) : canSeeGrievances(v, g.legalEntityId);
}

/** Who handles a grievance instead, as a sentence (never naming the person it is about). */
export function whoHandles(g: { type: string }, subject: GrievanceSubject | null): string {
  if (g.type === "POSH") return "Other members of the POSH Internal Committee, outside the person's reporting line, handle it.";
  const level = subject ? subjectLevel(subject.roles) : "STAFF";
  if (level === "CEO") return "Another CEO / Founder handles it.";
  if (level === "MANAGEMENT") return "The CEO / Founder handles it.";
  if (level === "HR") return "Management or the CEO / Founder handle it.";
  return "The HR Head, management or the CEO / Founder, outside the person's reporting line, handle it.";
}

/**
 * The refusal shown to a conflicted viewer who holds the grievance permission.
 * It does not say which rule applied, so it never confirms that a grievance is
 * about the viewer themself.
 */
export function conflictMessage(g: { type: string }, subject: GrievanceSubject | null): string {
  return `You can't handle this grievance: it concerns you or someone in your reporting line. ${whoHandles(g, subject)}`;
}

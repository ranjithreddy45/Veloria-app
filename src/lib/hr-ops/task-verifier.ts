// ============================================================
// Who may verify a submitted HR task — pure (DECISIONS D189).
//
//  • A Verifier whose grant covers the task (unscoped, or scoped to the
//    task's company, department and location) verifies it.
//  • While no such Verifier exists, CEO / Management covering the task
//    verify it instead, so a finished task never waits for nobody.
//  • Never the assignee — not as Verifier, not as management (spec 3.2).
//    An assignee who is the only Verifier doesn't count as one.
//  • A Verifier granted later takes over at once: management then no longer
//    verifies (unless they hold the Verifier grant too).
//
// The state machine (actor.isVerifier), the status action, the "waiting for
// verification" message, the approval centre and the attention panel all ask
// taskVerifiers(), so they cannot disagree.
// ============================================================

import { grantCovers, type Grant, type HrOpsRole, type Scope, type Viewer } from "./access";

/** Roles that verify while no Verifier is named. */
export const VERIFY_FALLBACK_ROLES: readonly HrOpsRole[] = ["CEO", "MANAGEMENT"];
/** Every role taskVerifiers() reads — load live grants of these. */
export const VERIFY_ROLES: HrOpsRole[] = ["VERIFIER", ...VERIFY_FALLBACK_ROLES];

/** A live grant (not revoked, holder active) and who holds it. */
export interface HolderGrant extends Grant {
  userId: string;
}

export interface VerifyTarget extends Scope {
  /** The assignee's login, if linked. Never a verifier of this task. */
  assigneeUserId: string | null;
}

/** VERIFIER: a named Verifier checks it. MANAGEMENT: no Verifier named, management checks it. NOBODY: nobody can. */
export type VerifiedBy = "VERIFIER" | "MANAGEMENT" | "NOBODY";

export interface TaskVerifiers {
  by: VerifiedBy;
  userIds: string[];
}

export function taskVerifiers(grants: readonly HolderGrant[], t: VerifyTarget): TaskVerifiers {
  const holders = (roles: readonly HrOpsRole[]) =>
    Array.from(new Set(grants.filter((g) => roles.includes(g.role) && grantCovers(g, t)).map((g) => g.userId))).filter((u) => u !== t.assigneeUserId);
  const verifiers = holders(["VERIFIER"]);
  if (verifiers.length) return { by: "VERIFIER", userIds: verifiers };
  const management = holders(VERIFY_FALLBACK_ROLES);
  return management.length ? { by: "MANAGEMENT", userIds: management } : { by: "NOBODY", userIds: [] };
}

/** May this viewer verify or send back the task now? Never the assignee, matched by login or employee record. */
export function mayVerifyTask(v: Viewer, t: VerifyTarget & { assigneeEmployeeId: string }, who: TaskVerifiers): boolean {
  if (v.employeeId != null && v.employeeId === t.assigneeEmployeeId) return false;
  if (t.assigneeUserId != null && v.userId === t.assigneeUserId) return false;
  return who.userIds.includes(v.userId);
}

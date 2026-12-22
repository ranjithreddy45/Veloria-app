// ============================================================
// HR task lifecycle — the spec 3.2 transition table as pure rules.
// Every status change in the app goes through checkTransition(); the server
// action applies the returned changes and writes the event. Nothing here
// touches the database or the clock.
// ============================================================

export const HR_TASK_STATUSES = [
  "ASSIGNED",
  "ACKNOWLEDGED",
  "IN_PROGRESS",
  "AWAITING_INFO",
  "BLOCKED",
  "SUBMITTED",
  "COMPLETED",
  "REOPENED",
  "CANCELLED",
] as const;
export type HrTaskStatus = (typeof HR_TASK_STATUSES)[number];

export const HR_TASK_STATUS_LABEL: Record<HrTaskStatus, string> = {
  ASSIGNED: "Assigned",
  ACKNOWLEDGED: "Acknowledged",
  IN_PROGRESS: "In progress",
  AWAITING_INFO: "Awaiting information",
  BLOCKED: "Blocked",
  SUBMITTED: "Submitted for verification",
  COMPLETED: "Completed",
  REOPENED: "Reopened",
  CANCELLED: "Cancelled",
};

/** Not finished: everything except Completed and Cancelled. */
export const OPEN_STATUSES: readonly HrTaskStatus[] = ["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "SUBMITTED", "REOPENED"];
/** Open and still with the assignee — the only statuses that can be overdue. */
export const ASSIGNEE_CLOCK_STATUSES: readonly HrTaskStatus[] = ["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "REOPENED"];

export interface Actor {
  isAssignee: boolean;
  isAssigner: boolean;
  /** Holds a Management or CEO grant covering this task. */
  isManagement: boolean;
  /**
   * May verify this task now (task-verifier.ts, D189): a Verifier covering it,
   * or CEO/Management covering it while no Verifier is named. Never the assignee.
   */
  isVerifier: boolean;
  /** A system job (auto-verify). Never a person. */
  isSystem?: boolean;
}

export interface TransitionInput {
  from: HrTaskStatus;
  to: HrTaskStatus;
  actor: Actor;
  /** Free text the person gave (reason, what is awaited, comment). */
  note?: string | null;
  evidenceRequired: boolean;
  evidenceCount: number;
  /** A delay explanation is due and not yet submitted (spec 4.2): the assignee may not change status. */
  explanationPending?: boolean;
}

export type VerificationStatus = "NOT_SUBMITTED" | "PENDING" | "VERIFIED" | "REJECTED" | "AUTO_VERIFIED";

/** What the action must write when the transition is allowed. Times are stamped by the database. */
export interface TransitionEffect {
  status: HrTaskStatus;
  verificationStatus?: VerificationStatus;
  /** Ask the DB to stamp these from now() (the guard trigger sets the value). */
  stamp?: ("acknowledgedAt" | "submittedAt" | "completedAt" | "verifiedAt" | "cancelledAt")[];
  /** Clear these on reopen; the history keeps the old values. */
  clear?: ("submittedAt" | "completedAt" | "verifiedAt")[];
  /** Store the note in this column too. */
  noteField?: "delayReason" | "cancelledReason";
}

export type TransitionResult = { ok: true; effect: TransitionEffect } | { ok: false; error: string };

const fail = (error: string): TransitionResult => ({ ok: false, error });
const hasText = (s?: string | null) => !!s && s.trim().length >= 3;

export function isOpen(status: HrTaskStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

/**
 * Overdue is calculated, never a status (spec 3.2): the task is open, not
 * submitted, and now is past its current due date-time.
 */
export function isOverdue(task: { status: HrTaskStatus; currentDueAt: Date }, now: Date): boolean {
  return ASSIGNEE_CLOCK_STATUSES.includes(task.status) && now.getTime() > task.currentDueAt.getTime();
}

export function checkTransition(t: TransitionInput): TransitionResult {
  const { from, to, actor } = t;
  if (from === to) return fail("The task is already in that status.");
  // Overdue with an explanation due: the assignee changes nothing until it is
  // given — not even by cancelling a task they assigned themselves. Management may still cancel.
  if (actor.isAssignee && t.explanationPending && !(to === "CANCELLED" && actor.isManagement)) {
    return fail("Submit the delay explanation first — the task is overdue.");
  }

  // Cancel: from any open status, by the assigner or management, reason mandatory.
  if (to === "CANCELLED") {
    if (!isOpen(from)) return fail("Only an open task can be cancelled.");
    if (!actor.isAssigner && !actor.isManagement) return fail("Only the person who assigned the task, or management, can cancel it.");
    if (!hasText(t.note)) return fail("Give the reason for cancelling.");
    return { ok: true, effect: { status: "CANCELLED", stamp: ["cancelledAt"], noteField: "cancelledReason" } };
  }

  switch (`${from}->${to}`) {
    case "ASSIGNED->ACKNOWLEDGED":
      if (!actor.isAssignee) return fail("Only the assignee can acknowledge the task.");
      return { ok: true, effect: { status: "ACKNOWLEDGED", stamp: ["acknowledgedAt"] } };

    case "ACKNOWLEDGED->IN_PROGRESS":
    case "AWAITING_INFO->IN_PROGRESS":
    case "BLOCKED->IN_PROGRESS":
    case "REOPENED->IN_PROGRESS":
      if (!actor.isAssignee) return fail("Only the assignee can move the task to In progress.");
      return { ok: true, effect: { status: "IN_PROGRESS" } };

    case "IN_PROGRESS->AWAITING_INFO":
    case "IN_PROGRESS->BLOCKED":
      if (!actor.isAssignee) return fail("Only the assignee can mark the task as waiting or blocked.");
      if (!hasText(t.note)) return fail("Name who or what you are waiting for.");
      return { ok: true, effect: { status: to } };

    case "IN_PROGRESS->SUBMITTED":
      if (!actor.isAssignee) return fail("Only the assignee can submit the task for verification.");
      if (t.evidenceRequired && t.evidenceCount < 1) return fail("This task needs evidence — attach it before submitting.");
      return { ok: true, effect: { status: "SUBMITTED", verificationStatus: "PENDING", stamp: ["submittedAt"] } };

    case "SUBMITTED->COMPLETED":
      if (actor.isAssignee) return fail("You can't verify your own task.");
      if (actor.isSystem) return { ok: true, effect: { status: "COMPLETED", verificationStatus: "AUTO_VERIFIED", stamp: ["completedAt", "verifiedAt"] } };
      if (!actor.isVerifier) return fail("Only the verifier can mark the task completed. While no verifier is named, management can.");
      return { ok: true, effect: { status: "COMPLETED", verificationStatus: "VERIFIED", stamp: ["completedAt", "verifiedAt"] } };

    case "SUBMITTED->REOPENED":
      if (actor.isAssignee) return fail("You can't verify your own task.");
      if (!actor.isVerifier) return fail("Only the verifier can send a submission back. While no verifier is named, management can.");
      if (!hasText(t.note)) return fail("Give the reason for reopening.");
      return { ok: true, effect: { status: "REOPENED", verificationStatus: "REJECTED", clear: ["submittedAt"] } };

    case "COMPLETED->REOPENED":
      if (!actor.isManagement) return fail("Only management can reopen a completed task.");
      if (actor.isAssignee) return fail("You can't reopen your own task.");
      if (!hasText(t.note)) return fail("Give the reason for reopening.");
      return { ok: true, effect: { status: "REOPENED", verificationStatus: "REJECTED", clear: ["submittedAt", "completedAt", "verifiedAt"] } };
  }
  return fail(`A task can't go from ${HR_TASK_STATUS_LABEL[from]} to ${HR_TASK_STATUS_LABEL[to]}.`);
}

/** The statuses this actor may move the task to now — for showing only the buttons that will work. */
export function allowedNextStatuses(
  from: HrTaskStatus,
  actor: Actor,
  ctx: { evidenceRequired: boolean; evidenceCount: number; explanationPending?: boolean },
): HrTaskStatus[] {
  return HR_TASK_STATUSES.filter(
    (to) => checkTransition({ from, to, actor, note: "xxx", evidenceRequired: ctx.evidenceRequired, evidenceCount: ctx.evidenceCount, explanationPending: ctx.explanationPending }).ok,
  );
}

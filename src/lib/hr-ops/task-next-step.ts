// ============================================================
// "What happens next" for one HR task, in one plain sentence (UX proposal
// 4.4, SIMPLE_HR_BRIEF rule 5) — pure, client-safe, no clock of its own.
//
// Built from the same facts the server already decides with: the task's
// state (task-machine.ts), the statuses this viewer may move it to
// (allowedNextStatuses), and who checks it (task-verifier.ts, D189). The
// action it names is only ever one the server allows this viewer now, so a
// button drawn from it never ends in a refusal.
// ============================================================

import { fmtIst } from "./labels";
import type { HrTaskStatus } from "./task-machine";
import type { VerifiedBy } from "./task-verifier";

/** The one thing the viewer can do next, if anything. */
export type TaskStepAction = "explain" | "acknowledge" | "start" | "submit" | "addEvidence" | "check" | "decideExtension";

/** turn: the viewer acts · waiting: someone else acts · late: past the deadline · stuck: nobody can act · done: closed. */
export type TaskStepTone = "turn" | "waiting" | "late" | "stuck" | "done";

export interface NextStep {
  text: string;
  tone: TaskStepTone;
  action: TaskStepAction | null;
  /** The button wording for `action` (glossary words). */
  label: string | null;
  /** For acknowledge / start / submit / check: the status the button moves the task to. */
  to: HrTaskStatus | null;
}

export interface NextStepInput {
  status: HrTaskStatus;
  currentDueAt: Date | string;
  now: Date;
  /** Statuses this viewer may move the task to now (allowedNextStatuses; empty for auditors). */
  next: readonly HrTaskStatus[];
  isAssignee: boolean;
  readOnly?: boolean;
  /** May this viewer decide the pending request for more time? (can.decideExtension) */
  canDecideExtension?: boolean;
  assigneeName: string;
  checkedBy: VerifiedBy;
  submittedAt?: Date | string | null;
  completedAt?: Date | string | null;
  verificationStatus?: string | null;
  verifiedBy?: string | null;
  cancelledReason?: string | null;
  dependsOnText?: string | null;
  /** A reason for delay is owed by the assignee (spec 4.2). */
  explanationDue?: boolean;
  evidenceRequired?: boolean;
  evidenceCount?: number;
  /** The category completes itself on submission: "Mark done" instead of "Send for checking". */
  autoVerify?: boolean;
  pendingExtension?: { requestedDueAt: Date | string; requestedBy: string; byViewer: boolean } | null;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ASSIGNEE_CLOCK: readonly HrTaskStatus[] = ["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "REOPENED"];

const ms = (d: Date | string) => (typeof d === "string" ? Date.parse(d) : d.getTime());
const istDay = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "3 days late", "5 hours late", "less than an hour late" — calendar time past the deadline. */
export function lateBy(dueAt: Date | string, now: Date): string {
  const over = now.getTime() - ms(dueAt);
  if (over < HOUR) return "less than an hour late";
  if (over < DAY) return `${plural(Math.floor(over / HOUR), "hour")} late`;
  return `${plural(Math.floor(over / DAY), "day")} late`;
}

/** Past the deadline while the task is still with the assignee (same rule as isOverdue()). */
export function isLate(status: HrTaskStatus, dueAt: Date | string, now: Date): boolean {
  return ASSIGNEE_CLOCK.includes(status) && now.getTime() > ms(dueAt);
}

/** Still with the assignee, not yet late, and the deadline falls today (India date). */
export function isDueToday(status: HrTaskStatus, dueAt: Date | string, now: Date): boolean {
  return ASSIGNEE_CLOCK.includes(status) && !isLate(status, dueAt, now) && istDay(ms(dueAt)) === istDay(now.getTime());
}

/**
 * The short "when" for a list row: "3 days late", "due today, 6:00 pm",
 * "due tomorrow, 6:00 pm", "due 24 Dec, 6:00 pm", "waiting to be checked",
 * "done 21 Dec, 4:10 pm", "cancelled".
 */
export function dueWords(status: HrTaskStatus, dueAt: Date | string, now: Date, completedAt?: Date | string | null): string {
  if (status === "CANCELLED") return "cancelled";
  if (status === "COMPLETED") return completedAt ? `done ${fmtIst(completedAt)}` : "done";
  if (status === "SUBMITTED") return "waiting to be checked";
  if (isLate(status, dueAt, now)) return lateBy(dueAt, now);
  const due = ms(dueAt);
  const time = new Date(due).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  if (isDueToday(status, dueAt, now)) return `due today, ${time}`;
  if (istDay(due) === istDay(now.getTime() + DAY)) return `due tomorrow, ${time}`;
  return `due ${fmtIst(dueAt)}`;
}

const step = (text: string, tone: TaskStepTone, action: TaskStepAction | null = null, label: string | null = null, to: HrTaskStatus | null = null): NextStep => ({ text, tone, action, label, to });

/** What someone else is waiting for the assignee to do, as a verb phrase. */
function assigneeVerb(i: NextStepInput): string {
  switch (i.status) {
    case "ASSIGNED": return "say Got it";
    case "ACKNOWLEDGED": return "start it";
    case "IN_PROGRESS": return i.autoVerify ? "mark it done" : "send it for checking";
    case "AWAITING_INFO": return i.dependsOnText ? `get information from ${i.dependsOnText}` : "get the information they need";
    case "REOPENED": return "fix it and send it for checking again";
    default: return "finish it";
  }
}

/**
 * One sentence on what happens next and who it waits on, plus the one
 * action the viewer may take (only if the server allows it now).
 */
export function taskNextStep(i: NextStepInput): NextStep {
  const due = fmtIst(i.currentDueAt);
  const can = (to: HrTaskStatus) => !i.readOnly && i.next.includes(to);

  if (i.status === "CANCELLED") {
    return step(`This task was cancelled.${i.cancelledReason ? ` Reason: ${i.cancelledReason}` : ""}`, "done");
  }
  if (i.status === "COMPLETED") {
    const when = i.completedAt ? ` on ${fmtIst(i.completedAt)}` : "";
    const how = i.verificationStatus === "AUTO_VERIFIED" ? `Marked done${when}.` : i.verifiedBy ? `Checked by ${i.verifiedBy}${when}.` : `Done${when}.`;
    return step(`This task is closed. ${how}`, "done");
  }
  if (i.status === "SUBMITTED") {
    const since = i.submittedAt ? fmtIst(i.submittedAt) : null;
    if (can("COMPLETED")) {
      return step(`Your turn: check it. Mark it done, or send it back with a note.${since ? ` Sent for checking ${since}.` : ""}`, "turn", "check", "Check it", "COMPLETED");
    }
    if (i.checkedBy === "NOBODY") {
      return step("Stuck: nobody can check it yet. Management needs to name a checker in HR-ops settings.", "stuck");
    }
    if (i.checkedBy === "MANAGEMENT") {
      return step(`Waiting for Management to check it${since ? ` since ${since}` : ""}.`, "waiting");
    }
    return step(`Waiting for the verifier.${since ? ` Sent for checking ${since}.` : ""}`, "waiting");
  }

  // Still with the assignee.
  const late = isLate(i.status, i.currentDueAt, i.now);
  const lateText = cap(lateBy(i.currentDueAt, i.now));
  const ext = i.pendingExtension;

  if (ext && i.canDecideExtension && !i.readOnly) {
    return step(`${ext.requestedBy} asked for more time, to ${fmtIst(ext.requestedDueAt)}. Your turn: decide.`, "turn", "decideExtension", "Decide on more time");
  }

  if (!i.isAssignee) {
    const extNote = ext ? ` ${ext.requestedBy} asked for more time, to ${fmtIst(ext.requestedDueAt)}; waiting for Management.` : "";
    if (i.explanationDue) return step(`${lateText}. Waiting for ${i.assigneeName} to give the reason for delay.${extNote}`, "late");
    if (i.status === "BLOCKED") {
      return step(`Stuck: ${i.assigneeName} is waiting on ${i.dependsOnText || "someone"}. ${late ? `${lateText}.` : `Due ${due}.`}${extNote}`, late ? "late" : "stuck");
    }
    if (late) return step(`${lateText}. Waiting for ${i.assigneeName} to ${assigneeVerb(i)}.${extNote}`, "late");
    return step(`Waiting for ${i.assigneeName} to ${assigneeVerb(i)} by ${due}.${extNote}`, "waiting");
  }

  // The viewer is the assignee.
  if (i.explanationDue && !i.readOnly) {
    return step(`${lateText}. Give the reason for delay to continue.`, "late", "explain", "Reason for delay");
  }
  const extNote = ext?.byViewer ? ` You asked for more time, to ${fmtIst(ext.requestedDueAt)}; waiting for Management.` : "";
  // "by <deadline>" while on time; "as soon as you can" once late.
  const by = late ? "as soon as you can" : `by ${due}`;
  const lead = (text: string) => (late ? `${lateText}. ${text}` : text);
  const tone = (t: TaskStepTone): TaskStepTone => (late ? "late" : t);

  switch (i.status) {
    case "ASSIGNED":
      return step(lead(`Your turn: say Got it, then start it ${by}.${extNote}`), tone("turn"), can("ACKNOWLEDGED") ? "acknowledge" : null, can("ACKNOWLEDGED") ? "Got it" : null, can("ACKNOWLEDGED") ? "ACKNOWLEDGED" : null);
    case "ACKNOWLEDGED":
      return step(lead(`Your turn: start it and send it for checking ${by}.${extNote}`), tone("turn"), can("IN_PROGRESS") ? "start" : null, can("IN_PROGRESS") ? "Start" : null, can("IN_PROGRESS") ? "IN_PROGRESS" : null);
    case "IN_PROGRESS": {
      const needsProof = !!i.evidenceRequired && (i.evidenceCount ?? 0) < 1;
      if (needsProof) return step(lead(`Your turn: add the proof, then send it for checking ${by}.${extNote}`), tone("turn"), i.readOnly ? null : "addEvidence", i.readOnly ? null : "Add proof");
      const verb = i.autoVerify ? "mark it done" : "send it for checking";
      const label = i.autoVerify ? "Mark done" : "Send for checking";
      return step(lead(`Your turn: ${verb} ${by}.${extNote}`), tone("turn"), can("SUBMITTED") ? "submit" : null, can("SUBMITTED") ? label : null, can("SUBMITTED") ? "SUBMITTED" : null);
    }
    case "AWAITING_INFO":
      return step(lead(`Waiting for information${i.dependsOnText ? ` from ${i.dependsOnText}` : ""}. Carry on when you have it${late ? "" : ` — due ${due}`}.${extNote}`), tone("waiting"), can("IN_PROGRESS") ? "start" : null, can("IN_PROGRESS") ? "Carry on" : null, can("IN_PROGRESS") ? "IN_PROGRESS" : null);
    case "BLOCKED":
      return step(lead(`Stuck: waiting on ${i.dependsOnText || "someone"}. Carry on when it's cleared${late ? "" : ` — due ${due}`}.${extNote}`), tone("stuck"), can("IN_PROGRESS") ? "start" : null, can("IN_PROGRESS") ? "Carry on" : null, can("IN_PROGRESS") ? "IN_PROGRESS" : null);
    case "REOPENED":
      return step(lead(`Sent back with a note. Your turn: fix it and send it for checking again ${by}.${extNote}`), tone("turn"), can("IN_PROGRESS") ? "start" : null, can("IN_PROGRESS") ? "Start again" : null, can("IN_PROGRESS") ? "IN_PROGRESS" : null);
  }
  return step("Nothing for you to do on this task right now.", "waiting");
}

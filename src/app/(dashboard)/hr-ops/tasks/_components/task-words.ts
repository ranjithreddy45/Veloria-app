// ============================================================
// Words for the task pages (SIMPLE_HR_BRIEF section 3 glossary). Kept here,
// not in lib/hr-ops/labels.ts, which other pages share: stored values,
// enum codes and audit actions don't change, only what these pages say.
// ============================================================

import type { HrTaskRow } from "@/actions/hr-ops-task.actions";
import type { HrTaskStatus } from "@/lib/hr-ops/task-machine";
import { HR_TASK_ACTION_LABEL, HR_TASK_NEEDS_NOTE, HR_TASK_STATUS_LABEL } from "@/lib/hr-ops/labels";

/** The list's tabs: Mine · Team · Waiting to be checked · Done. */
export type Segment = "mine" | "team" | "check" | "done";

export const isOpenRow = (r: HrTaskRow) => r.status !== "COMPLETED" && r.status !== "CANCELLED";

export const inSegment: Record<Segment, (r: HrTaskRow) => boolean> = {
  mine: (r) => r.isMine && isOpenRow(r),
  team: (r) => !r.isMine && isOpenRow(r),
  check: (r) => r.status === "SUBMITTED",
  done: (r) => !isOpenRow(r),
};

/** The starting tab: my own work first; else what I can check; else the team. (Plain module: the server page calls it.) */
export function defaultSegment(rows: HrTaskRow[]): Segment {
  if (rows.some(inSegment.mine)) return "mine";
  if (rows.some((r) => r.mayCheck)) return "check";
  if (rows.some(inSegment.team)) return "team";
  return "mine";
}

/** Statuses worth a tag on a list row (the row's "when" words already say the rest). */
export const ROW_STATUS_TAG: readonly HrTaskStatus[] = ["AWAITING_INFO", "BLOCKED", "REOPENED", "CANCELLED"];

/** The toast after a status change: where the task is now. */
export function movedToast(final: HrTaskStatus): string {
  return `Now: ${HR_TASK_STATUS_LABEL[final]}.`;
}

/** A status move as a button, with the question its note answers (null: no note needed). */
export function moveWords(to: HrTaskStatus, from: HrTaskStatus): { label: string; ask: string | null } {
  if (to === "REOPENED" && from === "SUBMITTED") return { label: HR_TASK_ACTION_LABEL.REOPENED, ask: "What needs fixing? They'll see this note." };
  return { label: HR_TASK_ACTION_LABEL[to], ask: HR_TASK_NEEDS_NOTE[to] ?? null };
}

/** One line per history entry. */
export function eventWords(e: { kind: string; fromStatus: string | null; toStatus: string | null; source: string }): string {
  if (e.kind === "STATUS") {
    switch (e.toStatus) {
      case "ACKNOWLEDGED": return "Said Got it";
      case "IN_PROGRESS": return e.fromStatus === "ACKNOWLEDGED" ? "Started" : "Back in progress";
      case "AWAITING_INFO": return "Waiting for information";
      case "BLOCKED": return "Marked as stuck";
      case "SUBMITTED": return "Sent for checking";
      case "COMPLETED": return e.source === "SYSTEM" ? "Marked done automatically" : "Checked and done";
      case "REOPENED": return e.fromStatus === "SUBMITTED" ? "Sent back with a note" : "Reopened";
      case "CANCELLED": return "Cancelled";
      default: return "Status changed";
    }
  }
  const words: Record<string, string> = {
    CREATED: "Task given",
    UPDATE: "Progress update",
    EVIDENCE: "Proof added",
    EXTENSION_REQUESTED: "Asked for more time",
    EXTENSION_DECIDED: "More time decided",
    REASSIGNED: "Given to someone else",
    COMMENT: "Note",
    EXCLUSION: "Waiting on someone outside HR — confirmed",
    CORRECTION: "Correction",
  };
  return words[e.kind] ?? e.kind;
}

/** Checking status, for the details list. */
export function checkingWords(v: string, verifiedBy: string | null): string {
  switch (v) {
    case "VERIFIED": return `Checked by ${verifiedBy ?? "—"}`;
    case "AUTO_VERIFIED": return "Marked done automatically";
    case "PENDING": return "Waiting to be checked";
    case "REJECTED": return "Sent back";
    default: return "Not sent for checking yet";
  }
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

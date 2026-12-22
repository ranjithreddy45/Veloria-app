// ============================================================
// HR-ops display labels and colours — client-safe. Colour always comes with
// a label (spec 12). Words follow the release-2 glossary
// (docs/hr-ops/release/SIMPLE_HR_BRIEF.md §3): only what people read changes;
// stored values, enum codes and audit actions stay as they are.
// ============================================================

import type { Hue } from "@/components/shared/status-pill";
import type { HrTaskStatus } from "./task-machine";
import type { ChecklistStatus } from "./checklist";
import { HR_OPS_ROLE_LABEL, type HrOpsRole } from "./access";

/** What a task's status reads as on screen. (task-machine.ts keeps its own words for server error messages.) */
export const HR_TASK_STATUS_LABEL: Record<HrTaskStatus, string> = {
  ASSIGNED: "Assigned",
  ACKNOWLEDGED: "Got it",
  IN_PROGRESS: "In progress",
  AWAITING_INFO: "Waiting for information",
  BLOCKED: "Stuck: waiting on someone",
  SUBMITTED: "Waiting to be checked",
  COMPLETED: "Done",
  REOPENED: "Sent back",
  CANCELLED: "Cancelled",
};

export const HR_TASK_STATUS_HUE: Record<HrTaskStatus, Hue> = {
  ASSIGNED: "slate",
  ACKNOWLEDGED: "sky",
  IN_PROGRESS: "blue",
  AWAITING_INFO: "amber",
  BLOCKED: "orange",
  SUBMITTED: "violet",
  COMPLETED: "emerald",
  REOPENED: "pink",
  CANCELLED: "neutral",
};

export type HrTaskPriority = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

export const HR_TASK_PRIORITY_LABEL: Record<HrTaskPriority, string> = {
  CRITICAL: "Critical",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

export const HR_TASK_PRIORITY_HUE: Record<HrTaskPriority, Hue> = {
  CRITICAL: "red",
  HIGH: "orange",
  MEDIUM: "blue",
  LOW: "slate",
};

/** The button wording for moving a task to a status. */
export const HR_TASK_ACTION_LABEL: Record<HrTaskStatus, string> = {
  ASSIGNED: "Assign",
  ACKNOWLEDGED: "Got it",
  IN_PROGRESS: "Start / resume",
  AWAITING_INFO: "Waiting for information",
  BLOCKED: "Stuck: waiting on someone",
  SUBMITTED: "Send for checking",
  COMPLETED: "Checked: mark done",
  REOPENED: "Send back with a note",
  CANCELLED: "Cancel task",
};

/** Transitions that need words from the person (reason, or who/what is awaited). */
export const HR_TASK_NEEDS_NOTE: Partial<Record<HrTaskStatus, string>> = {
  AWAITING_INFO: "Who or what are you waiting for?",
  BLOCKED: "Who or what is blocking it?",
  REOPENED: "Why is it being sent back?",
  CANCELLED: "Why is it being cancelled?",
};

export const HR_TASK_EVENT_LABEL: Record<string, string> = {
  CREATED: "Task assigned",
  STATUS: "Status changed",
  UPDATE: "Progress update",
  EVIDENCE: "Proof attached",
  EXTENSION_REQUESTED: "Asked for more time",
  EXTENSION_DECIDED: "More time decided",
  REASSIGNED: "Reassigned",
  COMMENT: "Comment",
  EXCLUSION: "Outside delay confirmed",
  CORRECTION: "Correction",
};

/** A daily/weekly/monthly check's status on screen. */
export const CHECKLIST_STATUS_LABEL: Record<ChecklistStatus, string> = {
  OPEN: "To do",
  DONE: "Done",
  AUTO_DONE: "Done (checked automatically)",
  LATE_DONE: "Done late",
  MISSED: "Missed",
};

/** A checklist item's checking state (HrChecklistInstance.verificationStatus) on screen. */
export const CHECK_STATE_LABEL: Record<string, string> = {
  PENDING: "Waiting to be checked",
  VERIFIED: "Checked",
  REJECTED: "Sent back",
};

/** HR-ops role names in role pickers (Settings, report recipients, checklist templates). */
export const HR_OPS_ROLE_DISPLAY: Record<HrOpsRole, string> = {
  ...HR_OPS_ROLE_LABEL,
  VERIFIER: "Verifier (checker)",
};

/** One frequency word per check list. */
export const CHECK_FREQUENCY_LABEL = { DAILY: "Daily checks", WEEKLY: "Weekly checks", MONTHLY: "Monthly checks" } as const;

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "21 Dec, 7:00 pm" in IST. */
export function fmtIst(iso: string | Date | null | undefined, withYear = false): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

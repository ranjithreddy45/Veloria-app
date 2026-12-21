// ============================================================
// HR-ops display labels and colours — client-safe. Colour always comes with
// a label (spec 12).
// ============================================================

import type { Hue } from "@/components/shared/status-pill";
import type { HrTaskStatus } from "./task-machine";
export { HR_TASK_STATUS_LABEL } from "./task-machine";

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
  ACKNOWLEDGED: "Acknowledge",
  IN_PROGRESS: "Start / resume",
  AWAITING_INFO: "Waiting for information",
  BLOCKED: "Blocked",
  SUBMITTED: "Submit for verification",
  COMPLETED: "Verify as complete",
  REOPENED: "Reopen",
  CANCELLED: "Cancel task",
};

/** Transitions that need words from the person (reason, or who/what is awaited). */
export const HR_TASK_NEEDS_NOTE: Partial<Record<HrTaskStatus, string>> = {
  AWAITING_INFO: "Who or what are you waiting for?",
  BLOCKED: "Who or what is blocking it?",
  REOPENED: "Why is it being reopened?",
  CANCELLED: "Why is it being cancelled?",
};

export const HR_TASK_EVENT_LABEL: Record<string, string> = {
  CREATED: "Task assigned",
  STATUS: "Status changed",
  UPDATE: "Progress update",
  EVIDENCE: "Evidence attached",
  EXTENSION_REQUESTED: "More time requested",
  EXTENSION_DECIDED: "Deadline request decided",
  REASSIGNED: "Reassigned",
  COMMENT: "Comment",
  EXCLUSION: "External dependency confirmed",
  CORRECTION: "Correction",
};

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

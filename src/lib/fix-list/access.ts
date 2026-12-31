// ============================================================
// Fix list: who may see what, and who may say "This is correct". Pure.
// The server builds a FixViewer (page-data.server.ts); the page and the
// dismiss action both ask these functions. Hiding a button is never the check.
// Spec: docs/fix-list/SPEC.md
// ============================================================

import { MANAGER_AFTER_DAYS, REPORT_AFTER_DAYS, fixStage, remindedDays } from "./escalation";
import type { FixListMode, FixStage } from "./types";

/** CRM roles that see every person's fix list. */
export const FIX_LIST_ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN"] as const;

/** "This is correct" needs a reason at least this long (trimmed). */
export const MIN_REASON_LENGTH = 10;
/** Longest reason kept. */
export const MAX_REASON_LENGTH = 500;

/** Items reminded for this many whole days or more are amber: the manager is told. */
export const TEAM_HIGHLIGHT_DAYS = MANAGER_AFTER_DAYS;
/** Items reminded for this many whole days or more are red: in the 7 PM report. */
export const WEEK_OLD_DAYS = REPORT_AFTER_DAYS;

export interface FixViewer {
  userId: string;
  /** CRM role (UserRole). */
  role: string | null | undefined;
  /** Holds a live HR-ops CEO or MANAGEMENT grant. */
  isManagement: boolean;
  /** Users whose Employee.reportingManager is this viewer (never the viewer). */
  reportUserIds: ReadonlySet<string>;
}

export interface FixItemRef {
  ownerUserId: string;
  resolvedAt: Date | null;
  dismissedAt: Date | null;
  /** e.g. "Attendance". */
  recordType?: string;
  /**
   * Attendance only: the users the record is about (the employee whose day it
   * is, and whoever entered it by hand). Loaded by the server action.
   */
  aboutUserIds?: readonly (string | null | undefined)[];
}

/** Admins and Management see "Everyone" and every dismissal. */
export function seesEveryone(v: FixViewer): boolean {
  return v.isManagement || (FIX_LIST_ADMIN_ROLES as readonly string[]).includes(v.role ?? "");
}

/**
 * While FIX_LIST_MODE is not "on", the page and "This is correct" are for
 * admins / management only (so the owner can preview); everyone else sees a
 * short "not switched on yet" notice.
 */
export function fixListOpenFor(v: FixViewer, mode: FixListMode): boolean {
  return mode === "on" || seesEveryone(v);
}

/** Gets the "My team" section: at least one person reports to them. */
export function hasTeam(v: FixViewer): boolean {
  for (const id of v.reportUserIds) if (id !== v.userId) return true;
  return false;
}

/** Is this item's owner one of the viewer's direct reports? */
export function isTeamMember(v: FixViewer, ownerUserId: string): boolean {
  return ownerUserId !== v.userId && v.reportUserIds.has(ownerUserId);
}

/** May the viewer see items owned by this person? Their own, their team's, or anyone's for admins/management. */
export function canSeeOwner(v: FixViewer, ownerUserId: string): boolean {
  return ownerUserId === v.userId || isTeamMember(v, ownerUserId) || seesEveryone(v);
}

export type Decision = { ok: true } | { ok: false; error: string };

/** May the viewer mark this item "This is correct"? The owner, their manager, or an admin/management holder; open items only. */
export function canDismissItem(v: FixViewer, item: FixItemRef): Decision {
  // Nobody signs off their own attendance day, whatever their role.
  if (item.recordType === "Attendance" && item.aboutUserIds?.some((id) => !!id && id === v.userId)) {
    return { ok: false, error: "This is about your own attendance, so someone else has to decide it." };
  }
  if (!canSeeOwner(v, item.ownerUserId)) return { ok: false, error: "You can only do this for your own items or your team's." };
  if (item.dismissedAt) return { ok: false, error: "This item is already marked as correct." };
  if (item.resolvedAt) return { ok: false, error: "This item is already fixed." };
  return { ok: true };
}

/** The reason, trimmed, or why it is not accepted. */
export function cleanReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (reason.length < MIN_REASON_LENGTH) {
    return { ok: false, error: `Please write why this is correct (at least ${MIN_REASON_LENGTH} characters).` };
  }
  return { ok: true, reason: reason.slice(0, MAX_REASON_LENGTH) };
}

/**
 * Whole India days since the item was first in a delivered reminder for its
 * current owner (FixListItem.firstNotifiedAt); null = not reminded yet. The
 * engine's own function, re-exported so the page and the digest agree.
 */
export { remindedDays };

/** Escalation by reminder age (same rule as the engine's escalationStage). Not reminded yet = OWNER. */
export function reminderStage(days: number | null): FixStage {
  return days == null ? "OWNER" : fixStage(days);
}

/** "new" (not reminded yet), "reminded today", "reminded 3 days". */
export function reminderText(days: number | null): string {
  if (days == null) return "new";
  return days <= 0 ? "reminded today" : `reminded ${ageText(days)}`;
}

/** "today", "1 day", "3 days". */
export function ageText(days: number): string {
  if (days <= 0) return "today";
  return days === 1 ? "1 day" : `${days} days`;
}

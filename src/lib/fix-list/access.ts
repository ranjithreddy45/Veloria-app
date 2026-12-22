// ============================================================
// Fix list: who may see what, and who may say "This is correct". Pure.
// The server builds a FixViewer (page-data.server.ts); the page and the
// dismiss action both ask these functions. Hiding a button is never the check.
// Spec: docs/fix-list/SPEC.md
// ============================================================

/** CRM roles that see every person's fix list. */
export const FIX_LIST_ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN"] as const;

/** "This is correct" needs a reason at least this long (trimmed). */
export const MIN_REASON_LENGTH = 10;
/** Longest reason kept. */
export const MAX_REASON_LENGTH = 500;

/** On "My team", items this many days old or more are highlighted (the manager is told from day 3). */
export const TEAM_HIGHLIGHT_DAYS = 3;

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
}

/** Admins and Management see "Everyone" and every dismissal. */
export function seesEveryone(v: FixViewer): boolean {
  return v.isManagement || (FIX_LIST_ADMIN_ROLES as readonly string[]).includes(v.role ?? "");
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

/** "today", "1 day", "3 days". */
export function ageText(days: number): string {
  if (days <= 0) return "today";
  return days === 1 ? "1 day" : `${days} days`;
}

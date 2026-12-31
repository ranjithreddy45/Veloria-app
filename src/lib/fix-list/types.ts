// ============================================================
// Fix list — the CRM chases the team until the data is right.
// SHARED CONTRACT for checks (checks/*), the engine (run.server.ts) and the
// page (/fix-list). Change it only together with all three.
// Spec: docs/fix-list/SPEC.md
// ============================================================

/** Stable ids. Never rename one: FixListItem rows are keyed on it. */
export const FIX_CHECK_KEYS = [
  "invoice_paid_not_covered", // invoice marked PAID but payments don't cover it
  "lead_paid_not_won", // lead has a payment but is not Won
  "lead_won_no_payment", // Won for 7+ days with no payment
  "overdue_no_followup", // overdue installment, no payment date / note in 3 days
  "leads_owned_by_leaver", // open leads owned by an inactive user
  "attendance_away_unapproved", // away-from-office punch not decided within a day
  "attendance_flag_unreviewed", // attendance guard flag not reviewed in 2 days
] as const;
export type FixCheckKey = (typeof FIX_CHECK_KEYS)[number];

/** One thing one person must fix, as a check finds it right now. */
export interface FixCandidate {
  checkKey: FixCheckKey;
  /** e.g. "Invoice", "Lead", "Payment", "Attendance" */
  recordType: string;
  /** The record the fix happens on. (checkKey, recordId) is unique. */
  recordId: string;
  /** The User who must fix it. Never null: a check that can't name one picks the fallback it documents. */
  ownerUserId: string;
  /** Short, staff-safe line. NEVER a full customer phone (maskPhoneName) and never a vendor cost. */
  label: string;
  /** App-relative link straight to where the fix happens, e.g. /leads/<id>. */
  href: string;
  /** When the problem began, if the data knows (payment date, punch time). Else the engine uses first-seen. */
  since?: Date | null;
}

export interface FixCheck {
  key: FixCheckKey;
  /** Plain-English heading shown in the digest and on the page, e.g. "Invoices marked Paid but not fully paid". */
  title: string;
  /** One sentence telling the person what "fixed" means. */
  howToFix: string;
  /** Read-only. Must never write. Returns every currently-open problem. */
  find(now: Date): Promise<FixFindResult>;
}

/**
 * What a check found. `skippedRecordIds` = records that are STILL a problem but
 * have no owner right now (e.g. Head of Sales not set). The engine keeps their
 * rows open and untouched — a skip is never treated as "fixed".
 */
export interface FixFindResult {
  candidates: FixCandidate[];
  skippedRecordIds: string[];
}

/**
 * Escalation stage by whole IST days since the person was FIRST REMINDED
 * (FixListItem.firstNotifiedAt), not since the data went wrong — so a backlog
 * item gives its owner 3 days before the manager hears, and 7 before the
 * 7 PM report. Null firstNotifiedAt = not reminded yet = OWNER.
 */
export type FixStage = "OWNER" | "MANAGER" | "OWNER_REPORT";

/** Delivery mode, from env FIX_LIST_MODE. Default "off". */
export type FixListMode = "off" | "preview" | "on";

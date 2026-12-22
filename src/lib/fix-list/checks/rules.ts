// ============================================================
// Fix list checks: the decision logic, pure (no database), so it is
// unit-tested. The *.server.ts checks load the rows and ask these.
// Spec: docs/fix-list/SPEC.md
// ============================================================

import { maskPhoneName } from "@/lib/crm/lead-name-mask";

export const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;

/** ₹1 either way is rounding, not a missing payment (spec). */
export const PAID_TOLERANCE = 1;
/** Won this many days with no payment = a problem (spec). */
export const WON_NO_PAYMENT_DAYS = 7;
/** Overdue with no follow-up for this many days = a problem (spec). */
export const OVERDUE_QUIET_DAYS = 3;
/** An away punch must be decided within this many days (spec). */
export const AWAY_DECIDE_DAYS = 1;
/** A flagged punch must be reviewed within this many days (spec). */
export const FLAG_REVIEW_DAYS = 2;

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY_MS);

/** ₹45,000 (en-IN, whole rupees). */
export function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

/** "12 Dec" in India time. */
export function istShortDate(d: Date): string {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${t.getUTCDate()} ${months[t.getUTCMonth()]}`;
}

/** Start of the India day after this "YYYY-MM-DD": the moment a step due that day is overdue. */
export function overdueFrom(dueKey: string): Date {
  return new Date(Date.parse(`${dueKey}T00:00:00+05:30`) + DAY_MS);
}

/**
 * A staff-safe name for a lead or customer: the contact's name, else the
 * company, else the lead title. A name that is a phone number is masked.
 */
export function safeName(
  contact: { firstName?: string | null; lastName?: string | null; company?: string | null } | null | undefined,
  title?: string | null,
): string {
  const n = [contact?.firstName, contact?.lastName].filter(Boolean).join(" ").trim();
  return maskPhoneName(n || contact?.company?.trim() || title?.trim() || "Lead") ?? "Lead";
}

/** "PROPOSAL_SENT" → "Proposal sent". */
export function statusName(s: string): string {
  const t = s.toLowerCase().replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// ------------------------------------------------------------ money

/** Sum of the recorded (COMPLETED) payments, in rupees. */
export function recordedTotal(payments: readonly { amount: unknown }[]): number {
  return payments.reduce((n, p) => n + (Number(p.amount) || 0), 0);
}

/** Invoice marked PAID whose recorded payments fall short of its total by more than ₹1. */
export function isUnderCovered(total: number, recorded: number, tolerance = PAID_TOLERANCE): boolean {
  return total > 0 && recorded < total - tolerance;
}

// ------------------------------------------------------------ won, no payment

/**
 * Owner decision, 22 Dec 2026: "Won, no payment" counts only leads won on or
 * after 1 October 2026 (India time). Older wins were often paid before payments
 * were recorded in the CRM, so they are not chased.
 */
export const WON_NO_PAYMENT_FROM = new Date("2026-09-30T18:30:00.000Z"); // 1 Oct 2026 00:00 IST

/** True when a Won lead's won date is inside the owner's window (on/after WON_NO_PAYMENT_FROM). */
export function wonInWindow(wonAt: Date | null | undefined, from: Date = WON_NO_PAYMENT_FROM): boolean {
  return !!wonAt && wonAt.getTime() >= from.getTime();
}

/**
 * When a Won lead with no payment becomes a problem: its won date + 7 days.
 * Null = no won date known (Lead.wonAt, else Deal.wonDate), so it is skipped:
 * the date is never guessed.
 */
export function wonNoPaymentSince(wonAt: Date | null | undefined, days = WON_NO_PAYMENT_DAYS): Date | null {
  return wonAt ? addDays(wonAt, days) : null;
}

// ------------------------------------------------------------ overdue, no follow-up

/**
 * When an overdue payment's quiet period ran out: 3 days after the later of
 * "it became overdue" and the last follow-up (a payment recorded or edited, a
 * note or call on the lead, an edit on the invoice). It is a problem once this
 * moment has passed.
 */
export function followUpDeadline(overdueSince: Date, lastActivityAt: Date | null | undefined, days = OVERDUE_QUIET_DAYS): Date {
  const from = lastActivityAt && lastActivityAt > overdueSince ? lastActivityAt : overdueSince;
  return addDays(from, days);
}

/** The latest of these moments; null when there are none. */
export function latest(...dates: (Date | null | undefined)[]): Date | null {
  let out: Date | null = null;
  for (const d of dates) if (d && (!out || d > out)) out = d;
  return out;
}

// ------------------------------------------------------------ attendance

/**
 * When an away-from-office punch started waiting for a decision. An away
 * check-in is saved as visitType FIELD (hr-attendance.actions checkIn) and
 * waits from check-in. An office check-in that became away at check-out
 * started waiting at check-out. A FIELD day whose check-in was already decided
 * (awayDecidedAt) and that went away again at a later check-out is waiting on
 * the check-out, not the old check-in.
 */
export function awayPendingSince(r: {
  visitType: string | null;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  createdAt: Date;
  awayDecidedAt?: Date | null;
}): Date {
  if (r.visitType === "FIELD") {
    if (r.awayDecidedAt && r.checkOutAt && r.checkOutAt > r.awayDecidedAt) return r.checkOutAt;
    return r.checkInAt ?? r.createdAt;
  }
  return r.checkOutAt ?? r.checkInAt ?? r.createdAt;
}

/**
 * When a punch was flagged for review. A day entered by hand is flagged when it
 * is saved: the latest ATTENDANCE_MANUAL_MARK log for the record (an existing
 * punch can be re-entered by hand later), else when the row last changed, else
 * when it was created. A punch is flagged at check-in (or, rarely, at
 * check-out, which the record can't tell apart: check-in time is used, so the
 * clock never starts late).
 */
export function flagRaisedAt(r: {
  markedById: string | null;
  checkInAt: Date | null;
  createdAt: Date;
  updatedAt?: Date | null;
  manualMarkAt?: Date | null;
}): Date {
  if (r.markedById) return r.manualMarkAt ?? r.updatedAt ?? r.createdAt;
  return r.checkInAt ?? r.createdAt;
}

export interface DeciderInput {
  /** The login whose attendance it is. */
  subjectUserId: string | null;
  /** Who entered the day by hand: they can't check it either. */
  markedById: string | null;
  /**
   * The subject could approve attendance themselves (hr:approve / hr:admin, or
   * an HR or Management HR-ops role): only Management decides theirs.
   */
  subjectIsApprover: boolean;
  /** The subject's reporting manager, if they can act on the review page (hr:write / hr:admin). */
  reviewingManagerId?: string | null;
  /** Active HR Head role holders, in preference order. */
  hrHeadIds: readonly string[];
  /** Active Management then CEO role holders, in preference order. */
  managementIds: readonly string[];
}

/**
 * Who must decide a punch, by the attendance guard's rules (mayDecideAttendance
 * in src/lib/hr/attendance-guard.ts): never the person themselves or whoever
 * entered the day; an approver's own goes to Management; otherwise the
 * reporting manager when they can review, else the HR Head, else Management.
 * Null = nobody can.
 */
export function pickAttendanceDecider(p: DeciderInput): string | null {
  const blocked = new Set([p.subjectUserId, p.markedById].filter((x): x is string => !!x));
  const first = (ids: readonly string[]) => ids.find((id) => !blocked.has(id)) ?? null;
  if (p.subjectIsApprover) return first(p.managementIds);
  if (p.reviewingManagerId && !blocked.has(p.reviewingManagerId)) return p.reviewingManagerId;
  return first(p.hrHeadIds) ?? first(p.managementIds);
}

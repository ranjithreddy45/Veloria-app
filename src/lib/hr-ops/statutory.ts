// ============================================================
// Statutory due dates (KPI 6, D121). Where the law fixes the day, the due
// date is worked out from the filing type and month rather than typed by the
// person scored on meeting it. Pure.
//
//  • PF (ECR and payment): the 15th of the following month.
//  • ESI contribution: the 15th of the following month.
//  • PT (Karnataka, where the companies are registered): the 20th of the following month.
//  • LWF and Shops & Establishments vary by state and by return: no fixed rule,
//    so the date is typed — and an HR Head's typed date needs management
//    confirmation before it counts (owner question 37 confirms these rules).
// ============================================================

import { nextMonthKey } from "./scorecard";

export const FILING_KINDS = ["PF", "ESI", "PT", "LWF", "SE"] as const;
export type FilingKind = (typeof FILING_KINDS)[number];

const DUE_DAY: Partial<Record<FilingKind, number>> = { PF: 15, ESI: 15, PT: 20 };

/** The due day ("YYYY-MM-DD") for a filing type and the month it covers; null when it must be typed. */
export function statutoryDueDayKey(kind: FilingKind, periodKey: string): string | null {
  const day = DUE_DAY[kind];
  if (!day) return null;
  return `${nextMonthKey(periodKey)}-${String(day).padStart(2, "0")}`;
}

/**
 * Picks the due date for a new filing. A rule-fixed date always wins over a
 * typed one; a typed date is used only where there is no rule, and then
 * `typed` is true (the caller decides whether it needs confirmation).
 */
export function filingDueDate(kind: FilingKind, periodKey: string, typedDayKey: string | null | undefined): { dayKey: string; typed: boolean } | { error: string } {
  const fixed = statutoryDueDayKey(kind, periodKey);
  if (fixed) return { dayKey: fixed, typed: false };
  if (!typedDayKey || !/^\d{4}-\d{2}-\d{2}$/.test(typedDayKey)) return { error: `Pick the due date: ${kind} has no fixed statutory day.` };
  return { dayKey: typedDayKey, typed: true };
}

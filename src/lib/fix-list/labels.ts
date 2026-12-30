// ============================================================
// Fix list: the plain-English heading and "what fixed means" line of every
// check. Plain data, safe for the page and for client code (the checks
// themselves are server-only). The checks may import this so the digest and
// the page always say the same thing.
// Spec: docs/fix-list/SPEC.md
// ============================================================

import { FIX_CHECK_KEYS, type FixCheckKey } from "./types";

export interface FixCheckLabel {
  title: string;
  howToFix: string;
  /** A few words, for table columns. */
  short: string;
}

export const FIX_CHECK_LABELS: Readonly<Record<FixCheckKey, FixCheckLabel>> = {
  invoice_paid_not_covered: {
    title: "Invoices marked Paid but not fully paid",
    howToFix: "Record the missing payment with its date, or correct the invoice status if it was marked Paid by mistake.",
    short: "Paid, not covered",
  },
  lead_paid_not_won: {
    title: "Leads with a payment that are not Won",
    howToFix: "The customer has paid: mark the lead as Won.",
    short: "Paid, not Won",
  },
  lead_won_no_payment: {
    title: "Won leads with no payment for 7+ days",
    howToFix: "Record the advance the customer paid, or move the lead back if the customer has not paid.",
    short: "Won, no payment",
  },
  overdue_no_followup: {
    title: "Overdue payments with no follow-up",
    howToFix: "Call the customer, then add the date they will pay or a note on the payment.",
    short: "Overdue, no follow-up",
  },
  leads_owned_by_leaver: {
    title: "Open leads owned by someone who has left",
    howToFix: "Give each lead to a salesperson who is still here.",
    short: "Leaver's leads",
  },
  attendance_away_unapproved: {
    title: "Away-from-office punches waiting for a decision",
    howToFix: "Check with the person's manager, then approve or reject the punch.",
    short: "Away punch",
  },
  attendance_flag_unreviewed: {
    title: "Attendance flags not reviewed",
    howToFix: "Open the flag, check the photo and place, and mark it reviewed.",
    short: "Attendance flag",
  },
};

/** Is this string one of the check keys? (FixListItem.checkKey is a plain string.) */
export function isFixCheckKey(key: string): key is FixCheckKey {
  return (FIX_CHECK_KEYS as readonly string[]).includes(key);
}

/** The label for a stored check key; an unknown key (a retired check) still gets a heading. */
export function fixCheckLabel(key: string): FixCheckLabel {
  return isFixCheckKey(key) ? FIX_CHECK_LABELS[key] : { title: key.replace(/_/g, " "), howToFix: "Open the record and correct it.", short: key.replace(/_/g, " ") };
}

/** Order for grouping: the order of FIX_CHECK_KEYS, unknown keys last. */
export function fixCheckOrder(key: string): number {
  const i = (FIX_CHECK_KEYS as readonly string[]).indexOf(key);
  return i === -1 ? FIX_CHECK_KEYS.length : i;
}

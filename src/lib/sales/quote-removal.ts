// ============================================================
// Taking a wrong quotation off: the reasons and the wording, with no database
// in them. Safe in client components and tests.
// ============================================================

import type { Reason } from "@/lib/sales-ops/rules";

/** Why a quotation is removed. "Other" needs a note. */
export const REMOVE_QUOTE_REASONS: readonly Reason[] = [
  { value: "WRONG_PRICE", label: "Wrong price or items" },
  { value: "DUPLICATE", label: "Duplicate" },
  { value: "NOT_NEEDED", label: "Older one, not needed" },
  { value: "WRONG_CUSTOMER", label: "Wrong customer or event" },
  { value: "PLAN_CHANGED", label: "Customer changed the plan" },
  { value: "OTHER", label: "Other" },
];

export const REMOVE_REASON_NEEDED = "Pick a reason for removing the quotation.";

/** What the dialog shows before anything happens. */
export interface QuoteRemovalCheck {
  quoteNumber: string;
  /** Why it can't be removed. Empty = it can. */
  blockers: string[];
  /** Unpaid invoices that will be cancelled with it. */
  invoices: { invoiceNumber: string; total: number }[];
  /** This is the lead's live quotation. */
  isLive: boolean;
  /** The quotation the lead is left with, null when none. */
  nextLive: string | null;
}

export interface RemovedQuoteRow {
  id: string;
  quoteNumber: string;
  leadId: string | null;
  clientName: string | null;
  grandTotal: number;
  reason: string;
  note: string | null;
  cancelledInvoice: string | null;
  removedByName: string | null;
  /** ISO */
  removedAt: string;
}

/** VG-Q-00275 -> 275; anything else -> 0. */
export function quoteSeq(quoteNumber: string | null | undefined): number {
  return Number(/^VG-Q-(\d+)$/.exec(quoteNumber ?? "")?.[1] ?? 0);
}

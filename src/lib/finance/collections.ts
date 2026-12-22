// ============================================================
// Collections: what is owed, when each part falls due, and whether the
// customer paid it on time. Pure (no database): safe on server and client.
//
// Owner, 21 Dec 2026: "How do we know if the team is collecting the payment on
// time? … How much is collected, how much is pending and their timelines?"
//
// The unit is one PAYMENT STEP: each instalment of an invoice's plan (30% on
// booking, 50% 15 days before the event, 20% 2 days before), or the whole
// invoice when it has no plan. The money received is spread over the steps
// oldest-due first, exactly as the payment allocator does
// (coverageByInstallment), so "unpaid on this step" agrees with the invoice.
//
// Dates are India days ("YYYY-MM-DD"). A step is due at the END of its day, so
// it is overdue from the next morning. A step can never be due before the
// invoice existed: a part payment dated before a late booking was raised is
// due the day the invoice was raised.
//
// "Paid on time" compares the day the payments first covered the step with its
// due day. The payment's date is Payment.paidAt: the "Date paid" staff enter,
// or the moment it was recorded.
// ============================================================

import { coverageByInstallment } from "@/lib/finance/quote-invoice-figures";
import { isCollectibleInvoice } from "@/lib/finance/issued-invoices";
import { istDayKey } from "@/lib/crm/ist-month";

export interface CollectInvoiceInput {
  id: string;
  number: string;
  status: string;
  total: number;
  /** Invoice.paidAmount: what the allocator spreads over the plan. */
  paid: number;
  createdAt: Date;
  dueDate: Date;
  eventDate: Date | null;
  ownerId: string | null;
  venueId: string | null;
  customer: string | null;
  installments: { id: string; label: string; amount: number; dueDate: Date; order: number }[];
  /** COMPLETED payments only. */
  payments: { amount: number; at: Date }[];
}

export interface PaymentStep {
  invoiceId: string;
  invoiceNumber: string;
  customer: string | null;
  /** "Booking advance", "Part payment", "Final balance", "Full amount". */
  step: string;
  amount: number;
  unpaid: number;
  /** India day the step is due (end of that day). */
  dueKey: string;
  /** Days past the due day; 0 or less = not overdue yet. */
  daysOverdue: number;
  /** India day the payments first covered it; null = not covered yet. */
  paidKey: string | null;
  ownerId: string | null;
  venueId: string | null;
  eventKey: string | null;
  eventOver: boolean;
  /** The invoice can still be collected (SENT, PARTIALLY_PAID, OVERDUE). */
  open: boolean;
}

const DAY = 86_400_000;
const keyDays = (k: string) => Math.round(Date.parse(`${k}T00:00:00Z`) / DAY);
export const daysBetweenKeys = (from: string, to: string) => keyDays(to) - keyDays(from);

/** "Booking advance (30%) — On the day of booking — blocks the slot" → "Booking advance". */
export function stepName(label: string): string {
  const s = label.split("—")[0]!.split("(")[0]!.trim();
  return s || label.trim() || "Payment";
}

/** Every payment step of one invoice. Cancelled, draft and refunded invoices have none. */
export function paymentSteps(inv: CollectInvoiceInput, todayKey: string): PaymentStep[] {
  if (inv.status === "DRAFT" || inv.status === "CANCELLED" || inv.status === "REFUNDED") return [];
  const open = isCollectibleInvoice(inv.status);
  const plan = inv.installments.length
    ? inv.installments
    : [{ id: `${inv.id}:whole`, label: "Full amount", amount: inv.total, dueDate: inv.dueDate, order: 0 }];
  const sorted = [...plan].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.order - b.order);
  const covered = coverageByInstallment(sorted, inv.paid);
  const pays = [...inv.payments].sort((a, b) => a.at.getTime() - b.at.getTime());
  const madeKey = istDayKey(inv.createdAt);
  const eventKey = inv.eventDate ? istDayKey(inv.eventDate) : null;

  let need = 0;
  return sorted.map((s) => {
    need += s.amount;
    let unpaid = Math.max(0, Math.round((s.amount - (covered.get(s.id) ?? 0)) * 100) / 100);
    // A PAID invoice owes nothing, whatever the plan rows say.
    if (!open) unpaid = 0;
    let sum = 0;
    let paidKey: string | null = null;
    for (const p of pays) {
      sum += p.amount;
      if (sum >= need - 1) {
        paidKey = istDayKey(p.at);
        break;
      }
    }
    // Settled with no payment covering it (e.g. marked paid by an adjustment):
    // owed nothing, but there is no real paid date, so it is left out of "paid on time".
    const stepKey = istDayKey(s.dueDate);
    const dueKey = stepKey < madeKey ? madeKey : stepKey;
    return {
      invoiceId: inv.id,
      invoiceNumber: inv.number,
      customer: inv.customer,
      step: inv.installments.length ? stepName(s.label) : "Full amount",
      amount: s.amount,
      unpaid: unpaid <= 1 ? 0 : unpaid,
      dueKey,
      daysOverdue: daysBetweenKeys(dueKey, todayKey),
      paidKey: unpaid <= 1 ? paidKey : null,
      ownerId: inv.ownerId,
      venueId: inv.venueId,
      eventKey,
      eventOver: !!eventKey && eventKey < todayKey,
      open,
    };
  });
}

export const AGE_BANDS = [
  { key: "1-7", label: "1–7 days", from: 1, to: 7 },
  { key: "8-30", label: "8–30 days", from: 8, to: 30 },
  { key: "31-60", label: "31–60 days", from: 31, to: 60 },
  { key: "60+", label: "Over 60 days", from: 61, to: Infinity },
] as const;

/** How far back "paid on time" looks. */
export const ON_TIME_DAYS = 90;
/** Weeks shown on the timeline; anything later goes in one last bar. */
export const TIMELINE_WEEKS = 8;

export interface OnTime {
  onTime: number;
  late: number;
  /** Fell due and still not paid. */
  unpaid: number;
  total: number;
  /** Whole percent, or null when nothing fell due. */
  pct: number | null;
}

export interface CollectionsSummary {
  outstanding: number;
  outstandingInvoices: number;
  overdue: number;
  overdueSteps: number;
  overdueInvoices: number;
  /** Overdue money on events that are already over. */
  overdueAfterEvent: number;
  dueNext7: number;
  dueNext30: number;
  /** Unpaid money by the week it falls due: this week, next week, … then "later". */
  weeks: number[];
  ageing: { key: string; label: string; amount: number; count: number }[];
  onTime: OnTime;
}

const isOverdue = (s: PaymentStep) => s.unpaid > 0 && s.daysOverdue > 0;
const round = (n: number) => Math.round(n);

/** Of the steps that fell due in the last ON_TIME_DAYS days: paid by the due day, paid later, or still unpaid. */
export function onTimeOf(steps: readonly PaymentStep[], todayKey: string): OnTime {
  let onTime = 0;
  let late = 0;
  let unpaid = 0;
  for (const s of steps) {
    const age = daysBetweenKeys(s.dueKey, todayKey);
    if (age < 1 || age > ON_TIME_DAYS) continue; // not due yet (today counts tomorrow), or too old
    if (s.unpaid > 0) unpaid++;
    else if (!s.paidKey) continue; // settled without a dated payment
    else if (s.paidKey <= s.dueKey) onTime++;
    else late++;
  }
  const total = onTime + late + unpaid;
  return { onTime, late, unpaid, total, pct: total ? Math.round((onTime / total) * 100) : null };
}

export function summarizeCollections(steps: readonly PaymentStep[], todayKey: string): CollectionsSummary {
  const owed = steps.filter((s) => s.unpaid > 0);
  const overdue = owed.filter(isOverdue);
  const coming = owed.filter((s) => s.daysOverdue <= 0);
  const weeks = Array.from({ length: TIMELINE_WEEKS + 1 }, () => 0);
  for (const s of coming) weeks[Math.min(Math.floor(-s.daysOverdue / 7), TIMELINE_WEEKS)] += s.unpaid;
  const sum = (xs: readonly PaymentStep[]) => round(xs.reduce((n, s) => n + s.unpaid, 0));
  return {
    outstanding: sum(owed),
    outstandingInvoices: new Set(owed.map((s) => s.invoiceId)).size,
    overdue: sum(overdue),
    overdueSteps: overdue.length,
    overdueInvoices: new Set(overdue.map((s) => s.invoiceId)).size,
    overdueAfterEvent: sum(overdue.filter((s) => s.eventOver)),
    dueNext7: sum(coming.filter((s) => -s.daysOverdue < 7)),
    dueNext30: sum(coming.filter((s) => -s.daysOverdue < 30)),
    weeks: weeks.map(round),
    ageing: AGE_BANDS.map((b) => {
      const xs = overdue.filter((s) => s.daysOverdue >= b.from && s.daysOverdue <= b.to);
      return { key: b.key, label: b.label, amount: sum(xs), count: xs.length };
    }),
    onTime: onTimeOf(steps, todayKey),
  };
}

export interface CollectionsGroupRow {
  key: string | null;
  outstanding: number;
  overdue: number;
  overdueSteps: number;
  dueNext30: number;
  onTime: OnTime;
}

/** One row per salesperson or venue; rows with nothing owed and nothing due lately are left out. */
export function groupCollections(
  steps: readonly PaymentStep[],
  todayKey: string,
  keyOf: (s: PaymentStep) => string | null,
): CollectionsGroupRow[] {
  const groups = new Map<string | null, PaymentStep[]>();
  for (const s of steps) {
    const k = keyOf(s);
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return [...groups]
    .map(([key, xs]) => {
      const t = summarizeCollections(xs, todayKey);
      return { key, outstanding: t.outstanding, overdue: t.overdue, overdueSteps: t.overdueSteps, dueNext30: t.dueNext30, onTime: t.onTime };
    })
    .filter((r) => r.outstanding > 0 || r.onTime.total > 0)
    .sort((a, b) => b.overdue - a.overdue || b.outstanding - a.outstanding);
}

/** Overdue steps, oldest first. */
export function overdueSteps(steps: readonly PaymentStep[]): PaymentStep[] {
  return steps.filter(isOverdue).sort((a, b) => b.daysOverdue - a.daysOverdue || b.unpaid - a.unpaid);
}

/** Unpaid steps not yet overdue, soonest first. */
export function upcomingSteps(steps: readonly PaymentStep[]): PaymentStep[] {
  return steps.filter((s) => s.unpaid > 0 && s.daysOverdue <= 0).sort((a, b) => b.daysOverdue - a.daysOverdue || b.unpaid - a.unpaid);
}

// ------------------------------------------------------------
// Drill-downs: what each number on the panel opens (owner, 22 Dec 2026:
// "everything has to be clickable and connect to the right information").
// Each helper picks exactly the steps its number was summed from.
// ------------------------------------------------------------

/** One week bar (0 = this week … TIMELINE_WEEKS = "Later"), or "due in the next N days". */
export type ComingWindow = { week: number } | { days: number };

/** Is this unpaid, not-yet-overdue step inside the window? Same buckets as summarizeCollections. */
export function inComingWindow(s: PaymentStep, w: ComingWindow): boolean {
  if (!(s.unpaid > 0) || s.daysOverdue > 0) return false;
  const until = -s.daysOverdue;
  if ("days" in w) return until < w.days;
  return Math.min(Math.floor(until / 7), TIMELINE_WEEKS) === w.week;
}

/** Is this overdue step in the ageing band with this key ("1-7", "8-30", ...)? */
export function inAgeBand(s: PaymentStep, key: string): boolean {
  const b = AGE_BANDS.find((x) => x.key === key);
  return !!b && isOverdue(s) && s.daysOverdue >= b.from && s.daysOverdue <= b.to;
}

export type OnTimeResult = "on-time" | "late" | "unpaid";

/** The steps behind "Paid on time": due in the last ON_TIME_DAYS days, latest due first, with how each went. */
export function onTimeSteps<T extends PaymentStep>(steps: readonly T[], todayKey: string): (T & { result: OnTimeResult })[] {
  const out: (T & { result: OnTimeResult })[] = [];
  for (const s of steps) {
    const age = daysBetweenKeys(s.dueKey, todayKey);
    if (age < 1 || age > ON_TIME_DAYS) continue;
    if (s.unpaid > 0) out.push({ ...s, result: "unpaid" });
    else if (!s.paidKey) continue;
    else out.push({ ...s, result: s.paidKey <= s.dueKey ? "on-time" : "late" });
  }
  return out.sort((a, b) => (a.dueKey < b.dueKey ? 1 : a.dueKey > b.dueKey ? -1 : 0));
}

export interface OwedBooking {
  invoiceId: string;
  invoiceNumber: string;
  customer: string | null;
  ownerId: string | null;
  venueId: string | null;
  unpaid: number;
  overdue: number;
  /** The next unpaid step's due day (the oldest, if some are overdue). */
  nextDueKey: string;
  eventKey: string | null;
  eventOver: boolean;
}

/** The bookings behind "Still to collect": one row per invoice with money owed, most owed first. */
export function owedBookings(steps: readonly PaymentStep[]): OwedBooking[] {
  const by = new Map<string, OwedBooking>();
  for (const s of steps) {
    if (!(s.unpaid > 0)) continue;
    const row = by.get(s.invoiceId) ?? {
      invoiceId: s.invoiceId,
      invoiceNumber: s.invoiceNumber,
      customer: s.customer,
      ownerId: s.ownerId,
      venueId: s.venueId,
      unpaid: 0,
      overdue: 0,
      nextDueKey: s.dueKey,
      eventKey: s.eventKey,
      eventOver: s.eventOver,
    };
    row.unpaid += s.unpaid;
    if (isOverdue(s)) row.overdue += s.unpaid;
    if (s.dueKey < row.nextDueKey) row.nextDueKey = s.dueKey;
    by.set(s.invoiceId, row);
  }
  return [...by.values()]
    .map((r) => ({ ...r, unpaid: round(r.unpaid), overdue: round(r.overdue) }))
    .sort((a, b) => b.unpaid - a.unpaid || (a.nextDueKey < b.nextDueKey ? -1 : 1));
}

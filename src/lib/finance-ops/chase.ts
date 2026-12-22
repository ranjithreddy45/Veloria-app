// ============================================================
// finance-ops step 3: what has slipped, and when it reaches whom (spec §5).
// Pure: the server loads the facts and the time, this decides. Unit-tested in
// chase.test.ts; the runner (server/chase-runner.ts) stores and sends.
//
// Every time is in Finance's working calendar: 10:00–19:00, Sunday off
// (spec §5, owner decision 4), using the shared HR-ops calendar service.
// ============================================================

import { PAYMENT_TERMS } from "@/lib/sales/quotation-calc";
import {
  addWorkingDays,
  istDayKey,
  istTime,
  isWorkingDay,
  nextWorkingMoment,
  shiftDayKey,
  workingWindow,
  type WorkCalendar,
} from "@/lib/hr-ops/calendar";
import { rupees } from "./checks";

export const FINANCE_CALENDAR: WorkCalendar = { workStart: "10:00", workEnd: "19:00", weeklyOffs: [0] };

/** Times of day from spec §5 and the screens. */
export const CLOSE_BY = "18:30";
export const MD_CLOSE_ESCALATION = "10:30";
export const MD_SUMMARY_AT = "11:00";
export const FINANCE_DIGEST_AT = "10:00";
/** Customer reminders go out at this time on the reminder day. */
export const CUSTOMER_REMINDER_AT = "10:00";
/** Customer reminders are written and sent only from 10:00 to 19:00 IST, any day of the week. */
export const CUSTOMER_REMINDER_UNTIL = "19:00";

/** Is `now` inside the customer-message window (10:00–19:00 IST, any day)? */
export function inCustomerWindow(now: Date): boolean {
  const day = istDayKey(now);
  return now >= istTime(day, CUSTOMER_REMINDER_AT) && now < istTime(day, CUSTOMER_REMINDER_UNTIL);
}

/** A real calendar day written YYYY-MM-DD (refuses 2027-02-31, 2027-13-01 and the like). */
export function isRealDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

const TOL = 0.5; // rupee rounding

export type ChaseRule =
  | "LOW_PAID_15"
  | "BALANCE_3"
  | "EVENT_OVER"
  | "CREDIT_OVERDUE"
  | "RECEIPT_UNMATCHED"
  | "BANK_UNMATCHED"
  | "CASH_NOT_DEPOSITED"
  | "CLOSE_MISSING"
  | "BILL_NO_PROOF"
  | "BILL_DUE_SOON"
  | "DUPLICATE_BILL";

/** What Finance's one main button does for each rule. */
export const RULE_DO: Record<ChaseRule, { label: string; kind: "CALL" | "CLOSE" | "ASK" | "RESOLVE" }> = {
  LOW_PAID_15: { label: "Call", kind: "CALL" },
  BALANCE_3: { label: "Call", kind: "CALL" },
  EVENT_OVER: { label: "Call", kind: "CALL" },
  CREDIT_OVERDUE: { label: "Call", kind: "CALL" },
  RECEIPT_UNMATCHED: { label: "Explain in daily close", kind: "CLOSE" },
  BANK_UNMATCHED: { label: "Explain in daily close", kind: "CLOSE" },
  CASH_NOT_DEPOSITED: { label: "Explain in daily close", kind: "CLOSE" },
  CLOSE_MISSING: { label: "Open daily close", kind: "CLOSE" },
  BILL_NO_PROOF: { label: "Ask", kind: "ASK" },
  BILL_DUE_SOON: { label: "Add to a run", kind: "CLOSE" },
  DUPLICATE_BILL: { label: "Not a duplicate", kind: "RESOLVE" },
};

/** MD messages sent at once rather than in the 11:00 summary (spec §5, last bullet). */
export const IMMEDIATE_MD_RULES = new Set<ChaseRule>(["BALANCE_3", "CASH_NOT_DEPOSITED"]);

export interface ChaseIntent {
  key: string;
  rule: ChaseRule;
  entityType: string;
  entityId: string;
  occurrence: string;
  title: string;
  detail: string | null;
  amount: number | null;
  eventDay: string | null;
  link: string;
  /** Finance should have acted by. */
  dueAt: Date;
  /** It reaches the MD from (null: never). */
  mdAt: Date | null;
  /** The intent exists from this moment (the runner ignores it before). */
  from: Date;
}

const key = (rule: string, entityId: string, occurrence: string) => `${rule}|${entityId}|${occurrence}`;

// ------------------------------------------------------------
// Calendar helpers
// ------------------------------------------------------------

/** The first working day strictly after `dayKey`. */
export function workingDayAfter(cal: WorkCalendar, dayKey: string): string {
  let d = shiftDayKey(dayKey, 1);
  for (let i = 0; i < 400 && !isWorkingDay(cal, d); i++) d = shiftDayKey(d, 1);
  return d;
}

/** The working day on or after `dayKey`. */
export function workingDayOnOrAfter(cal: WorkCalendar, dayKey: string): string {
  return isWorkingDay(cal, dayKey) ? dayKey : workingDayAfter(cal, dayKey);
}

/** The working day on or before `dayKey`. */
export function workingDayOnOrBefore(cal: WorkCalendar, dayKey: string): string {
  let d = dayKey;
  for (let i = 0; i < 400 && !isWorkingDay(cal, d); i++) d = shiftDayKey(d, -1);
  return d;
}

/** A @db.Date column (stored as UTC midnight) as its YYYY-MM-DD calendar day. */
export const dbDay = (d: Date) => d.toISOString().slice(0, 10);

/** "HH:MM" on that day (IST). */
export const at = (dayKey: string, hhmm: string) => istTime(dayKey, hhmm);

/** End of the working day that contains (or follows) `moment`. */
export function endOfWorkingDay(cal: WorkCalendar, moment: Date): Date {
  const start = nextWorkingMoment(cal, moment);
  return workingWindow(cal, istDayKey(start))!.end;
}

/** Calendar days from `fromDay` to `toDay` (both YYYY-MM-DD). */
export function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000);
}

export function dayLabel(dayKey: string): string {
  return new Date(`${dayKey}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

const later = (a: Date, b: Date) => (a > b ? a : b);

// ------------------------------------------------------------
// Money owed for events
// ------------------------------------------------------------

export interface EventDueFacts {
  invoiceId: string;
  /** IST day of the event (DECISIONS F6), or null when no date is known. */
  eventDay: string | null;
  total: number;
  paid: number;
  balance: number;
  createdAt: Date;
  /** Pending and paid instalments; empty = the shared PAYMENT_TERMS. */
  installments: { amount: number; dueDay: string }[];
  /** A corporate purchase order with credit approved by the MD (spec §4). */
  credit: { creditDay: string } | null;
  /** Short description shown to Finance, e.g. "Wedding at Hall A". */
  label: string;
}

/**
 * How much should have been paid by `day` (cumulative). Uses the invoice's own
 * instalments; without any, the shared 30/50/20 PAYMENT_TERMS (DECISIONS F11).
 */
export function cumulativeDueBy(e: EventDueFacts, day: string): number {
  if (e.installments.length) return e.installments.filter((i) => i.dueDay <= day).reduce((t, i) => t + i.amount, 0);
  if (!e.eventDay) return 0;
  let pct = 0;
  for (const t of PAYMENT_TERMS) {
    const due = t.daysBeforeEvent == null ? null : shiftDayKey(e.eventDay, -t.daysBeforeEvent);
    if (due == null || day >= due) pct += t.pct;
  }
  return (e.total * pct) / 100;
}

/** The 15-day instalment: everything due by 15 days before the event (F11). */
export function dueBy15(e: EventDueFacts): number {
  return e.eventDay ? cumulativeDueBy(e, shiftDayKey(e.eventDay, -15)) : 0;
}

/** Chasing for one event's money (spec §5 rows 1–3, and the credit rule in §4). */
export function chaseEvent(e: EventDueFacts, now: Date, cal: WorkCalendar = FINANCE_CALENDAR): ChaseIntent[] {
  if (!(e.balance > TOL) || !e.eventDay) return [];
  const today = istDayKey(now);
  const link = `/invoices/${e.invoiceId}`;
  const base = { entityType: "Invoice", entityId: e.invoiceId, eventDay: e.eventDay, link };

  // Corporate credit: due on the credit date, never "late" before it.
  if (e.credit) {
    if (today <= e.credit.creditDay) return [];
    const slip = at(workingDayAfter(cal, e.credit.creditDay), cal.workStart);
    return [{
      ...base, key: key("CREDIT_OVERDUE", e.invoiceId, e.credit.creditDay), rule: "CREDIT_OVERDUE", occurrence: e.credit.creditDay,
      title: "Credit date passed, money due", detail: `${e.label}. Credit date ${dayLabel(e.credit.creditDay)}`, amount: e.balance,
      from: slip, dueAt: endOfWorkingDay(cal, slip), mdAt: addWorkingDays(cal, slip, 3),
    }];
  }

  const daysTo = daysBetween(today, e.eventDay);
  if (daysTo < 0) {
    // Event over, money still due: call the next working day; MD after 3 working days.
    const slip = at(workingDayAfter(cal, e.eventDay), cal.workStart);
    return [{
      ...base, key: key("EVENT_OVER", e.invoiceId, e.eventDay), rule: "EVENT_OVER", occurrence: e.eventDay,
      title: "Event over, money due", detail: `${e.label}, held ${dayLabel(e.eventDay)}`, amount: e.balance,
      from: slip, dueAt: endOfWorkingDay(cal, slip), mdAt: addWorkingDays(cal, slip, 3),
    }];
  }
  if (daysTo <= 3) {
    // Balance unpaid 3 days before: call the same day; the MD 2 days before (pay by a date, or allow).
    const slip = nextWorkingMoment(cal, later(at(shiftDayKey(e.eventDay, -3), "00:00"), e.createdAt));
    const md = later(at(shiftDayKey(e.eventDay, -2), cal.workStart), later(e.createdAt, at(shiftDayKey(e.eventDay, -3), "00:00")));
    return [{
      ...base, key: key("BALANCE_3", e.invoiceId, e.eventDay), rule: "BALANCE_3", occurrence: e.eventDay,
      title: daysTo === 0 ? "Event today, not fully paid" : `Event in ${daysTo} ${daysTo === 1 ? "day" : "days"}, not fully paid`,
      detail: `${e.label}, ${dayLabel(e.eventDay)}`, amount: e.balance,
      from: later(at(shiftDayKey(e.eventDay, -3), "00:00"), e.createdAt), dueAt: endOfWorkingDay(cal, slip), mdAt: md,
    }];
  }
  if (daysTo <= 15) {
    // The 15-day instalment unpaid (spec "less than 75% paid", DECISIONS F11): call the same day; MD after 3 working days.
    const owed = dueBy15(e) - e.paid;
    if (owed <= TOL) return [];
    const from = later(at(shiftDayKey(e.eventDay, -15), "00:00"), e.createdAt);
    const slip = nextWorkingMoment(cal, from);
    return [{
      ...base, key: key("LOW_PAID_15", e.invoiceId, e.eventDay), rule: "LOW_PAID_15", occurrence: e.eventDay,
      title: "Part payment not received", detail: `${e.label}, ${dayLabel(e.eventDay)}. ${rupees(owed)} was due 15 days before`, amount: owed,
      from, dueAt: endOfWorkingDay(cal, slip), mdAt: addWorkingDays(cal, slip, 3),
    }];
  }
  return [];
}

// ------------------------------------------------------------
// Customer reminders: 15, 7 and 3 days before the event
// ------------------------------------------------------------

export const REMINDER_STAGES = [15, 7, 3] as const;

export interface CustomerReminderIntent {
  invoiceId: string;
  stage: number;
  eventDay: string;
  amount: number;
  dueDay: string | null;
  link: string;
  text: string;
  /** When the event reached this stage. Sent only if that was after sending was switched on. */
  reachedAt: Date;
}

/**
 * The reminder due now, if any: the latest stage reached (15 → 7 → 3 days
 * before), from 10:00 on that day until the event. Only one per stage ever
 * goes (the table is unique on invoice + stage); none once the balance is paid,
 * none for a corporate customer on credit, none after the event.
 */
export function customerReminder(e: EventDueFacts, now: Date, appUrl: string): CustomerReminderIntent | null {
  if (!(e.balance > TOL) || !e.eventDay || e.credit) return null;
  const today = istDayKey(now);
  const daysTo = daysBetween(today, e.eventDay);
  if (daysTo < 0) return null;
  const stage = REMINDER_STAGES.find((s, i) => daysTo <= s && daysTo > (REMINDER_STAGES[i + 1] ?? -1));
  if (stage == null) return null;
  // Only in the day-time window, whatever the day (never at night).
  if (!inCustomerWindow(now)) return null;
  let amount = e.balance;
  let dueDay: string | null = shiftDayKey(e.eventDay, -PAYMENT_TERMS[PAYMENT_TERMS.length - 1].daysBeforeEvent!);
  if (stage > 3) {
    const owed15 = Math.min(e.balance, dueBy15(e) - e.paid);
    if (owed15 > TOL) {
      amount = owed15;
      dueDay = shiftDayKey(e.eventDay, -15);
    }
  }
  if (dueDay < today) dueDay = today;
  const link = `${appUrl.replace(/\/$/, "")}/pay/${encodeURIComponent(e.invoiceId)}`;
  const text = reminderText(reminderTemplateParams({ amount, dueDay, eventDay: e.eventDay, link }));
  // When the event reached this stage: 10:00 on the stage day, or when the invoice was raised if later.
  const reachedAt = later(at(shiftDayKey(e.eventDay, -stage), CUSTOMER_REMINDER_AT), e.createdAt);
  return { invoiceId: e.invoiceId, stage, eventDay: e.eventDay, amount, dueDay, link, text, reachedAt };
}

/**
 * The WhatsApp template body as submitted (owner, 23 Dec): name
 * vg_payment_due_reminder, Utility, English (en). The values are positional:
 * sendWhatsApp turns Object.values(params) into {{1}}..{{4}}, so the order of
 * the keys below IS the order in the template. Do not reorder.
 * WhatsApp rejects a body that ends with a variable, so "Thank you." follows
 * the link on its own line; no full stop touches the link.
 */
export const REMINDER_TEMPLATE_BODY = "Veloria Grand: a payment of {{1}} is due by {{2}} for your event on {{3}}. Pay here: {{4}}\nThank you.";
export const REMINDER_TEMPLATE_NAME = "vg_payment_due_reminder";

export interface ReminderTemplateParams {
  amount: string; // {{1}}
  dueDate: string; // {{2}}
  eventDate: string; // {{3}}
  link: string; // {{4}}
}

export function reminderTemplateParams(r: { amount: number; dueDay: string | null; eventDay: string; link: string }): ReminderTemplateParams {
  return {
    amount: rupees(r.amount),
    dueDate: dayLabel(r.dueDay ?? r.eventDay),
    eventDate: dayLabel(r.eventDay),
    link: r.link,
  };
}

/** The body as the customer reads it: the template with its values filled in by position. */
export function reminderText(p: ReminderTemplateParams): string {
  const values = Object.values(p);
  return REMINDER_TEMPLATE_BODY.replace(/\{\{(\d)\}\}/g, (_, n: string) => values[Number(n) - 1] ?? "");
}

/** Oldest a queued reminder may be when it is sent; older ones are skipped, never sent late. */
export const REMINDER_MAX_AGE_MS = 24 * 3_600_000;

/**
 * Re-checked just before a reminder goes out. Null = send it; otherwise the
 * reason it is skipped (stored on the row).
 */
export function reminderSendRefusal(x: {
  createdAt: Date;
  now: Date;
  invoiceStatus: string | null;
  balance: number;
  bookingStatus: string | null;
  contactLive: boolean;
  phone: string | null;
  optedOut: boolean;
}): string | null {
  if (x.now.getTime() - x.createdAt.getTime() > REMINDER_MAX_AGE_MS) return "Too old to send";
  if (!x.invoiceStatus || !["SENT", "PARTIALLY_PAID", "OVERDUE"].includes(x.invoiceStatus)) return "Invoice is not open";
  if (!(x.balance > TOL)) return "Paid";
  if (x.bookingStatus === "CANCELLED") return "Booking cancelled";
  if (!x.contactLive) return "No customer";
  if ((x.phone ?? "").replace(/\D/g, "").length < 8) return "No phone number";
  if (x.optedOut) return "Customer switched WhatsApp off";
  return null;
}

// ------------------------------------------------------------
// Receipts, bank lines, cash and the Daily close (spec §5 rows 5, 6, 10)
// ------------------------------------------------------------

/** A receipt not matched to the bank: explain it in the next working day's close; the MD at the end of the working day after. */
export function chaseUnmatchedReceipt(r: { id: string; amount: number; paidDay: string; label: string }, now: Date, cal: WorkCalendar = FINANCE_CALENDAR): ChaseIntent | null {
  const w1 = workingDayAfter(cal, r.paidDay);
  const from = at(w1, cal.workStart);
  if (now < from) return null;
  return {
    key: key("RECEIPT_UNMATCHED", r.id, r.paidDay), rule: "RECEIPT_UNMATCHED", entityType: "Payment", entityId: r.id, occurrence: r.paidDay,
    title: "Receipt, but no money in the bank", detail: `${r.label}, made ${dayLabel(r.paidDay)}`, amount: r.amount, eventDay: null,
    link: "/finance/daily-close", from, dueAt: at(w1, CLOSE_BY), mdAt: at(workingDayAfter(cal, w1), CLOSE_BY),
  };
}

/** Money in the bank with no receipt: explain it in today's close; the MD at the close of the next working day. */
export function chaseUnmatchedBankLine(b: { id: string; amount: number; importedAt: Date; day: string; label: string }, now: Date, cal: WorkCalendar = FINANCE_CALENDAR): ChaseIntent | null {
  if (now < b.importedAt) return null;
  const d = workingDayOnOrAfter(cal, istDayKey(b.importedAt));
  return {
    key: key("BANK_UNMATCHED", b.id, b.day), rule: "BANK_UNMATCHED", entityType: "FinBankTxn", entityId: b.id, occurrence: b.day,
    title: "In the bank, no receipt", detail: `${b.label}, ${dayLabel(b.day)}`, amount: b.amount, eventDay: null,
    link: "/finance/daily-close", from: b.importedAt, dueAt: at(d, CLOSE_BY), mdAt: at(workingDayAfter(cal, d), CLOSE_BY),
  };
}

/** Cash received, not deposited: deposit the next banking day; the MD the day after that (at once). */
export function chaseCash(r: { id: string; amount: number; paidDay: string; label: string }, now: Date, cal: WorkCalendar = FINANCE_CALENDAR): ChaseIntent | null {
  const w1 = workingDayAfter(cal, r.paidDay);
  const from = at(w1, cal.workStart);
  if (now < from) return null;
  return {
    key: key("CASH_NOT_DEPOSITED", r.id, r.paidDay), rule: "CASH_NOT_DEPOSITED", entityType: "Payment", entityId: r.id, occurrence: r.paidDay,
    title: "Cash not in the bank", detail: `${r.label}, received ${dayLabel(r.paidDay)}`, amount: r.amount, eventDay: null,
    link: "/finance/daily-close", from, dueAt: workingWindow(cal, w1)!.end, mdAt: at(workingDayAfter(cal, w1), cal.workStart),
  };
}

/**
 * The Daily close not sent: Finance is reminded at 18:30; the MD at 10:30 the
 * next working day. Looks at today and the last working day before it.
 */
export function chaseClose(closedDays: ReadonlySet<string>, now: Date, cal: WorkCalendar = FINANCE_CALENDAR, since?: string): ChaseIntent[] {
  const today = istDayKey(now);
  const out: ChaseIntent[] = [];
  let prev = shiftDayKey(today, -1);
  for (let i = 0; i < 14 && !isWorkingDay(cal, prev); i++) prev = shiftDayKey(prev, -1);
  for (const day of [prev, today]) {
    if (!isWorkingDay(cal, day) || closedDays.has(day) || (since && day < since)) continue;
    const from = at(day, CLOSE_BY);
    if (now < from) continue;
    out.push({
      key: key("CLOSE_MISSING", day, day), rule: "CLOSE_MISSING", entityType: "FinDailyClose", entityId: day, occurrence: day,
      title: day === today ? "Daily close not sent yet" : `Daily close for ${dayLabel(day)} not sent`, detail: `Send by ${CLOSE_BY}`,
      amount: null, eventDay: null, link: "/finance/daily-close", from, dueAt: from, mdAt: at(workingDayAfter(cal, day), MD_CLOSE_ESCALATION),
    });
  }
  return out;
}

// ------------------------------------------------------------
// Bills (spec §5 row 7, §7 duplicate check)
// ------------------------------------------------------------

/**
 * A vendor payment without its order, bill or proof: ask the person
 * responsible. The MD sees it 2 days before the bill is due (spec §5); a bill
 * with no due date reaches the MD after 3 working days.
 */
export function chaseBillProof(
  p: { payoutId: string; amount: number; createdAt: Date; payee: string; missing: string; dueDay?: string | null },
  cal: WorkCalendar = FINANCE_CALENDAR,
): ChaseIntent {
  const slip = nextWorkingMoment(cal, p.createdAt);
  const mdAt = p.dueDay ? later(p.createdAt, at(workingDayOnOrBefore(cal, shiftDayKey(p.dueDay, -2)), cal.workStart)) : addWorkingDays(cal, slip, 3);
  return {
    key: key("BILL_NO_PROOF", p.payoutId, "open"), rule: "BILL_NO_PROOF", entityType: "Payout", entityId: p.payoutId, occurrence: "open",
    title: "Bill without proof", detail: `${p.payee}: ${p.missing}${p.dueDay ? `. Bill due ${dayLabel(p.dueDay)}` : ""}`, amount: p.amount, eventDay: null, link: "/finance/payment-runs",
    from: p.createdAt, dueAt: endOfWorkingDay(cal, slip), mdAt,
  };
}

/**
 * A vendor bill due within 3 days that is not yet in a payment run (spec §5:
 * "put it in the next run"; the MD one day before it is due). Null when it is
 * further off. A late bill stays on the list until it is paid or in a run.
 */
export function chaseBillDue(
  b: { billId: string; billNumber: string; owed: number; dueDay: string; payee: string; draft: boolean; createdAt: Date },
  now: Date,
  cal: WorkCalendar = FINANCE_CALENDAR,
): ChaseIntent | null {
  if (!(b.owed > TOL)) return null;
  if (daysBetween(istDayKey(now), b.dueDay) > 3) return null;
  const from = later(b.createdAt, at(workingDayOnOrBefore(cal, shiftDayKey(b.dueDay, -3)), cal.workStart));
  const late = b.dueDay < istDayKey(now);
  return {
    key: key("BILL_DUE_SOON", b.billId, b.dueDay), rule: "BILL_DUE_SOON", entityType: "VendorBill", entityId: b.billId, occurrence: b.dueDay,
    title: late ? `Vendor payment late since ${dayLabel(b.dueDay)}` : `Vendor payment due ${dayLabel(b.dueDay)}`,
    detail: `${b.payee}: ${b.billNumber}${b.draft ? ". The bill is not approved yet" : ""}`, amount: b.owed, eventDay: null, link: "/finance/payment-runs",
    from, dueAt: endOfWorkingDay(cal, from), mdAt: later(from, at(workingDayOnOrBefore(cal, shiftDayKey(b.dueDay, -1)), cal.workStart)),
  };
}

export interface BillFact {
  id: string;
  vendorId: string;
  amount: number;
  createdAt: Date;
  billNumber: string;
  vendorRef?: string | null;
}

/**
 * Possible duplicate bills (spec §7): the same vendor with the same bill
 * reference, or the same amount within 30 days. Returns the newer bill of each
 * pair with the older one it looks like.
 */
export function duplicateBills(bills: BillFact[]): { billId: string; likeBillId: string; why: string }[] {
  const out: { billId: string; likeBillId: string; why: string }[] = [];
  const sorted = [...bills].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    for (let j = i - 1; j >= 0; j--) {
      const a = sorted[j];
      if (a.vendorId !== b.vendorId) continue;
      const sameRef = !!b.vendorRef && !!a.vendorRef && b.vendorRef.trim().toLowerCase() === a.vendorRef.trim().toLowerCase();
      const sameAmount = Math.abs(a.amount - b.amount) <= TOL && b.createdAt.getTime() - a.createdAt.getTime() <= 30 * 86_400_000;
      if (sameRef || sameAmount) {
        out.push({ billId: b.id, likeBillId: a.id, why: sameRef ? `Same bill number as ${a.billNumber}` : `Same amount as ${a.billNumber}, within 30 days` });
        break;
      }
    }
  }
  return out;
}

export function chaseDuplicate(d: { billId: string; likeBillId: string; why: string; amount: number; payee: string; createdAt: Date }, cal: WorkCalendar = FINANCE_CALENDAR): ChaseIntent {
  return {
    key: key("DUPLICATE_BILL", d.billId, d.likeBillId), rule: "DUPLICATE_BILL", entityType: "VendorBill", entityId: d.billId, occurrence: d.likeBillId,
    title: "Possible duplicate bill", detail: `${d.payee}: ${d.why}`, amount: d.amount, eventDay: null, link: "/payouts/bills",
    from: d.createdAt, dueAt: endOfWorkingDay(cal, nextWorkingMoment(cal, d.createdAt)), mdAt: null,
  };
}

// ------------------------------------------------------------
// Items: when the MD sees them, and the order on Finance's list
// ------------------------------------------------------------

export interface ItemState {
  rule: string;
  dueAt: Date;
  mdAt: Date | null;
  promisedDate: Date | null;
  waitingForUserId: string | null;
  mdDecision: string | null;
  eventDay: string | null;
}

/**
 * When the item reaches the MD, after Finance's actions: a date given by
 * Finance pushes it to the end of that day; a decision by the MD ends it.
 * The immediate "unpaid event 2 days away" message is not pushed (spec §5).
 */
export function effectiveMdAt(i: ItemState, cal: WorkCalendar = FINANCE_CALENDAR): Date | null {
  if (!i.mdAt || i.mdDecision) return null;
  if (i.promisedDate && i.rule !== "BALANCE_3") {
    const day = i.promisedDate.toISOString().slice(0, 10);
    const end = workingWindow(cal, workingDayOnOrAfter(cal, day))!.end;
    return later(i.mdAt, end);
  }
  return i.mdAt;
}

/** Is the item waiting for Finance today (not parked on a future date, not waiting for someone else)? */
export function needsFinanceNow(i: ItemState, now: Date): boolean {
  if (i.waitingForUserId) return false;
  if (i.promisedDate && i.promisedDate.toISOString().slice(0, 10) >= istDayKey(now)) return false;
  return true;
}

/** Most urgent first: already with the MD, then the earliest deadline, then the soonest event. */
export function actNowOrder<T extends ItemState>(items: T[], now: Date): T[] {
  const score = (i: T) => {
    const md = effectiveMdAt(i);
    return [md && md <= now ? 0 : 1, i.dueAt.getTime(), i.eventDay ?? "9999"] as const;
  };
  return [...items].sort((a, b) => {
    const x = score(a), y = score(b);
    return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);
  });
}

/** A date can be given once and moved once (spec §5). */
export function dateRefusal(i: { dateSetCount: number }, day: string, today: string): string | null {
  if (!isRealDay(day)) return "Pick a date.";
  if (day < today) return "The date can't be in the past.";
  if (i.dateSetCount >= 2) return "The date was already moved once. Do it, or ask the person responsible.";
  return null;
}

// ------------------------------------------------------------
// Cash limit (spec §7)
// ------------------------------------------------------------

export const CASH_LIMIT = 199_999;

/** Refuse a cash receipt that takes one customer's event above ₹1,99,999 in cash. Null = allowed. */
export function cashLimitRefusal(cashSoFar: number, amount: number, limit = CASH_LIMIT): string | null {
  if (cashSoFar + amount <= limit + 0.001) return null;
  const left = Math.max(0, limit - cashSoFar);
  return left > 0
    ? `Cash for one event can't go above ${rupees(limit)}. This event already has ${rupees(cashSoFar)} in cash, so at most ${rupees(left)} more can be cash. Take the rest by bank transfer or UPI.`
    : `Cash for one event can't go above ${rupees(limit)}, and this event has already reached it. Take this payment by bank transfer or UPI.`;
}

// ============================================================
// finance-ops step 4: load the records behind the five numbers, the cash
// forecast, event profit and the MD's "Money at a glance" (spec §4, §6, §7).
// Read-only (except the trial month, written once). Time is passed in.
//
// "Event" (DECISIONS F6): the booking, else the won lead behind the quotation
// the invoice was raised from, else the invoice itself. Its day is the booking
// date, else the quotation's event date. Payment steps come from the shared
// collections rules (30/50/20 PAYMENT_TERMS instalments, DECISIONS F11).
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { daysBetweenKeys, paymentSteps, type PaymentStep } from "@/lib/finance/collections";
import { isIssuedInvoice } from "@/lib/finance/issued-invoices";
import { estimateStaffCost, hoursBetween } from "@/lib/finance/event-profitability";
import { invoiceVenueIds, venueScopeFor } from "@/lib/crm-venue/scope";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { bankToday } from "./bank-today";
import { approvedCreditDays } from "./credit";
import { billDueDay } from "@/lib/finance-ops/bill-due";
import { gatewayMatched } from "@/lib/finance-ops/matching";
import { openRuns } from "./views";
import type { FinActor } from "./actor";
import { nextRunDay } from "@/lib/finance-ops/checks";
import {
  closeOutcome,
  countMatched,
  countOnTime,
  countPaid,
  countProfitReady,
  DEFAULT_TARGETS,
  monthBounds,
  monthOfKey,
  previousMonth,
  scoreFive,
  type DueFacts,
  type EventPaidFacts,
  type ReceiptFacts,
  type Targets,
} from "@/lib/finance-ops/five-numbers";
import { byProperty, cashForecast, eventProfit, headline, type CashLine, type PropertyRowInput } from "@/lib/finance-ops/forecast";

type Db = Prisma.TransactionClient | typeof prisma;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const dateKey = (d: Date) => d.toISOString().slice(0, 10); // @db.Date columns (UTC midnight of the IST day)

// ------------------------------------------------------------
// Access (spec §7, test 12)
// ------------------------------------------------------------

/** Bank balance, forecast and payments: the MD and Finance only. */
export function canSeeMoney(actor: Pick<FinActor, "isMd" | "isFinance"> | null | undefined): boolean {
  return !!actor && (actor.isMd || actor.isFinance);
}

// ------------------------------------------------------------
// Settings: the MD's targets, warning level and the trial month (HrOpsSetting)
// ------------------------------------------------------------

export const FINOPS_SETTING = {
  targets: "finops.targets",
  warningLevel: "finops.warningLevel",
  trialMonth: "finops.trialMonth",
} as const;

/** Owner decision 1 (confirmed 22 Dec 2026): ₹5L. */
export const DEFAULT_WARNING_LEVEL = 500_000;
/** A vendor bill with no recorded due date is due this many days after approval (owner to confirm). */
export { VENDOR_BILL_DUE_DAYS } from "@/lib/finance-ops/bill-due";

export interface MoneySettings {
  targets: Targets;
  warningLevel: number;
  trialMonth: string | null;
}

export async function loadMoneySettings(db: Db = prisma): Promise<MoneySettings> {
  const rows = await db.hrOpsSetting.findMany({ where: { key: { in: Object.values(FINOPS_SETTING) } }, select: { key: true, value: true } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const t = (get(FINOPS_SETTING.targets) ?? {}) as Partial<Targets>;
  const targets: Targets = { ...DEFAULT_TARGETS };
  for (const k of Object.keys(DEFAULT_TARGETS) as (keyof Targets)[]) {
    const v = Number(t[k]);
    if (Number.isFinite(v) && v > 0) targets[k] = v;
  }
  const w = Number(get(FINOPS_SETTING.warningLevel));
  const tm = get(FINOPS_SETTING.trialMonth);
  return {
    targets,
    warningLevel: Number.isFinite(w) && w >= 0 && get(FINOPS_SETTING.warningLevel) != null ? w : DEFAULT_WARNING_LEVEL,
    trialMonth: typeof tm === "string" && /^\d{4}-\d{2}$/.test(tm) ? tm : null,
  };
}

/** The first month the numbers were shown is trial mode (spec §8). Written once. */
async function ensureTrialMonth(month: string, db: Db = prisma): Promise<string> {
  const row = await db.hrOpsSetting.upsert({
    where: { key: FINOPS_SETTING.trialMonth },
    create: { key: FINOPS_SETTING.trialMonth, value: month },
    update: {},
    select: { value: true },
  });
  return typeof row.value === "string" ? row.value : month;
}

// ------------------------------------------------------------
// Events
// ------------------------------------------------------------

export interface FinEvent {
  key: string;
  bookingId: string | null;
  leadId: string | null;
  invoiceIds: string[];
  quoteIds: string[];
  /** The first invoice, for the link. */
  invoiceId: string;
  invoiceNumber: string;
  name: string;
  venueId: string | null;
  venueName: string;
  /** IST day of the event; null when nothing records one. */
  eventKey: string | null;
  madeKey: string;
  /** Billed before GST, issued invoices only. */
  billed: number;
  /** Still owed (all unpaid steps). */
  due: number;
  /** Owed and past its due day. */
  overdue: number;
  fullyPaidKey: string | null;
  settledUndated: boolean;
  /** Approved corporate credit date (latest of its invoices), or null. */
  creditKey: string | null;
  hasAdvance: boolean;
  steps: PaymentStep[];
}

const VENUE_PREFIX = /^Veloria Grand\s*[—-]\s*/;

export async function loadFinEvents(db: Db, now: Date): Promise<FinEvent[]> {
  const todayKey = istDayKey(now);
  const invoices = await db.invoice.findMany({
    where: { status: { notIn: ["DRAFT", "CANCELLED", "REFUNDED"] } },
    select: {
      id: true, invoiceNumber: true, status: true, totalAmount: true, paidAmount: true, createdAt: true, dueDate: true,
      cgstAmount: true, sgstAmount: true, igstAmount: true, bookingId: true, salesQuotationId: true,
      booking: { select: { date: true, createdAt: true, status: true, eventName: true } },
      installments: { where: { status: { not: "CANCELLED" } }, select: { id: true, label: true, amount: true, dueDate: true, order: true } },
      payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } },
    },
  });
  if (invoices.length === 0) return [];
  const ids = invoices.map((i) => i.id);
  const [quotes, venueOf, credits] = await Promise.all([
    db.salesQuotation.findMany({
      where: { OR: [{ invoiceId: { in: ids } }, { id: { in: invoices.flatMap((i) => i.salesQuotationId ?? []) } }] },
      orderBy: { createdAt: "desc" },
      select: { id: true, invoiceId: true, leadId: true, eventDate: true, occasion: true },
    }),
    invoiceVenueIds(ids),
    // Approved corporate credit (the record the chasing reads): what is still
    // unpaid falls due on the credit date, for totals, overdue and the forecast.
    approvedCreditDays(db, ids),
  ]);
  const venueIds = [...new Set([...venueOf.values()].filter((v): v is string => !!v))];
  const venues = venueIds.length ? await db.venue.findMany({ where: { id: { in: venueIds } }, select: { id: true, name: true } }) : [];
  const venueName = new Map(venues.map((v) => [v.id, v.name.replace(VENUE_PREFIX, "")]));

  const byKey = new Map<string, FinEvent>();
  for (const i of invoices) {
    if (i.booking?.status === "CANCELLED") continue;
    const mine = quotes.filter((q) => q.invoiceId === i.id || q.id === i.salesQuotationId);
    const q = mine.find((x) => x.leadId) ?? mine[0];
    const key = i.bookingId ? `b:${i.bookingId}` : q?.leadId ? `l:${q.leadId}` : `i:${i.id}`;
    const eventDate = i.booking?.date ?? q?.eventDate ?? null;
    const venueId = venueOf.get(i.id) ?? null;
    const steps = paymentSteps(
      {
        id: i.id,
        number: i.invoiceNumber,
        status: i.status,
        total: num(i.totalAmount),
        paid: num(i.paidAmount),
        createdAt: i.createdAt,
        dueDate: i.dueDate,
        eventDate,
        ownerId: null,
        venueId,
        customer: null,
        installments: i.installments.map((x) => ({ id: x.id, label: x.label, amount: num(x.amount), dueDate: x.dueDate, order: x.order })),
        payments: i.payments.map((p) => ({ amount: num(p.amount), at: p.paidAt ?? p.createdAt })),
      },
      todayKey,
    );
    const creditDay = credits.get(i.id);
    if (creditDay) {
      for (const s of steps) {
        if (s.unpaid <= 0) continue;
        s.dueKey = creditDay;
        s.daysOverdue = daysBetweenKeys(creditDay, todayKey);
      }
    }
    const tax = num(i.cgstAmount) + num(i.sgstAmount) + num(i.igstAmount);
    const billed = isIssuedInvoice(i.status) ? Math.max(0, num(i.totalAmount) - tax) : 0;
    const madeKey = istDayKey(i.booking?.createdAt && i.booking.createdAt < i.createdAt ? i.booking.createdAt : i.createdAt);
    let e = byKey.get(key);
    if (!e) {
      e = {
        key,
        bookingId: i.bookingId,
        leadId: q?.leadId ?? null,
        invoiceIds: [],
        quoteIds: [],
        invoiceId: i.id,
        invoiceNumber: i.invoiceNumber,
        name: i.booking?.eventName || q?.occasion || `Invoice ${i.invoiceNumber}`,
        venueId,
        venueName: venueId ? (venueName.get(venueId) ?? "Unknown property") : "No property",
        eventKey: eventDate ? (i.booking ? dateKey(eventDate) : istDayKey(eventDate)) : null,
        madeKey,
        billed: 0,
        due: 0,
        overdue: 0,
        fullyPaidKey: null,
        settledUndated: false,
        creditKey: null,
        hasAdvance: false,
        steps: [],
      };
      byKey.set(key, e);
    }
    e.invoiceIds.push(i.id);
    for (const x of mine) if (!e.quoteIds.includes(x.id)) e.quoteIds.push(x.id);
    if (madeKey < e.madeKey) e.madeKey = madeKey;
    if (!e.venueId && venueId) {
      e.venueId = venueId;
      e.venueName = venueName.get(venueId) ?? "Unknown property";
    }
    if (!e.eventKey && eventDate) e.eventKey = i.booking ? dateKey(eventDate) : istDayKey(eventDate);
    e.billed += billed;
    e.hasAdvance ||= i.payments.length > 0;
    e.steps.push(...steps);
    if (creditDay && (!e.creditKey || creditDay > e.creditKey)) e.creditKey = creditDay;
  }

  for (const e of byKey.values()) {
    e.due = Math.round(e.steps.reduce((n, s) => n + s.unpaid, 0));
    e.overdue = Math.round(e.steps.filter((s) => s.unpaid > 0 && s.daysOverdue > 0).reduce((n, s) => n + s.unpaid, 0));
    if (e.steps.length && e.due === 0) {
      const keys = e.steps.map((s) => s.paidKey);
      if (keys.every((k): k is string => !!k)) e.fullyPaidKey = keys.reduce((a, b) => (a > b ? a : b));
      else e.settledUndated = true;
    }
  }
  return [...byKey.values()];
}

// ------------------------------------------------------------
// Event cost (spec §7): vendor, food, staff and other direct cost; owner share apart
// ------------------------------------------------------------

export interface EventCostRow {
  vendor: number;
  food: number;
  staff: number;
  other: number;
  ownerShare: number;
  closed: { closedKey: string; closedById: string } | null;
  /** Vendors with a bill and an agreed rate that nothing says are the same service. */
  unclear: UnclearVendor[];
}

export interface UnclearVendor {
  vendorId: string;
  vendorName: string;
  /** Agreed and not billed on its own line. */
  agreed: number;
  /** Billed without saying which agreed line it is for. */
  billed: number;
}

const FOOD = /food|cater|kitchen|menu|f\s*&\s*b|meal/i;

/**
 * `separateVendors`: vendors Finance said were billed for a separate service,
 * so their bill is added to the agreed rate (asked when an event is closed).
 */
export async function loadEventCosts(db: Db, events: readonly FinEvent[], separateVendors: ReadonlySet<string> = new Set()): Promise<Map<string, EventCostRow>> {
  const out = new Map<string, EventCostRow>();
  if (events.length === 0) return out;
  const keys = events.map((e) => e.key);
  const bookingIds = events.flatMap((e) => (e.bookingId ? [e.bookingId] : []));
  const quoteIds = events.flatMap((e) => e.quoteIds);
  const byBooking = new Map(events.filter((e) => e.bookingId).map((e) => [e.bookingId!, e.key]));
  const byQuote = new Map(events.flatMap((e) => e.quoteIds.map((q) => [q, e.key] as const)));
  const blank = (): EventCostRow => ({ vendor: 0, food: 0, staff: 0, other: 0, ownerShare: 0, closed: null, unclear: [] });
  for (const k of keys) out.set(k, blank());

  const [closes, bills, bvs, payouts, commissions, staff] = await Promise.all([
    db.finEventClose.findMany({ where: { eventKey: { in: keys } } }),
    db.vendorBill.findMany({
      where: { status: "APPROVED", OR: [...(bookingIds.length ? [{ bookingId: { in: bookingIds } }] : []), ...(quoteIds.length ? [{ quotationId: { in: quoteIds } }] : [])] },
      select: { id: true, vendorId: true, bookingId: true, quotationId: true, bookingVendorId: true, amount: true, category: true, description: true },
    }),
    bookingIds.length ? db.bookingVendor.findMany({ where: { bookingId: { in: bookingIds } }, select: { id: true, bookingId: true, vendorId: true, agreedRate: true } }) : [],
    bookingIds.length
      ? db.payout.findMany({ where: { bookingId: { in: bookingIds }, status: { not: "CANCELLED" } }, select: { bookingId: true, vendorId: true, type: true, status: true, amount: true, nettedAmount: true, billId: true } })
      : [],
    bookingIds.length ? db.commissionEntry.findMany({ where: { bookingId: { in: bookingIds }, status: { in: ["APPROVED", "PAID"] } }, select: { bookingId: true, commissionAmount: true } }) : [],
    bookingIds.length
      ? db.staffAssignment.findMany({
          where: { operation: { bookingId: { in: bookingIds } } },
          select: { shiftStart: true, shiftEnd: true, operation: { select: { bookingId: true } }, user: { select: { staffProfile: { select: { hourlyRate: true } } } } },
        })
      : [],
  ]);

  // Vendor and food cost, per event and vendor (review fix 8). A bill raised
  // from an agreed line is compared with that line only: the larger counts. A
  // bill that names no line (from the quotation) is normally for the vendor's
  // lines not billed yet, so the larger counts there too. An advance not yet
  // netted into a bill pays for whatever is agreed and not billed. When the vendor has both such a
  // bill and such a line, they could be two services: it is listed as unclear,
  // and Finance says which when closing the event.
  const spent = new Map<string, { event: string; vendorId: string | null; vendor: number; food: number; lineVendor: number; lineFood: number; lineGap: number; advance: number; agreed: number }>(); // "event|vendor"
  const at = (event: string, vendorId: string | null) => {
    const vk = `${event}|${vendorId ?? ""}`;
    let x = spent.get(vk);
    if (!x) spent.set(vk, (x = { event, vendorId, vendor: 0, food: 0, lineVendor: 0, lineFood: 0, lineGap: 0, advance: 0, agreed: 0 }));
    return x;
  };
  const isFood = (b: (typeof bills)[number]) => FOOD.test(`${b.category ?? ""} ${b.description ?? ""}`);
  const lines = new Map(bvs.map((v) => [v.id, v]));
  const lineBill = new Map<string, { food: boolean; amount: number }>();
  for (const b of bills) {
    const k = (b.bookingId && byBooking.get(b.bookingId)) || (b.quotationId && byQuote.get(b.quotationId));
    if (!k) continue;
    if (b.bookingVendorId && lines.has(b.bookingVendorId)) {
      const had = lineBill.get(b.bookingVendorId);
      lineBill.set(b.bookingVendorId, { food: isFood(b), amount: (had?.amount ?? 0) + num(b.amount) });
      continue;
    }
    const x = at(k, b.vendorId);
    if (isFood(b)) x.food += num(b.amount);
    else x.vendor += num(b.amount);
  }
  // Vendor payments with no bill (advances): only what is not netted into a bill
  // yet; the netted part is in that bill's amount already.
  for (const p of payouts) {
    if (p.type !== "VENDOR_PAYMENT" || p.billId || p.status === "PENDING") continue;
    const k = p.bookingId ? byBooking.get(p.bookingId) : undefined;
    if (k) at(k, p.vendorId).advance += Math.max(0, num(p.amount) - num(p.nettedAmount));
  }
  for (const v of bvs) {
    const k = byBooking.get(v.bookingId);
    if (!k) continue;
    const own = lineBill.get(v.id);
    if (!own) {
      at(k, v.vendorId).agreed += num(v.agreedRate);
      continue;
    }
    const x = at(k, v.vendorId);
    if (own.food) x.lineFood += own.amount;
    else x.lineVendor += own.amount;
    x.lineGap += Math.max(0, num(v.agreedRate) - own.amount);
  }
  for (const x of spent.values()) {
    const row = out.get(x.event)!;
    const billed = x.vendor + x.food;
    const separate = x.vendorId != null && separateVendors.has(x.vendorId);
    row.vendor += x.vendor + x.lineVendor;
    row.food += x.food + x.lineFood;
    // Not billed yet: an estimate until the event is closed.
    const unbilled = x.lineGap + (separate ? x.agreed : Math.max(0, x.agreed - billed));
    const rest = Math.max(unbilled, x.advance);
    if (rest > 0) {
      if (x.food + x.lineFood > 0 && x.vendor + x.lineVendor === 0 && !separate) row.food += rest;
      else row.vendor += rest;
    }
    if (x.vendorId && x.agreed > 0 && billed > 0) row.unclear.push({ vendorId: x.vendorId, vendorName: "", agreed: x.agreed, billed });
  }
  const unclear = [...out.values()].flatMap((r) => r.unclear);
  if (unclear.length) {
    const names = new Map((await db.vendor.findMany({ where: { id: { in: [...new Set(unclear.map((u) => u.vendorId))] } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));
    for (const u of unclear) u.vendorName = names.get(u.vendorId) ?? "Vendor";
  }

  // Owner's share, and commission: the larger of the commission entries and the
  // commission payouts approved or paid for the booking (a payout made for an
  // entry is the same money).
  const commissionPaid = new Map<string, number>();
  for (const p of payouts) {
    const k = p.bookingId ? byBooking.get(p.bookingId) : undefined;
    if (!k) continue;
    if (p.type === "OWNER_PAYOUT") out.get(k)!.ownerShare += num(p.amount);
    else if (p.type === "COMMISSION" && p.status !== "PENDING") commissionPaid.set(k, (commissionPaid.get(k) ?? 0) + num(p.amount));
  }
  const commissionOwed = new Map<string, number>();
  for (const c of commissions) {
    const k = byBooking.get(c.bookingId);
    if (k) commissionOwed.set(k, (commissionOwed.get(k) ?? 0) + num(c.commissionAmount));
  }
  for (const k of new Set([...commissionPaid.keys(), ...commissionOwed.keys()])) {
    out.get(k)!.other += Math.max(commissionPaid.get(k) ?? 0, commissionOwed.get(k) ?? 0);
  }
  const staffBy = new Map<string, { hours: number; hourlyRate: number | null }[]>();
  for (const s of staff) {
    const list = staffBy.get(s.operation.bookingId) ?? [];
    const rate = s.user.staffProfile?.hourlyRate;
    list.push({ hours: hoursBetween(s.shiftStart, s.shiftEnd), hourlyRate: rate == null ? null : num(rate) });
    staffBy.set(s.operation.bookingId, list);
  }
  for (const [bookingId, list] of staffBy) {
    const k = byBooking.get(bookingId);
    if (k) out.get(k)!.staff += estimateStaffCost(list).cost ?? 0;
  }
  // A closed event keeps the figures it was closed with.
  for (const c of closes) {
    out.set(c.eventKey, {
      vendor: num(c.vendorCost),
      food: num(c.foodCost),
      staff: num(c.staffCost),
      other: num(c.otherCost),
      ownerShare: num(c.ownerShare),
      closed: { closedKey: istDayKey(c.closedAt), closedById: c.closedById },
      unclear: [],
    });
  }
  return out;
}

// ------------------------------------------------------------
// Facts for numbers 1–5
// ------------------------------------------------------------

/** Approved corporate credit dates by invoice (test 9); the same record the chasing reads. */
const creditByInvoice = (db: Db, invoiceIds: string[]) => approvedCreditDays(db, invoiceIds);

export function paidFacts(events: readonly FinEvent[], credits: Map<string, string>): (EventPaidFacts & { name: string; invoiceId: string; venueName: string; due: number })[] {
  return events
    .filter((e) => e.eventKey)
    .map((e) => {
      const creditKeys = e.invoiceIds.map((id) => credits.get(id)).filter((x): x is string => !!x);
      return {
        key: e.key,
        eventKey: e.eventKey!,
        madeKey: e.madeKey,
        fullyPaidKey: e.fullyPaidKey,
        settledUndated: e.settledUndated,
        creditKey: creditKeys.length ? creditKeys.reduce((a, b) => (a > b ? a : b)) : null,
        name: e.name,
        invoiceId: e.invoiceId,
        venueName: e.venueName,
        due: e.due,
      };
    });
}

/**
 * When each receipt was matched to a bank or gateway entry. The match step 3
 * records (FinReceiptMatch.matchedAt) comes first. Without one: a Razorpay
 * receipt is its own gateway entry, matched on its day; any other receipt is
 * matched when a bank line points at its ledger posting (FinBankTxn.
 * matchedEntryId → FinJournalEntry RECEIVABLE/paymentId), at the bank line's
 * import time (the bank module records no match time; auto-match runs on import).
 */
export async function receiptFacts(db: Db, month: string): Promise<(ReceiptFacts & { amount: number; method: string; invoiceId: string })[]> {
  const { first, last } = monthBounds(month);
  const from = new Date(Date.parse(`${first}T00:00:00+05:30`));
  const to = new Date(Date.parse(`${shiftDayKey(last, 1)}T00:00:00+05:30`));
  const pays = await db.payment.findMany({
    where: { status: "COMPLETED", OR: [{ paidAt: { gte: from, lt: to } }, { paidAt: null, createdAt: { gte: from, lt: to } }] },
    select: { id: true, amount: true, method: true, transactionId: true, paidAt: true, createdAt: true, invoiceId: true },
  });
  if (!pays.length) return [];
  // A gateway entry is matched on the receipt's own day, whenever step 3 wrote it down.
  const recorded = await db.finReceiptMatch.findMany({ where: { paymentId: { in: pays.map((p) => p.id) }, how: { not: "GATEWAY" } }, select: { paymentId: true, matchedAt: true } });
  const recordedKey = new Map(recorded.map((r) => [r.paymentId, istDayKey(r.matchedAt)]));
  // Cash is never matched to a bank line: it is matched when Finance records it
  // deposited in the Daily close (with the slip), on the day that was recorded.
  const cashIds = pays.filter((p) => p.method === "CASH").map((p) => p.id);
  const deposits = cashIds.length
    ? await db.finReceiptExplanation.findMany({ where: { kind: "CASH_NOT_BANKED", answer: "DEPOSITED", refId: { in: cashIds } }, select: { refId: true, at: true } })
    : [];
  const depositedKey = new Map<string, string>();
  for (const d of deposits) {
    const k = istDayKey(d.at);
    if (!depositedKey.has(d.refId) || k < depositedKey.get(d.refId)!) depositedKey.set(d.refId, k);
  }
  const entries = await db.finJournalEntry.findMany({
    where: { sourceModule: "RECEIVABLE", sourceRefId: { in: pays.map((p) => p.id) }, status: "POSTED" },
    select: { id: true, sourceRefId: true },
  });
  const txns = entries.length
    ? await db.finBankTxn.findMany({ where: { matchedEntryId: { in: entries.map((e) => e.id) }, status: { in: ["MATCHED", "RECONCILED"] } }, select: { matchedEntryId: true, createdAt: true } })
    : [];
  const entryPay = new Map(entries.map((e) => [e.id, e.sourceRefId!]));
  const matched = new Map<string, string>();
  for (const t of txns) {
    const pid = entryPay.get(t.matchedEntryId!);
    if (!pid) continue;
    const k = istDayKey(t.createdAt);
    if (!matched.has(pid) || k < matched.get(pid)!) matched.set(pid, k);
  }
  return pays.map((p) => {
    const receiptKey = istDayKey(p.paidAt ?? p.createdAt);
    return {
      id: p.id,
      receiptKey,
      // Same gateway rule as the Daily close (step 3).
      matchedKey: gatewayMatched(p) ? receiptKey : p.method === "CASH" ? (depositedKey.get(p.id) ?? recordedKey.get(p.id) ?? matched.get(p.id) ?? null) : (recordedKey.get(p.id) ?? matched.get(p.id) ?? null),
      amount: num(p.amount),
      method: p.method,
      invoiceId: p.invoiceId,
    };
  });
}

const payoutPaidKey = (p: { paidOn: Date | null; paidAt: Date | null }) => (p.paidOn ? dateKey(p.paidOn) : p.paidAt ? istDayKey(p.paidAt) : null);
const runDayAfter = (k: string) => nextRunDay(new Date(Date.parse(`${shiftDayKey(k, 1)}T06:30:00Z`)));

/**
 * Payments due (number 3) and the known payments for the forecast: recorded
 * due payments (tax, rent, salaries, utilities, owner payouts) and approved
 * vendor bills. A bill still missing Event Operations' confirmation waits on
 * them; a bill in a run the MD has not decided waits on the MD (spec §3 fairness).
 */
export type DueRow = DueFacts & { href: string; outstanding: number; vendorId?: string | null; payoutId?: string | null };

export async function dueFacts(db: Db, now: Date): Promise<DueRow[]> {
  const todayKey = istDayKey(now);
  const since = new Date(now.getTime() - 400 * 86_400_000);
  const [dues, bills] = await Promise.all([
    db.finDuePayment.findMany({ where: { cancelledAt: null, OR: [{ dueDate: { gte: since } }, { paidAt: null }] } }),
    // Every approved bill: there are few, and an old unpaid one still has to be paid.
    db.vendorBill.findMany({
      where: { status: "APPROVED" },
      select: { id: true, billNumber: true, vendorId: true, amount: true, nettedAdvanceAmount: true, dueDate: true, approvedAt: true, createdAt: true, eventName: true },
    }),
  ]);
  const payoutIds = dues.flatMap((d) => (d.payoutId ? [d.payoutId] : []));
  const billIds = bills.map((b) => b.id);
  const [payouts, works] = await Promise.all([
    db.payout.findMany({
      where: { OR: [...(payoutIds.length ? [{ id: { in: payoutIds } }] : []), ...(billIds.length ? [{ billId: { in: billIds } }] : [])], status: { not: "CANCELLED" } },
      select: { id: true, billId: true, status: true, amount: true, paidOn: true, paidAt: true, approvedAt: true, runId: true },
    }),
    billIds.length ? db.finWorkConfirmation.findMany({ where: { billId: { in: billIds } }, select: { billId: true, confirmedAt: true } }) : [],
  ]);
  const runIds = [...new Set(payouts.flatMap((p) => (p.runId ? [p.runId] : [])))];
  const runs = runIds.length ? await db.finPaymentRun.findMany({ where: { id: { in: runIds } }, select: { id: true, submittedAt: true, createdAt: true, status: true } }) : [];
  const runById = new Map(runs.map((r) => [r.id, r]));
  const payoutById = new Map(payouts.map((p) => [p.id, p]));

  const out: DueRow[] = [];
  for (const d of dues) {
    const p = d.payoutId ? payoutById.get(d.payoutId) : undefined;
    const paidKey = d.paidAt ? istDayKey(d.paidAt) : p && p.status === "PAID" ? payoutPaidKey(p) : null;
    out.push({ id: d.id, kind: d.kind, label: d.label, amount: num(d.amount), dueKey: dateKey(d.dueDate), paidKey, href: "/finance/money/known-payments", outstanding: paidKey ? 0 : num(d.amount), payoutId: d.payoutId });
  }
  for (const b of bills) {
    // The bill's own due date, else 7 days after approval (F19).
    const dueKey = billDueDay({ dueDate: b.dueDate, approvedAt: b.approvedAt ?? b.createdAt })!;
    const need = num(b.amount) - num(b.nettedAdvanceAmount);
    const mine = payouts.filter((p) => p.billId === b.id);
    const paid = mine.filter((p) => p.status === "PAID").sort((a, c) => (payoutPaidKey(a) ?? "").localeCompare(payoutPaidKey(c) ?? ""));
    let run = 0;
    let paidKey: string | null = null;
    for (const p of paid) {
      run += num(p.amount);
      if (run >= need - 1) {
        paidKey = payoutPaidKey(p);
        break;
      }
    }
    const work = works.find((w) => w.billId === b.id);
    let excused: string | null = null;
    let waitingOn: string | null = null;
    if (!work) {
      if (!paidKey) waitingOn = "Event Operations: work not confirmed";
    } else {
      const wk = istDayKey(work.confirmedAt);
      if (wk > dueKey) excused = runDayAfter(wk);
    }
    // Waiting on the MD: in a run that was sent in time, approved late (or not yet).
    const effective = excused && excused > dueKey ? excused : dueKey;
    for (const p of mine) {
      const r = p.runId ? runById.get(p.runId) : undefined;
      if (!r) continue;
      const sentKey = istDayKey(r.submittedAt ?? r.createdAt);
      if (sentKey > effective) continue;
      if (p.approvedAt) {
        const ak = runDayAfter(istDayKey(p.approvedAt));
        if (ak > effective && (!excused || ak > excused)) excused = ak;
      } else if (!paidKey && p.status === "PENDING" && todayKey > effective) waitingOn ??= "The MD: payment run not approved yet";
    }
    out.push({
      id: b.id,
      kind: "VENDOR_BILL",
      label: `${b.billNumber}${b.eventName ? ` · ${b.eventName}` : ""}`,
      amount: need,
      dueKey,
      paidKey,
      excusedUntilKey: excused,
      waitingOn,
      href: "/payouts/bills",
      vendorId: b.vendorId,
      outstanding: paidKey ? 0 : Math.max(0, need - paid.reduce((n, p) => n + num(p.amount), 0)),
    });
  }
  return out;
}

/** FY "2026-27" and period (Apr = 1) of a month "YYYY-MM". */
export function fyPeriod(month: string): { fy: string; period: number } {
  const [y, m] = month.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return { fy: `${start}-${String((start + 1) % 100).padStart(2, "0")}`, period: ((m - 4 + 12) % 12) + 1 };
}

async function closeFacts(db: Db, scoredMonth: string) {
  const closingMonth = previousMonth(scoredMonth);
  const { fy, period } = fyPeriod(closingMonth);
  const p = await db.finPeriod.findUnique({ where: { fy_period: { fy, period } }, select: { status: true, closedAt: true } });
  const closedKey = p && p.status !== "OPEN" && p.closedAt ? istDayKey(p.closedAt) : null;
  return { closingMonth, closedKey };
}

// ------------------------------------------------------------
// The forecast
// ------------------------------------------------------------

export async function forecastLines(db: Db, now: Date, events: readonly FinEvent[], dues: readonly DueRow[]) {
  const todayKey = istDayKey(now);
  const ins: CashLine[] = [];
  for (const e of events) {
    if (!e.hasAdvance) continue; // a booking without an advance is left out
    for (const s of e.steps) {
      if (s.unpaid <= 0 || s.daysOverdue > 0) continue; // money already overdue is left out
      ins.push({ id: `${s.invoiceId}:${s.dueKey}:${s.step}`, key: s.dueKey, amount: s.unpaid, label: `${s.step} · ${e.name}`, href: `/invoices/${s.invoiceId}`, kind: "RECEIPT" });
    }
  }

  const outs: CashLine[] = [];
  const runs = await db.finPaymentRun.findMany({ where: { status: { in: ["OPEN", "SUBMITTED", "DECIDED"] } }, select: { id: true, runDate: true, status: true } });
  const runById = new Map(runs.map((r) => [r.id, r]));
  const payouts = await db.payout.findMany({
    where: { OR: [{ status: "APPROVED" }, { status: "PENDING", runId: { in: runs.filter((r) => r.status !== "DECIDED").map((r) => r.id) } }] },
    select: { id: true, status: true, amount: true, approvedAmount: true, runId: true, billId: true, type: true, isAdvance: true, description: true, vendor: { select: { name: true } } },
  });
  // Each payout once, bill or not: vendor advances (paid outside a run, F20),
  // owner payouts and commission are payouts like any other. A bill's own line
  // below is only what no payout covers, and an advance netted into a bill is
  // already off the bill (nettedAdvanceAmount), so nothing is counted twice.
  const counted = new Map<string, number>(); // bill id → amount already in a payout
  for (const p of payouts) {
    const r = p.runId ? runById.get(p.runId) : undefined;
    const amount = num(p.approvedAmount ?? p.amount);
    if (p.billId) counted.set(p.billId, (counted.get(p.billId) ?? 0) + amount);
    outs.push({
      id: `payout:${p.id}`,
      key: r ? dateKey(r.runDate) : todayKey,
      amount,
      label: `${p.vendor?.name ?? p.description ?? (p.type === "OWNER_PAYOUT" ? "Owner payout" : "Payment")}${p.isAdvance ? " · advance" : ""}${p.status === "PENDING" ? " (waiting for the MD)" : ""}`,
      href: p.status === "PENDING" ? "/finance/approve-payments" : "/finance/payment-runs",
      kind: p.type,
    });
  }
  const payoutIdsInOuts = new Set(payouts.map((p) => p.id));

  // Review fix 10: a vendor advance not yet netted into a bill will be netted
  // into that vendor's next bill (netting is by vendor), so the bill's line is
  // only what the advance will not cover. The advance itself is counted once:
  // above while approved or waiting for the MD, or already out of the bank once
  // paid. Each advance is used once across the vendor's bills, earliest due first.
  const advances = await db.payout.findMany({
    where: {
      type: "VENDOR_PAYMENT",
      isAdvance: true,
      billId: null,
      vendorId: { not: null },
      OR: [{ status: { in: ["APPROVED", "PAID"] } }, { status: "PENDING", runId: { in: runs.filter((r) => r.status !== "DECIDED").map((r) => r.id) } }],
    },
    select: { vendorId: true, status: true, amount: true, approvedAmount: true, nettedAmount: true },
  });
  const pool = new Map<string, number>();
  for (const a of advances) {
    const amount = a.status === "PAID" ? num(a.amount) : num(a.approvedAmount ?? a.amount);
    const left = amount - num(a.nettedAmount);
    if (left > 0) pool.set(a.vendorId!, (pool.get(a.vendorId!) ?? 0) + left);
  }

  const billDues = dues.filter((d) => d.kind === "VENDOR_BILL" && !d.paidKey && d.outstanding > 0).sort((a, b) => a.dueKey.localeCompare(b.dueKey) || a.id.localeCompare(b.id));
  for (const d of billDues) {
    let left = d.outstanding - (counted.get(d.id) ?? 0);
    const avail = d.vendorId ? (pool.get(d.vendorId) ?? 0) : 0;
    if (left > 0 && avail > 0) {
      const use = Math.min(left, avail);
      left -= use;
      pool.set(d.vendorId!, avail - use);
    }
    if (left > 1) outs.push({ id: `bill:${d.id}`, key: d.dueKey, amount: left, label: `Vendor bill ${d.label}`, href: d.href, kind: d.kind });
  }
  // Known payments: once. One linked to its payout (review fix 9) is the payout
  // above while that is approved or waiting for the MD, and paid once it is.
  for (const d of dues) {
    if (d.kind === "VENDOR_BILL" || d.paidKey || d.outstanding <= 0) continue;
    if (d.payoutId && payoutIdsInOuts.has(d.payoutId)) continue;
    outs.push({ id: `due:${d.id}`, key: d.dueKey, amount: d.outstanding, label: d.label, href: d.href, kind: d.kind });
  }
  return { ins, outs };
}

// ------------------------------------------------------------
// Everything on the MD's screen (and the records behind each number)
// ------------------------------------------------------------

export interface NeedItem {
  id: string;
  title: string;
  detail: string;
  href?: string;
  button?: string;
  /** For inline approval of a corporate credit. */
  creditId?: string;
}

export async function loadMoney(now: Date, opts: { month?: string; db?: Db } = {}) {
  const db = opts.db ?? prisma;
  const todayKey = istDayKey(now);
  const month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) && opts.month <= monthOfKey(todayKey) ? opts.month : monthOfKey(todayKey);
  const settings = await loadMoneySettings(db);
  const trialMonth = settings.trialMonth ?? (await ensureTrialMonth(monthOfKey(todayKey), db));

  const events = await loadFinEvents(db, now);
  const [credits, receipts, dues, close, bank] = await Promise.all([
    creditByInvoice(db, events.flatMap((e) => e.invoiceIds)),
    receiptFacts(db, month),
    dueFacts(db, now),
    closeFacts(db, month),
    bankToday(db, now),
  ]);
  const { first, last } = monthBounds(month);

  const held = events.filter((e) => e.eventKey && e.eventKey >= first && e.eventKey <= last && e.eventKey <= todayKey);
  const forProfit = events.filter((e) => e.eventKey && shiftDayKey(e.eventKey, 7) >= first && e.eventKey <= todayKey);
  const costs = await loadEventCosts(db, [...new Map([...held, ...forProfit].map((e) => [e.key, e])).values()]);

  const paid = countPaid(paidFacts(events, credits), month, todayKey);
  const matched = countMatched(receipts, month, todayKey);
  const onTime = countOnTime(dues, month, todayKey);
  const profit7d = countProfitReady(
    forProfit.map((e) => ({ key: e.key, eventKey: e.eventKey!, closedKey: costs.get(e.key)?.closed?.closedKey ?? null })),
    month,
    todayKey,
  );
  const closed = closeOutcome(close, month, settings.targets.closeDay, todayKey);
  const score = scoreFive({ paid3d: paid, matched, onTime, profit7d, closed }, settings.targets);

  // Forecast: today to the end of this month.
  const endKey = monthBounds(monthOfKey(todayKey)).last;
  const lines = await forecastLines(db, now, events, dues);
  const forecast = cashForecast({ todayKey, endKey, bank: bank?.amount ?? null, ins: lines.ins, outs: lines.outs, warningLevel: settings.warningLevel });

  const overdue = events.reduce((n, e) => n + e.overdue, 0);
  const overdueAfterEvent = events.reduce((n, e) => n + e.steps.filter((s) => s.unpaid > 0 && s.daysOverdue > 0 && s.eventOver).reduce((m, s) => m + s.unpaid, 0), 0);
  const head = headline({ overdueAfterEvent, overdue, forecast });

  // Events held, by property (this month).
  const eventRows = held.map((e) => {
    const c = costs.get(e.key) ?? { vendor: 0, food: 0, staff: 0, other: 0, ownerShare: 0, closed: null, unclear: [] };
    const p = eventProfit({ billed: e.billed, ...c });
    return {
      key: e.key, name: e.name, eventKey: e.eventKey!, venueId: e.venueId, venueName: e.venueName, invoiceId: e.invoiceId, invoiceNumber: e.invoiceNumber,
      billed: e.billed, due: e.due, vendor: c.vendor, food: c.food, staff: c.staff, other: c.other, ownerShare: c.ownerShare,
      closed: !!c.closed, closedKey: c.closed?.closedKey ?? null, cost: p.cost, profit: p.profit, margin: p.margin,
      unclear: c.closed ? [] : c.unclear,
    };
  });
  const property = byProperty(eventRows.map((r): PropertyRowInput => ({ ...r })));
  const overheads = dues.filter((d) => ["RENT", "SALARY", "UTILITY"].includes(d.kind) && d.dueKey >= first && d.dueKey <= last).reduce((n, d) => n + d.amount, 0);
  const ownerPayoutsDue = dues.filter((d) => d.kind === "OWNER_PAYOUT" && d.dueKey >= first && d.dueKey <= last).reduce((n, d) => n + d.amount, 0);

  // Items needing the MD.
  const needs: NeedItem[] = [];
  const runs = await openRuns();
  const ready = runs.flatMap((r) => r.rows.filter((x) => x.ready && x.status === "PENDING"));
  const heldRows = runs.flatMap((r) => r.rows.filter((x) => !x.ready && x.status === "PENDING"));
  if (ready.length) {
    needs.push({
      id: "runs",
      title: `${ready.length} ${ready.length === 1 ? "payment" : "payments"} ready, ${short(ready.reduce((n, r) => n + r.amount, 0))}`,
      detail: `${advanceNote(ready.filter((r) => r.outsideRunOnly).length, ready.length)}${heldRows.length ? ` ${heldRows.length} more ${heldRows.length === 1 ? "is" : "are"} held by the system.` : ""}`,
      href: "/finance/approve-payments",
      button: "Review payments",
    });
  }
  const accounts = await db.finVendorBankAccount.count({ where: { status: "PENDING", calledAt: { not: null } } });
  if (accounts) needs.push({ id: "bank", title: `${accounts} new vendor bank ${accounts === 1 ? "account" : "accounts"} to approve`, detail: "Finance called the vendor on the number on file. Payments to the vendor are held until you approve.", href: "/finance/payment-runs", button: "Check accounts" });
  const pendingCredits = await db.finCorporateCredit.findMany({ where: { approvedAt: null, revokedAt: null }, orderBy: { createdAt: "asc" }, take: 20 });
  const creditInvoice = new Map(events.flatMap((e) => e.invoiceIds.map((id) => [id, e] as const)));
  for (const c of pendingCredits) {
    const e = creditInvoice.get(c.invoiceId);
    needs.push({ id: `credit:${c.id}`, title: `Corporate credit to ${dayShort(dateKey(c.creditDate))}`, detail: `${e?.name ?? "Invoice"} · PO ${c.poNumber}. Approve to make it due on the credit date instead of 3 days before.`, button: "Approve credit", creditId: c.id });
  }
  for (const e of events) {
    if (!e.eventKey || e.due < 1 || e.eventKey < todayKey || e.eventKey > shiftDayKey(todayKey, 2)) continue;
    needs.push({ id: `unpaid:${e.key}`, title: `${weekday(e.eventKey)} event has ${short(e.due)} unpaid`, detail: `${e.name}${e.venueName ? `, ${e.venueName}` : ""}.`, href: `/invoices/${e.invoiceId}`, button: "Open invoice" });
  }
  if (forecast.belowWarning && forecast.firstBelowKey) {
    needs.push({ id: "cash", title: `Cash falls below ${short(settings.warningLevel)} on ${dayShort(forecast.firstBelowKey)}`, detail: `Lowest ${forecast.lowest ? short(forecast.lowest.amount) : ""} on ${forecast.lowest ? dayShort(forecast.lowest.key) : ""}.`, href: "/finance/money/forecast", button: "See the forecast" });
  }

  return {
    todayKey,
    month,
    trial: month === trialMonth,
    trialMonth,
    settings,
    headline: head,
    bank: bank
      ? { amount: bank.amount, asOf: bank.asOf.toISOString(), asOfKey: bank.asOfKey, statement: bank.statement, receivedSince: bank.receivedSince, paidSince: bank.paidSince, certain: bank.certain }
      : null,
    forecast,
    score,
    records: { paid: paid.rows, matched: matched.rows, onTime: onTime.rows, profit7d: profit7d.rows, closed: { ...close, outcome: closed } },
    events: eventRows,
    property,
    overheads,
    ownerPayoutsDue,
    needs,
    overdue,
    overdueAfterEvent,
    /** Events with money still owed, for the corporate-credit form. */
    owing: events
      .filter((e) => e.due >= 1 && e.eventKey)
      .sort((a, b) => a.eventKey!.localeCompare(b.eventKey!))
      .slice(0, 300)
      .map((e) => ({ invoiceId: e.invoiceId, name: e.name, eventKey: e.eventKey! })),
  };
}

export type MoneyData = Awaited<ReturnType<typeof loadMoney>>;

// ------------------------------------------------------------
// Property leads: money due on their own events only (spec §7)
// ------------------------------------------------------------

export interface DueEventView {
  key: string;
  name: string;
  eventKey: string | null;
  venueName: string;
  invoiceId: string;
  invoiceNumber: string;
  due: number;
  overdue: number;
  nextDueKey: string | null;
}

export async function loadMoneyDue(
  user: { id?: string | null; role?: string | null } | null | undefined,
  actor: Pick<FinActor, "isMd" | "isFinance"> | null,
  now: Date,
  db: Db = prisma,
): Promise<{ scope: "all" | "own"; events: DueEventView[] } | null> {
  if (!user?.id) return null;
  const scope = await venueScopeFor(user);
  const all = canSeeMoney(actor);
  if (!all && !scope.scoped) return null;
  const events = await loadFinEvents(db, now);
  const todayKey = istDayKey(now);
  const mine = events.filter((e) => e.due >= 1 && (all || (e.venueId != null && scope.venueIds.includes(e.venueId))));
  return {
    scope: all ? "all" : "own",
    events: mine
      .map((e) => ({
        key: e.key,
        name: e.name,
        eventKey: e.eventKey,
        venueName: e.venueName,
        invoiceId: e.invoiceId,
        invoiceNumber: e.invoiceNumber,
        due: e.due,
        overdue: e.overdue,
        nextDueKey: e.steps.filter((s) => s.unpaid > 0 && s.dueKey >= todayKey).map((s) => s.dueKey).sort()[0] ?? null,
      }))
      .sort((a, b) => b.overdue - a.overdue || (a.eventKey ?? "9").localeCompare(b.eventKey ?? "9")),
  };
}

// ------------------------------------------------------------
// small text helpers
// ------------------------------------------------------------

/** F20: an advance has no bill or confirmed work, so "every check passed" would not be true of it. */
function advanceNote(advances: number, all: number): string {
  if (!advances) return "Every check passed.";
  if (advances === all) return `${all === 1 ? "An advance" : "Advances"}: no bill or confirmed work yet.`;
  return `${advances === 1 ? "1 is an advance" : `${advances} are advances`}: no bill or confirmed work yet. The rest passed every check.`;
}

function short(n: number): string {
  const r = Math.round(n);
  return Math.abs(r) >= 100_000 ? `₹${(r / 100_000).toFixed(2).replace(/\.?0+$/, "")}L` : `₹${r.toLocaleString("en-IN")}`;
}
function dayShort(k: string): string {
  return new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}
function weekday(k: string): string {
  return new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
}

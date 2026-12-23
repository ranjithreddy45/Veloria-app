// ============================================================
// finance-ops step 3: money owed for events, and who works in Finance.
// Read-only. "Event" is the booking, or else the quotation and its won lead
// (DECISIONS F6): the event day is the booking date, else the quotation's,
// else the lead's. Instalments are the invoice's own (30/50/20, F11).
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { COLLECTIBLE_INVOICE_STATUSES } from "@/lib/finance/issued-invoices";
import { istDayKey, type WorkCalendar } from "@/lib/hr-ops/calendar";
import { FINANCE_CALENDAR, type EventDueFacts } from "@/lib/finance-ops/chase";
import { approvedCreditDays } from "./credit";
import { quoteIdsForInvoices } from "./invoice-quote";

type Db = Prisma.TransactionClient | typeof prisma;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

export interface EventDueRow extends EventDueFacts {
  invoiceNumber: string;
  status: string;
  /** The salesperson who owns it: the lead's owner, else whoever raised the invoice. */
  ownerUserId: string | null;
  salesTeam: string | null;
  pendingInstallments: { label: string; amount: number; dueDay: string }[];
  /** One event, however many invoices: the booking, else the quotation, else the invoice. */
  eventKey: string;
}

/** An invoice whose booking was cancelled is not money to collect (cancelBooking leaves the invoice open). */
export const NOT_CANCELLED_BOOKING: Prisma.InvoiceWhereInput = { OR: [{ bookingId: null }, { booking: { status: { not: "CANCELLED" } } }] };

/**
 * Invoices with money still to collect (collectible, balance above zero), or
 * with `includePaid`, also paid ones (for "collected" on Finance: Today).
 */
export async function loadEventDues(opts: { includePaid?: boolean; invoiceIds?: string[] } = {}, db: Db = prisma): Promise<EventDueRow[]> {
  const statuses: string[] = [...COLLECTIBLE_INVOICE_STATUSES, ...(opts.includePaid ? ["PAID"] : [])];
  const invoices = await db.invoice.findMany({
    where: {
      status: { in: statuses as Prisma.EnumInvoiceStatusFilter["in"] },
      ...(opts.includePaid ? {} : { balanceDue: { gt: 0 } }),
      ...(opts.invoiceIds ? { id: { in: opts.invoiceIds } } : {}),
      ...NOT_CANCELLED_BOOKING,
    },
    select: {
      id: true, invoiceNumber: true, status: true, totalAmount: true, balanceDue: true, createdAt: true, createdById: true, salesQuotationId: true, bookingId: true,
      booking: { select: { date: true, eventName: true, venue: { select: { name: true } } } },
      installments: { select: { label: true, amount: true, dueDate: true, status: true }, orderBy: [{ dueDate: "asc" }, { order: "asc" }] },
    },
    // No cap: every open invoice is chased (a cap silently dropped the rest).
    orderBy: { createdAt: "asc" },
  });
  if (!invoices.length) return [];
  const quoteOf = await quoteIdsForInvoices(invoices, db);
  const quoteIds = [...new Set(quoteOf.values())];
  const quotes = quoteIds.length
    ? await db.salesQuotation.findMany({ where: { id: { in: quoteIds } }, select: { id: true, eventDate: true, occasion: true, leadId: true, customVenueName: true, venue: { select: { name: true } } } })
    : [];
  const leadIds = [...new Set(quotes.map((q) => q.leadId).filter((x): x is string => !!x))];
  const [leads, credits] = await Promise.all([
    leadIds.length ? db.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, eventDate: true, eventType: true, assignedToId: true, salesTeam: true } }) : [],
    approvedCreditDays(db, invoices.map((i) => i.id)),
  ]);
  const quoteById = new Map(quotes.map((q) => [q.id, q]));
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const creditBy = credits;

  return invoices.map((inv) => {
    const quoteId = quoteOf.get(inv.id);
    const q = quoteId ? quoteById.get(quoteId) : undefined;
    const lead = q?.leadId ? leadById.get(q.leadId) : undefined;
    const eventDay = inv.booking?.date ? dateOnly(inv.booking.date) : q?.eventDate ? istDayKey(q.eventDate) : lead?.eventDate ? istDayKey(lead.eventDate) : null;
    const kind = inv.booking?.eventName || q?.occasion || lead?.eventType || "Event";
    const place = inv.booking?.venue?.name || q?.venue?.name || q?.customVenueName || null;
    const total = num(inv.totalAmount);
    const balance = Math.max(0, num(inv.balanceDue));
    const creditDay = creditBy.get(inv.id);
    return {
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      status: inv.status,
      eventDay,
      total,
      paid: Math.max(0, total - balance),
      balance,
      createdAt: inv.createdAt,
      installments: inv.installments.filter((i) => i.status !== "CANCELLED").map((i) => ({ amount: num(i.amount), dueDay: istDayKey(i.dueDate) })),
      pendingInstallments: inv.installments.filter((i) => i.status === "PENDING").map((i) => ({ label: i.label, amount: num(i.amount), dueDay: istDayKey(i.dueDate) })),
      credit: creditDay ? { creditDay } : null,
      label: place ? `${kind} at ${place}` : kind,
      ownerUserId: lead?.assignedToId ?? inv.createdById ?? null,
      salesTeam: lead?.salesTeam ?? null,
      eventKey: inv.bookingId ? `booking:${inv.bookingId}` : quoteId ? `quote:${quoteId}` : `invoice:${inv.id}`,
    };
  });
}

/** People who act as Finance: a FINANCE grant, or the CRM Finance role (DECISIONS F1). Active users only. */
export async function financeUserIds(db: Db = prisma): Promise<string[]> {
  const [grants, roles] = await Promise.all([
    db.hrOpsRoleGrant.findMany({ where: { role: "FINANCE", revokedAt: null, user: { isActive: true } }, select: { userId: true } }),
    db.user.findMany({ where: { role: "FINANCE", isActive: true }, select: { id: true } }),
  ]);
  return [...new Set([...grants.map((g) => g.userId), ...roles.map((u) => u.id)])];
}

/** The MD: an active, unscoped CEO grant. */
export async function mdUserIds(db: Db = prisma): Promise<string[]> {
  const grants = await db.hrOpsRoleGrant.findMany({
    where: { role: "CEO", revokedAt: null, legalEntityId: null, departmentId: null, location: null, user: { isActive: true } },
    select: { userId: true },
  });
  return [...new Set(grants.map((g) => g.userId))];
}

/** The head of the lead's sales team, else every active Sales Head (spec §5: "Sales Head after 2 calls"). */
export async function salesHeadIds(team: string | null, db: Db = prisma): Promise<string[]> {
  if (team) {
    const t = await db.salesTeam.findUnique({ where: { key: team }, select: { headUserId: true } });
    if (t?.headUserId) return [t.headUserId];
  }
  const heads = await db.user.findMany({ where: { role: "SALES_HEAD", isActive: true }, select: { id: true } });
  return heads.map((h) => h.id);
}

/** Finance's calendar with company-wide holidays (the HR-ops holiday list). */
export async function financeCalendar(now: Date, db: Db = prisma): Promise<WorkCalendar> {
  const rows = await db.holiday.findMany({
    where: { legalEntityId: null, location: null, date: { gte: new Date(now.getTime() - 40 * 86_400_000), lte: new Date(now.getTime() + 90 * 86_400_000) } },
    select: { date: true },
  });
  return { ...FINANCE_CALENDAR, holidays: rows.map((r) => dateOnly(r.date)) };
}

/** The day step 3 started watching receipts, bank lines and closes (first tick). Older records are not chased. */
export const SINCE_KEY = "finops.chaseSince";
export async function chaseSince(now: Date, db: Db = prisma): Promise<string> {
  const row = await db.hrOpsSetting.findUnique({ where: { key: SINCE_KEY }, select: { value: true } });
  if (typeof row?.value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.value)) return row.value;
  const day = istDayKey(now);
  await db.hrOpsSetting.upsert({ where: { key: SINCE_KEY }, create: { key: SINCE_KEY, value: day }, update: {} });
  return day;
}

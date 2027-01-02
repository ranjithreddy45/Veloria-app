import "server-only";
import { advanceReachedAt } from "@/lib/crm/advances";
import { CLOSE_LIST_SIZE, closeToday, type CloseItem } from "@/lib/crm/close-today";
import { wonWithoutPayment } from "@/lib/crm/daily-sales-report.server";
import { pipelineOf, type OpenLead, type Pipeline } from "@/lib/crm/game-plan";
import { istDayKey, istDayOfMonth, istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { lastContacts } from "@/lib/crm/lead-queue.server";
import { sumMonth } from "@/lib/crm/lead-team";
import { rankRace, type Racer } from "@/lib/crm/sales-race";
import { monthAgainstTarget } from "@/lib/crm/sales-targets.server";
import { prisma } from "@/lib/prisma";
import { currentPeriod } from "@/lib/velos/config";

export interface CloseLead extends CloseItem {
  name: string;
  phone: string | null;
  quoteTotal: number | null;
}

export interface SalesGame {
  month: string;
  daysLeft: number;
  viewerId: string;
  racers: Racer[];
  team: { achieved: number; target: number };
  /** Null when the viewer has no open leads of their own. */
  close: { items: CloseLead[]; waiting: number; done: number } | null;
}

/** The race and the viewer's own "Close today" list. Null = no targets and nothing to close. */
export async function loadSalesGame(viewerId: string, now: Date = new Date()): Promise<SalesGame | null> {
  const [months, close] = await Promise.all([monthAgainstTarget(null, now), loadCloseToday(viewerId, now)]);
  const ids = [...months].filter(([, m]) => m.targetValue > 0).map(([id]) => id);
  if (ids.length === 0 && !close) return null;

  const [users, points] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }),
    prisma.velosLedger.groupBy({ by: ["userId"], where: { userId: { in: ids }, period: currentPeriod() }, _sum: { points: true } }),
  ]);
  const pointsOf = new Map(points.map((p) => [p.userId, p._sum.points ?? 0]));
  const whole = sumMonth(months.values());
  const { day, days } = istDayOfMonth(now);
  return {
    month: new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" }).format(now),
    daysLeft: days - day + 1,
    viewerId,
    racers: rankRace(
      users.map((u) => {
        const m = months.get(u.id)!;
        return { id: u.id, name: u.name ?? u.email ?? "Unnamed", achieved: m.value, target: m.targetValue, points: pointsOf.get(u.id) ?? 0 };
      }),
    ),
    team: { achieved: whole.value, target: whole.targetValue },
    close,
  };
}

/** One of the team's leads nearest to closing, with who holds it. */
export interface TeamCloseLead extends CloseLead {
  ownerId: string;
  ownerName: string;
  eventDate: Date | null;
}

/**
 * The whole sales team's leads nearest to closing (the same rules as each
 * person's "Close today", lib/crm/close-today), for the Sales dashboard. Only
 * leads held by a salesperson. `size` = how many to list; `waiting` says how
 * many qualified.
 */
export async function loadTeamClose(now: Date = new Date(), size = 8): Promise<{ items: TeamCloseLead[]; waiting: number; done: number }> {
  const sales = await prisma.user.findMany({ where: { isActive: true, role: { in: ["SALES_EXEC", "SALES_HEAD"] } }, select: { id: true, name: true, email: true } });
  const nameOf = new Map(sales.map((u) => [u.id, u.name ?? u.email ?? "Unnamed"]));
  const close = await loadClose({ in: sales.map((u) => u.id) }, now, size);
  if (!close) return { items: [], waiting: 0, done: 0 };
  return {
    ...close,
    items: close.items.map((i) => ({ ...i, ownerId: i.ownerId ?? "", ownerName: i.ownerId ? (nameOf.get(i.ownerId) ?? "Unknown") : "Nobody" })),
  };
}

/** One person's own "Close today" list. Null = they hold no open lead. */
export async function loadCloseToday(userId: string, now: Date): Promise<SalesGame["close"]> {
  const close = await loadClose(userId, now, CLOSE_LIST_SIZE);
  // Drop the team-only fields (ownerId, eventDate) a person's own list never shows.
  return close && { ...close, items: close.items.map(({ id, name, phone, quoteTotal, step, reasons, score }) => ({ id, name, phone, quoteTotal, step, reasons, score })) };
}

type Owner = string | { in: string[] } | { not: null };

/**
 * The open leads these people hold whose advance is not in yet, with each
 * one's waiting quotation and last contact. The one read behind "Close today"
 * and the game plan, so the two can never disagree about a lead. Null = they
 * hold no open lead at all.
 */
async function openLeadFacts(owner: Owner) {
  const leads = await prisma.lead.findMany({
    where: { assignedToId: owner, deletedAt: null, status: { notIn: ["WON", "LOST"] } },
    select: {
      id: true, contactId: true, status: true, title: true, eventDate: true, followUpDate: true, lastTouchedAt: true, assignedToId: true,
      contact: { select: { firstName: true, lastName: true, phone: true } },
    },
  });
  if (leads.length === 0) return null;

  const [contacts, quotes] = await Promise.all([
    lastContacts(leads),
    prisma.salesQuotation.findMany({
      where: { leadId: { in: leads.map((l) => l.id) }, status: { in: ["APPROVED", "SENT", "CONVERTED"] }, supersededById: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, leadId: true, invoiceId: true, grandTotal: true, taxAmount: true, approvedAt: true, sentAt: true },
    }),
  ]);
  // The advance is in: closed, even if nobody has marked the lead Won yet.
  const invoices = await prisma.invoice.findMany({
    where: { id: { in: quotes.flatMap((q) => q.invoiceId ?? []) }, status: { notIn: ["CANCELLED", "REFUNDED"] } },
    select: { id: true, totalAmount: true, payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } } },
  });
  const paid = new Set(invoices.filter((i) => advanceReachedAt(Number(i.totalAmount), i.payments)).map((i) => i.id));
  const closed = new Set(quotes.filter((q) => q.invoiceId && paid.has(q.invoiceId)).map((q) => q.leadId));
  const quoteOf = new Map(quotes.map((q) => [q.leadId, q]));
  return leads
    .filter((l) => !closed.has(l.id))
    .map((l) => {
      const q = quoteOf.get(l.id);
      const called = contacts.get(l.id);
      return {
        ...l,
        name: `${l.contact.firstName} ${l.contact.lastName ?? ""}`.trim() || l.title,
        lastContactAt: called && (!l.lastTouchedAt || called > l.lastTouchedAt) ? called : l.lastTouchedAt,
        quoteId: q?.id ?? null,
        quoteTotal: q ? Number(q.grandTotal) : null,
        /** Without GST, the way a target counts it. */
        quoteValue: q ? Math.max(0, Number(q.grandTotal) - Number(q.taxAmount)) : null,
        quotedAt: q?.sentAt ?? q?.approvedAt ?? null,
      };
    });
}

/** Open leads with a quotation out and no advance in yet: one person's, or (null) everyone's. The dashboard's "View plan". */
export async function loadOpenQuotes(ownerId: string | null, now: Date = new Date()): Promise<{ leadId: string; quoteId: string; name: string; ownerId: string | null; value: number }[]> {
  const leads = await openLeadFacts(ownerId ?? { not: null });
  // An event whose day has passed cannot be won any more.
  const today = istDayKey(now);
  return (leads ?? []).flatMap((l) => (l.quoteId && l.quoteValue && (!l.eventDate || istDayKey(l.eventDate) >= today) ? [{ leadId: l.id, quoteId: l.quoteId, name: l.name, ownerId: l.assignedToId, value: l.quoteValue }] : []));
}

async function loadClose(
  owner: Owner,
  now: Date,
  size: number,
): Promise<{ items: (CloseLead & { ownerId: string | null; eventDate: Date | null })[]; waiting: number; done: number } | null> {
  const leads = await openLeadFacts(owner);
  if (!leads) return null;
  const byId = new Map(leads.map((l) => [l.id, l]));
  const list = closeToday(leads, now, size);
  return {
    ...list,
    items: list.items.map((i) => {
      const l = byId.get(i.id)!;
      return { ...i, name: l.name, phone: l.contact.phone, quoteTotal: l.quoteTotal, ownerId: l.assignedToId, eventDate: l.eventDate };
    }),
  };
}

/**
 * These people's leads marked Won this month with no payment recorded (the
 * 7 PM report's rule, so the count is the report's "won, unpaid"), each with
 * its quotation without GST. They are not open leads, so the open-lead read
 * above never sees them; the game plan puts collecting them first.
 */
async function wonUnpaidFacts(ownerIds: string[], now: Date): Promise<OpenLead[]> {
  const { year, month } = istMonthOf(now);
  const { start, end } = istMonthWindow(year, month);
  const owners = new Set(ownerIds);
  const ids = (await wonWithoutPayment(start, end)).filter((l) => l.assignedToId !== null && owners.has(l.assignedToId)).map((l) => l.id);
  if (ids.length === 0) return [];
  const [leads, quotes] = await Promise.all([
    prisma.lead.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, eventDate: true, assignedToId: true, lastTouchedAt: true, contact: { select: { firstName: true, lastName: true } } } }),
    prisma.salesQuotation.findMany({
      where: { leadId: { in: ids }, status: { in: ["APPROVED", "SENT", "CONVERTED"] }, supersededById: null },
      orderBy: { createdAt: "asc" },
      select: { leadId: true, grandTotal: true, taxAmount: true },
    }),
  ]);
  const quoteOf = new Map(quotes.map((q) => [q.leadId, q]));
  return leads.map((l) => {
    const q = quoteOf.get(l.id);
    return {
      id: l.id,
      name: `${l.contact.firstName} ${l.contact.lastName ?? ""}`.trim() || l.title,
      ownerId: l.assignedToId,
      status: "WON",
      eventDate: l.eventDate,
      followUpDate: null,
      lastTouchedAt: l.lastTouchedAt,
      lastContactAt: l.lastTouchedAt,
      quoteValue: q ? Math.max(0, Number(q.grandTotal) - Number(q.taxAmount)) : null,
    };
  });
}

/**
 * What these people have in hand to reach the target: leads marked Won with
 * no payment, quotations waiting for an advance, quiet ones, warm leads with
 * no quotation, follow-ups past due (lib/crm/game-plan). `all` is everyone
 * together; `byOwner` each on their own.
 */
export async function loadPipelines(ownerIds: string[], now: Date = new Date(), /** The people `all` adds up. Default: everyone asked for. */ allOf?: readonly string[], /** How many leads each list of `all` names (the sprint's calculator wants more than the plan's three). */ size = 3): Promise<{ all: Pipeline; byOwner: Map<string, Pipeline> }> {
  if (ownerIds.length === 0) return { all: pipelineOf([], now), byOwner: new Map() };
  const [open, won] = await Promise.all([openLeadFacts({ in: ownerIds }), wonUnpaidFacts(ownerIds, now)]);
  const leads: OpenLead[] = [...(open ?? []).map((l) => ({ ...l, ownerId: l.assignedToId })), ...won];
  const byOwner = new Map(ownerIds.map((id) => [id, pipelineOf(leads.filter((l) => l.ownerId === id), now)]));
  const team = allOf ? new Set(allOf) : null;
  return { all: pipelineOf(team ? leads.filter((l) => l.ownerId !== null && team.has(l.ownerId)) : leads, now, size), byOwner };
}

import "server-only";
import { advanceReachedAt } from "@/lib/crm/advances";
import { closeToday, type CloseItem } from "@/lib/crm/close-today";
import { istDayOfMonth } from "@/lib/crm/ist-month";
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

async function loadCloseToday(userId: string, now: Date): Promise<SalesGame["close"]> {
  const leads = await prisma.lead.findMany({
    where: { assignedToId: userId, deletedAt: null, status: { notIn: ["WON", "LOST"] } },
    select: {
      id: true, contactId: true, status: true, title: true, eventDate: true, followUpDate: true, lastTouchedAt: true,
      contact: { select: { firstName: true, lastName: true, phone: true } },
    },
  });
  if (leads.length === 0) return null;

  const [contacts, quotes] = await Promise.all([
    lastContacts(leads),
    prisma.salesQuotation.findMany({
      where: { leadId: { in: leads.map((l) => l.id) }, status: { in: ["APPROVED", "SENT", "CONVERTED"] }, supersededById: null },
      orderBy: { createdAt: "asc" },
      select: { leadId: true, invoiceId: true, grandTotal: true, approvedAt: true, sentAt: true },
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
  const byId = new Map(leads.map((l) => [l.id, l]));
  const list = closeToday(
    leads.filter((l) => !closed.has(l.id)).map((l) => {
      const q = quoteOf.get(l.id);
      const called = contacts.get(l.id);
      return {
        ...l,
        lastContactAt: called && (!l.lastTouchedAt || called > l.lastTouchedAt) ? called : l.lastTouchedAt,
        quoteTotal: q ? Number(q.grandTotal) : null,
        quotedAt: q?.sentAt ?? q?.approvedAt ?? null,
      };
    }),
    now,
  );
  return {
    ...list,
    items: list.items.map((i) => {
      const l = byId.get(i.id)!;
      const q = quoteOf.get(i.id);
      return { ...i, name: `${l.contact.firstName} ${l.contact.lastName ?? ""}`.trim() || l.title, phone: l.contact.phone, quoteTotal: q ? Number(q.grandTotal) : null };
    }),
  };
}

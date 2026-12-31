import "server-only";
import { advancesBetween } from "@/lib/crm/advances.server";
import { firstPaidAt } from "@/lib/crm/advances";
import { istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { OWN_SHOW_AROUND } from "@/lib/crm/visit-task";
import { prisma } from "@/lib/prisma";
import { awardVelos, clawbackEntity } from "@/lib/velos/award";

// ============================================================
// Points for closing steps, paid from what really happened.
// ------------------------------------------------------------
// Every hour: a quotation approved, a site visit done, an advance received.
// Read from the records themselves, so nobody earns points by pressing a button,
// and it does not matter who typed the payment in. The salesperson on the lead
// gets them. Paying twice is impossible (one ledger key per lead or invoice).
// ============================================================

/** Nothing before the game began is paid. */
const GAME_START = istMonthWindow(2026, 12).start;
const DAY = 24 * 60 * 60 * 1000;

/** On top of the points for any advance: 10 for every full ₹50,000 of the booking. */
export function advancePoints(base: number, bookingValue: number): number {
  return base + Math.floor(Math.max(0, bookingValue) / 50_000) * 10;
}

export async function settleSalesPoints(now: Date = new Date()): Promise<{ awarded: number; takenBack: number }> {
  const { year, month } = istMonthOf(now);
  const monthStart = istMonthWindow(year, month).start;
  // The first days of a month still pick up the last hours of the one before.
  const since = new Date(Math.max(GAME_START.getTime(), Math.min(monthStart.getTime(), now.getTime() - 3 * DAY)));
  const lead = { select: { assignedToId: true, deletedAt: true } };

  const [advances, quotes, visits, tasks, config] = await Promise.all([
    advancesBetween(since, now),
    prisma.salesQuotation.findMany({
      where: { status: { in: ["APPROVED", "SENT", "CONVERTED"] }, approvedAt: { gte: since, lte: now }, leadId: { not: null } },
      orderBy: { approvedAt: "asc" },
      select: { leadId: true, approvedAt: true, lead },
    }),
    prisma.siteVisitBooking.findMany({
      where: { status: "COMPLETED", completedAt: { gte: since, lte: now }, leadId: { not: null } },
      select: { leadId: true, completedAt: true, assignedToId: true },
    }),
    prisma.task.findMany({
      where: { ...OWN_SHOW_AROUND, status: "DONE", completedAt: { gte: since, lte: now }, leadId: { not: null } },
      select: { leadId: true, completedAt: true, assigneeId: true },
    }),
    prisma.velosConfig.findUnique({ where: { eventType: "advance_received" }, select: { points: true } }),
  ]);

  let awarded = 0;
  const pay = async (userId: string | null | undefined, eventType: string, entityType: string, entityId: string, at: Date, pointsOverride?: number) => {
    if (!userId) return;
    const r = await awardVelos(prisma, { userId, eventType, entityType, entityId, at, pointsOverride });
    if (r.awarded) awarded += 1;
  };

  // An admin who sets the advance to 0 points has switched it off.
  if (config && config.points > 0) {
    for (const a of advances) await pay(a.ownerId, "advance_received", "invoice", a.invoiceId, a.at, advancePoints(config.points, a.value));
  }
  // Once per lead: a second version of a quotation is not a second step.
  for (const q of quotes) if (!q.lead?.deletedAt) await pay(q.lead?.assignedToId, "quote_sent", "lead", q.leadId!, q.approvedAt!);
  for (const v of visits) await pay(v.assignedToId, "site_visit_done", "lead", v.leadId!, v.completedAt!);
  for (const t of tasks) await pay(t.assigneeId, "site_visit_done", "lead", t.leadId!, t.completedAt!);

  return { awarded, takenBack: await takeBackRefunded(now) };
}

/** A booking that was refunded or cancelled, or whose payments were all removed, gives its points back. */
async function takeBackRefunded(now: Date): Promise<number> {
  const paid = await prisma.velosLedger.findMany({
    where: { eventType: "advance_received", entityType: "invoice", awardedAt: { gte: new Date(now.getTime() - 120 * DAY) } },
    select: { entityId: true },
  });
  if (paid.length === 0) return 0;
  const invoices = await prisma.invoice.findMany({
    where: { id: { in: paid.map((p) => p.entityId) } },
    select: { id: true, status: true, totalAmount: true, payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } } },
  });
  let n = 0;
  for (const i of invoices) {
    const stands = i.status !== "CANCELLED" && i.status !== "REFUNDED" && firstPaidAt(i.payments) !== null;
    if (!stands) n += (await clawbackEntity(prisma, i.id, "Advance refunded or cancelled")).reversed;
  }
  return n;
}

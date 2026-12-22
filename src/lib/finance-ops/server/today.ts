// ============================================================
// finance-ops step 3: what Finance: Today shows (screen 1). Read-only,
// plain JSON out. Items come from the tick; the page refreshes them first.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { actNowOrder, dayLabel, effectiveMdAt, needsFinanceNow, RULE_DO, type ChaseRule } from "@/lib/finance-ops/chase";
import { loadEventDues } from "./receivables";
import { closeView } from "./close";

export interface ItemView {
  id: string;
  rule: ChaseRule;
  title: string;
  detail: string | null;
  amount: number | null;
  link: string | null;
  entityType: string;
  entityId: string;
  doLabel: string;
  doKind: "CALL" | "CLOSE" | "ASK" | "RESOLVE";
  late: boolean;
  withMd: boolean;
  callCount: number;
  waitingFor: string | null;
  askedAt: string | null;
  promisedDate: string | null;
  canMoveDate: boolean;
  lastAction: string | null;
  lastActionNote: string | null;
  mdDecision: string | null;
}

export interface TodayView {
  day: string;
  dayLabel: string;
  collect: { toCollect: number; events: number; collected: number; total: number };
  actNow: ItemView[];
  waiting: ItemView[];
  forMd: ItemView[];
  unexplained: number;
  closedToday: boolean;
  dueNext: { invoiceId: string; label: string; dueDay: string; dueLabel: string; amount: number }[];
  creditWaiting: { id: string; invoiceId: string; invoiceNumber: string; poNumber: string; creditDate: string; addedBy: string; addedById: string }[];
  people: { id: string; name: string; role: string }[];
}

export async function todayView(now: Date): Promise<TodayView> {
  const day = istDayKey(now);
  const weekEnd = shiftDayKey(day, 7);
  const [dues, items, close, credits, people] = await Promise.all([
    loadEventDues({ includePaid: true }),
    prisma.finChaseItem.findMany({ where: { status: "OPEN" }, take: 500 }),
    closeView(now),
    prisma.finCorporateCredit.findMany({ where: { approvedAt: null, revokedAt: null }, orderBy: { createdAt: "asc" }, take: 50 }),
    prisma.user.findMany({ where: { isActive: true, role: { notIn: ["CLIENT", "VENUE_OWNER", "VENDOR"] } }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true }, take: 500 }),
  ]);
  const week = dues.filter((d) => d.eventDay && d.eventDay >= day && d.eventDay <= weekEnd);
  const collect = {
    toCollect: week.filter((d) => d.status !== "PAID").reduce((t, d) => t + d.balance, 0),
    events: week.length,
    collected: week.reduce((t, d) => t + d.paid, 0),
    total: week.reduce((t, d) => t + d.total, 0),
  };

  const nameOf = new Map(people.map((p) => [p.id, p.name ?? "Someone"]));
  const missing = [...new Set(items.map((i) => i.waitingForUserId).concat(credits.map((c) => c.createdById)).filter((x): x is string => !!x && !nameOf.has(x)))];
  if (missing.length) for (const u of await prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, name: true } })) nameOf.set(u.id, u.name ?? "Someone");

  const ordered = actNowOrder(items.map((i) => ({ ...i, eventDay: i.eventDay })), now);
  const view = (i: (typeof ordered)[number]): ItemView => {
    const md = effectiveMdAt(i);
    const def = RULE_DO[i.rule as ChaseRule] ?? { label: "Open", kind: "CLOSE" as const };
    return {
      id: i.id, rule: i.rule as ChaseRule, title: i.title, detail: i.detail, amount: i.amount == null ? null : Number(i.amount), link: i.link,
      entityType: i.entityType, entityId: i.entityId, doLabel: def.label, doKind: def.kind,
      late: i.dueAt <= now, withMd: !!md && md <= now, callCount: i.callCount,
      waitingFor: i.waitingForUserId ? nameOf.get(i.waitingForUserId) ?? "Someone" : null,
      askedAt: i.askedAt?.toISOString() ?? null,
      promisedDate: i.promisedDate ? i.promisedDate.toISOString().slice(0, 10) : null,
      canMoveDate: i.dateSetCount < 2,
      lastAction: i.lastAction, lastActionNote: i.lastActionNote, mdDecision: i.mdDecision,
    };
  };
  const actNow = ordered.filter((i) => needsFinanceNow(i, now)).map(view);
  const waiting = ordered.filter((i) => !needsFinanceNow(i, now)).map(view);
  const forMd = ordered.filter((i) => {
    const md = effectiveMdAt(i);
    return md && md <= now;
  }).map(view);

  const dueNext = dues
    .filter((d) => d.status !== "PAID")
    .flatMap((d) =>
      // Approved corporate credit: the whole balance is due on the credit date.
      d.credit
        ? d.credit.creditDay >= day && d.balance > 0
          ? [{ invoiceId: d.invoiceId, label: d.label, dueDay: d.credit.creditDay, dueLabel: d.credit.creditDay === day ? "due today, on credit" : `due ${dayLabel(d.credit.creditDay)}, on credit`, amount: d.balance }]
          : []
        : d.pendingInstallments.filter((p) => p.dueDay >= day).map((p) => ({ invoiceId: d.invoiceId, label: d.label, dueDay: p.dueDay, dueLabel: p.dueDay === day ? "due today" : `due ${dayLabel(p.dueDay)}`, amount: p.amount })),
    )
    .sort((a, b) => (a.dueDay < b.dueDay ? -1 : a.dueDay > b.dueDay ? 1 : b.amount - a.amount))
    .slice(0, 6);

  const invoiceNos = credits.length ? await prisma.invoice.findMany({ where: { id: { in: credits.map((c) => c.invoiceId) } }, select: { id: true, invoiceNumber: true } }) : [];
  const noBy = new Map(invoiceNos.map((i) => [i.id, i.invoiceNumber]));

  return {
    day,
    dayLabel: dayLabel(day),
    collect,
    actNow,
    waiting,
    forMd,
    unexplained: close.left,
    closedToday: !!close.closed,
    dueNext,
    creditWaiting: credits.map((c) => ({ id: c.id, invoiceId: c.invoiceId, invoiceNumber: noBy.get(c.invoiceId) ?? "Invoice", poNumber: c.poNumber, creditDate: c.creditDate.toISOString().slice(0, 10), addedBy: nameOf.get(c.createdById) ?? "Finance", addedById: c.createdById })),
    people: people.map((p) => ({ id: p.id, name: p.name ?? "Someone", role: p.role })),
  };
}

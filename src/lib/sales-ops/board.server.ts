import "server-only";
import { prisma } from "@/lib/prisma";
import { safeName, wonInWindow } from "@/lib/fix-list/checks/rules";
import { leadsWithPayment } from "@/lib/fix-list/checks/lead-payments.server";
import { istDayWindow } from "@/lib/home/ist";
import { salesAccountabilityOn } from "./access.server";
import { deletedToReview } from "./deletions.server";
import { dayCount, lateAt, waitingAt, unpaidReasonHolds, type DayCount } from "./rules";

// ============================================================
// Everything the Sales accountability page shows. Reads only.
// ============================================================

const DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const CLOSED = ["WON", "LOST"] as ("WON" | "LOST")[];
const contactSelect = { select: { firstName: true, lastName: true, company: true } } as const;

export interface MissedRow {
  id: string;
  leadId: string;
  customer: string;
  owner: string;
  dueAt: Date;
  eventDate: Date | null;
  value: number | null;
  late: boolean;
  /** The last thing that was done about it, if any. */
  last: { kind: string; note: string | null; by: string | null; at: Date } | null;
}
export interface DoneRow {
  id: string;
  leadId: string;
  customer: string;
  owner: string;
  kind: string;
  note: string | null;
  by: string | null;
  at: Date;
}
export interface LeadRow {
  leadId: string;
  customer: string;
  owner: string;
  detail: string | null;
  at: Date | null;
  value: number | null;
}
export interface Board {
  waiting: MissedRow[];
  /** Acted on, the customer not contacted yet; comes back after two days. */
  acted: MissedRow[];
  doneToday: DoneRow[];
  days: { key: Date; count: DayCount }[];
  deleted: { total: number; talked: number };
  unpaid: LeadRow[];
  noValue: LeadRow[];
  /** Every open lead whose follow-up has passed, as the leads list counts it (due=overdue). */
  overdue: { ownerId: string; owner: string; n: number }[];
}

export async function loadBoard(now: Date = new Date()): Promise<Board> {
  const from = istDayWindow(now, -(DAYS - 1)).start;
  const [items, unpaid, noValue, deleted, first] = await Promise.all([
    prisma.salesLeaderItem.findMany({
      where: { OR: [{ clearedAt: null }, { clearedAt: { gte: from } }, { actions: { some: { createdAt: { gte: from } } } }] },
      include: { actions: { orderBy: { createdAt: "desc" } } },
      orderBy: { dueAt: "asc" },
    }),
    wonUnpaid(now),
    quotedNoValue(),
    deletedToReview(),
    prisma.salesLeaderItem.aggregate({ _min: { raisedAt: true } }),
  ]);

  const overdue = await prisma.lead.groupBy({
    by: ["assignedToId"],
    where: {
      deletedAt: null,
      status: { notIn: CLOSED },
      followUpDate: { lt: now },
    },
    _count: { _all: true },
  });

  const leads = new Map(
    (
      await prisma.lead.findMany({
        where: { id: { in: items.map((i) => i.leadId) } },
        select: { id: true, title: true, eventDate: true, estimatedValue: true, assignedToId: true, contact: contactSelect },
      })
    ).map((l) => [l.id, l]),
  );
  const people = await names([...items.map((i) => i.ownerId), ...[...leads.values()].map((l) => l.assignedToId), ...overdue.map((o) => o.assignedToId)]);
  const ownerOf = (id: string | null | undefined) => (id ? (people.get(id) ?? "Unknown") : "Nobody");

  const timed = items.map((i) => ({ ...i, acted: i.actions.map((a) => a.createdAt) }));
  const row = (i: (typeof timed)[number]): MissedRow => {
    const l = leads.get(i.leadId);
    const a = i.actions[0];
    return {
      id: i.id,
      leadId: i.leadId,
      customer: l ? safeName(l.contact, l.title) : "Lead",
      owner: ownerOf(l?.assignedToId ?? i.ownerId),
      dueAt: i.dueAt,
      eventDate: l?.eventDate ?? null,
      value: l?.estimatedValue ? Number(l.estimatedValue) : null,
      late: lateAt(i, now),
      last: a ? { kind: a.kind, note: a.note, by: a.byName, at: a.createdAt } : null,
    };
  };
  // Nearest event first, then the longest waiting.
  const urgent = (a: MissedRow, b: MissedRow) => soon(a, now) - soon(b, now) || a.dueAt.getTime() - b.dueAt.getTime();
  const today = istDayWindow(now);
  const open = timed.filter((i) => !i.clearedAt);

  return {
    waiting: open.filter((i) => waitingAt(i, now)).map(row).sort(urgent),
    acted: open.filter((i) => !waitingAt(i, now)).map(row).sort(urgent),
    doneToday: timed.flatMap((i) => {
      const r = row(i);
      return i.actions.filter((a) => a.createdAt >= today.start).map((a) => ({ id: a.id, leadId: i.leadId, customer: r.customer, owner: r.owner, kind: a.kind, note: a.note, by: a.byName, at: a.createdAt }));
    }).sort((a, b) => b.at.getTime() - a.at.getTime()),
    // No row for days before the list existed: "0 done" would be untrue.
    days: Array.from({ length: DAYS }, (_, n) => istDayWindow(now, -n))
      .filter((w) => first._min.raisedAt && w.end > first._min.raisedAt)
      .map((w) => ({ key: w.start, count: dayCount(timed, w.start, w.end, now) })),
    deleted: { total: deleted.length, talked: deleted.filter((d) => !d.hasOther && d.longestCall >= TALKED_SECONDS).length },
    unpaid,
    noValue,
    overdue: overdue
      .map((o) => ({ ownerId: o.assignedToId ?? "", owner: ownerOf(o.assignedToId), n: o._count._all }))
      .sort((a, b) => b.n - a.n),
  };
}

/** A call this long is likely a real conversation. */
export const TALKED_SECONDS = 120;

function soon(r: MissedRow, now: Date): number {
  return r.eventDate && r.eventDate.getTime() > now.getTime() - DAY ? r.eventDate.getTime() : Number.MAX_SAFE_INTEGER;
}

async function names(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.flatMap((i) => i ?? []))] } }, select: { id: true, name: true, email: true } });
  return new Map(users.map((u) => [u.id, u.name ?? u.email ?? "Unnamed"]));
}

/** Won since 1 October, no payment, and no reason that still holds. */
async function wonUnpaid(now: Date): Promise<LeadRow[]> {
  const [leads, paid] = await Promise.all([
    prisma.lead.findMany({
      where: { status: "WON", deletedAt: null },
      select: { id: true, title: true, wonAt: true, estimatedValue: true, bookingValue: true, deal: { select: { wonDate: true } }, contact: contactSelect, assignedTo: { select: { name: true } } },
    }),
    leadsWithPayment(),
  ]);
  const due = leads.filter((l) => !paid.has(l.id) && wonInWindow(l.wonAt ?? l.deal?.wonDate ?? null));
  const reasons = new Map((await prisma.leadWonUnpaid.findMany({ where: { leadId: { in: due.map((l) => l.id) } } })).map((r) => [r.leadId, r]));
  return due
    .filter((l) => !unpaidReasonHolds(reasons.get(l.id), now))
    .map((l) => ({
      leadId: l.id,
      customer: safeName(l.contact, l.title),
      owner: l.assignedTo?.name ?? "Nobody",
      detail: reasons.has(l.id) ? "The reason given has run out" : null,
      at: l.wonAt ?? l.deal?.wonDate ?? null,
      value: Number(l.bookingValue ?? l.estimatedValue ?? 0) || null,
    }))
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
}

/** Open leads at Proposal sent or Negotiation, or with an approved quotation, and no expected value. */
export async function quotedNoValue(): Promise<LeadRow[]> {
  const leads = await prisma.lead.findMany({
    where: {
      deletedAt: null,
      status: { notIn: CLOSED },
      AND: [
        { OR: [{ estimatedValue: null }, { estimatedValue: 0 }] },
        { OR: [{ status: { in: ["PROPOSAL_SENT", "NEGOTIATION"] } }, { salesQuotations: { some: { supersededById: null, status: { in: ["APPROVED", "SENT", "CONVERTED"] } } } }] },
      ],
    },
    select: {
      id: true, title: true, eventDate: true, contact: contactSelect, assignedTo: { select: { name: true } },
      salesQuotations: { where: { supersededById: null, status: { in: ["APPROVED", "SENT", "CONVERTED"] } }, orderBy: { createdAt: "desc" }, take: 1, select: { quoteNumber: true, grandTotal: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return leads.map((l) => ({
    leadId: l.id,
    customer: safeName(l.contact, l.title),
    owner: l.assignedTo?.name ?? "Nobody",
    detail: l.salesQuotations[0] ? `Quotation ${l.salesQuotations[0].quoteNumber}` : "No quotation in the app",
    at: l.eventDate,
    value: l.salesQuotations[0] ? Number(l.salesQuotations[0].grandTotal) : null,
  }));
}

/** For the 7 PM report: what waits, and what was acted on today. Undefined while the switch is off. */
export async function accountabilityForReport(now: Date): Promise<{ waiting: number; acted: number; late: number; deleted: number } | undefined> {
  if (!(await salesAccountabilityOn())) return undefined;
  const w = istDayWindow(now);
  const [items, deleted] = await Promise.all([
    prisma.salesLeaderItem.findMany({
      where: { OR: [{ clearedAt: null }, { clearedAt: { gte: w.start } }, { actions: { some: { createdAt: { gte: w.start } } } }] },
      include: { actions: { select: { createdAt: true } } },
    }),
    deletedToReview(),
  ]);
  const c = dayCount(items.map((i) => ({ ...i, acted: i.actions.map((a) => a.createdAt) })), w.start, w.end, now);
  return { waiting: c.waiting, acted: c.acted, late: c.late, deleted: deleted.length };
}

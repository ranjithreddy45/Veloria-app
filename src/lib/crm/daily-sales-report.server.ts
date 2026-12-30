import "server-only";
import { accountabilityForReport } from "@/lib/sales-ops/board.server";
import { wonInWhere } from "@/lib/crm/closed-days.server";
import { prisma } from "@/lib/prisma";
import { sendEmail, isEmailConfigured } from "@/lib/email";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { canonicalPhone } from "@/lib/phone";
import { reportSystemFailure } from "@/lib/ops-alert";
import { advancesBetween, closedLeads, type Advance } from "@/lib/crm/advances.server";
import { monthAgainstTarget, loadSalesHead } from "@/lib/crm/sales-targets.server";
import { venueKeysForLeads, NO_HALL, OUTSIDE_HALL } from "@/lib/crm/lead-hall.server";
import { istDayOfMonth, istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { istDateKey, istDayWindow, istHour } from "@/lib/home/ist";
import { sumMonth } from "@/lib/crm/lead-team";
import { targetPlan, type TargetPlan } from "@/lib/crm/target-plan";
import { SALES_TEAMS, salesTeamLabel } from "@/lib/crm/sales-team";
import { NO_OWNER } from "@/lib/crm/lead-queue-params";
import { QUALIFYING_CALL } from "@/lib/crm/lead-worklist";
import { groupCollections, summarizeCollections } from "@/lib/finance/collections";
import { loadPaymentSteps } from "@/lib/finance/collections.server";
import { chatsForReport } from "@/lib/front-desk/chat-list.server";
import { fixListMode, fixListWeekOld } from "@/lib/fix-list/run.server";
import {
  REPORT_HOUR_IST,
  REPORT_LAST_HOUR_IST,
  collectionsViewer,
  reportEmailHtml,
  reportForViewer,
  reportSubject,
  reportWhatsAppParams,
  type DailySalesReport,
  type ReportCollections,
  type ReportFixListPerson,
  type ReportPerson,
  type ReportTeam,
  type ReportToday,
  type ReportVenue,
} from "@/lib/crm/daily-sales-report";

// ============================================================
// The 7 PM sales report: gather the numbers and send them.
//
// Who gets it: DAILY_SALES_REPORT_TO, a comma list of email addresses (kept in
// the server's .env, not the code, because the repository is public). Each
// address gets the email, built for that reader: a salesperson sees only their
// own collections row (reportForViewer). A CRM user with that email and a
// phone on their profile also gets the WhatsApp, once
// DAILY_SALES_REPORT_WHATSAPP_TEMPLATE names an approved template.
//
// Runs from the 5-minute FAST lane. The first run at or after 7 PM India time
// sends; every address and phone is claimed once per day (CronLaneLease,
// insert-if-absent), so a doubled run never sends twice. A send that fails
// gives its claim back and is tried again on the next run, until 9 PM.
// While the CRM fix list is on (FIX_LIST_MODE=on), the full copy also lists
// who has fix-list items reminded every morning for 7+ days and still not
// fixed (counted from the first reminder); a salesperson's copy does not.
// Reads only: nothing in the CRM is changed.
// ============================================================

const OPEN = { notIn: ["WON", "LOST"] as ("WON" | "LOST")[] };

export interface ReportRunResult {
  skipped?: string;
  day?: string;
  emails: number;
  whatsapps: number;
  failed: number;
}

/** A salesperson's month, with the id the report itself never prints. */
export type SalesMonthPerson = ReportPerson & { id: string };

/**
 * The month so far, as the 7 PM report counts it: the team's target, today's
 * numbers, and each person with a target. The Sales dashboard reads the same
 * object, so what the owner sees at 9 AM is what the team is sent at 7 PM.
 */
export interface SalesMonth {
  dayStart: Date;
  dayEnd: Date;
  monthStart: Date;
  monthEnd: Date;
  day: number;
  days: number;
  head: { id: string; name: string } | null;
  /** Every advance this month; `closes` = each lead once, by its first-ever payment. */
  monthAdvances: Advance[];
  closes: Advance[];
  todayCloses: Advance[];
  leadsMonth: { id: string; createdAt: Date; assignedToId: string | null; salesTeam: string | null; preferredVenueId: string | null }[];
  quotes: { approvedAt: Date | null; venueId: string | null; lead: { assignedToId: string | null; deletedAt: Date | null } | null }[];
  wonNoPay: { id: string; assignedToId: string | null }[];
  /** The whole team against the sum of the targets. Null = nobody has a target. */
  whole: TargetPlan | null;
  people: SalesMonthPerson[];
  todayFor: (uid: string | null) => ReportToday;
  isToday: (d: Date | null) => boolean;
}

/** Build today's report. Reads only. */
export async function buildDailySalesReport(now: Date = new Date()): Promise<DailySalesReport> {
  const { day, head, closes, leadsMonth, quotes, whole, people, todayFor, isToday, monthStart, monthEnd, dayStart } = await loadSalesMonth(now);
  return finishDailySalesReport(now, { day, head, closes, leadsMonth, quotes, whole, people, todayFor, isToday, monthStart, monthEnd, dayStart });
}

/** The month's numbers, shared by the report and the Sales dashboard. Reads only. */
export async function loadSalesMonth(now: Date = new Date()): Promise<SalesMonth> {
  const { start: dayStart, end: dayEnd } = istDayWindow(now);
  const { year, month } = istMonthOf(now);
  const { start: monthStart, end: monthEnd } = istMonthWindow(year, month);
  const { day, days } = istDayOfMonth(now);

  const [monthAdvances, head] = await Promise.all([advancesBetween(monthStart, monthEnd), loadSalesHead()]);
  const months = await monthAgainstTarget(null, now, monthAdvances);
  // Closed = each lead once, in the month of its first-ever payment. An invoice
  // raised or settled this month for a lead that first paid earlier is not a close.
  const closes = closedLeads(monthAdvances, monthStart, monthEnd);
  const todayCloses = closedLeads(closes, dayStart, dayEnd);

  const notHidden = { deletedAt: null };
  const [leadsMonth, wonNoPay, callsToday, quotesMonth, overdue] = await Promise.all([
    prisma.lead.findMany({
      where: { ...notHidden, createdAt: { gte: monthStart, lt: monthEnd } },
      select: { id: true, createdAt: true, assignedToId: true, salesTeam: true, preferredVenueId: true },
    }),
    wonWithoutPayment(monthStart, monthEnd),
    prisma.callLog.findMany({
      where: { createdAt: { gte: dayStart, lt: dayEnd } },
      select: { agentId: true, durationSeconds: true },
    }),
    prisma.salesQuotation.findMany({
      where: { approvedAt: { gte: monthStart, lt: monthEnd }, supersededAt: null },
      select: { approvedAt: true, venueId: true, lead: { select: { assignedToId: true, deletedAt: true } } },
    }),
    prisma.lead.groupBy({
      by: ["assignedToId"],
      where: { ...notHidden, status: OPEN, assignedToId: { not: null }, followUpDate: { lt: now } },
      _count: { _all: true },
    }),
  ]);
  const quotes = quotesMonth.filter((q) => !q.lead?.deletedAt);
  const isToday = (d: Date | null) => !!d && d >= dayStart && d < dayEnd;

  // ---- Today, for everyone and per person -------------------------------
  const todayFor = (uid: string | null): ReportToday => {
    const mine = <T,>(rows: T[], owner: (r: T) => string | null | undefined) => (uid === null ? rows : rows.filter((r) => owner(r) === uid));
    const calls = mine(callsToday, (c) => c.agentId);
    const adv = mine(todayCloses, (a) => a.ownerId);
    return {
      newLeads: mine(leadsMonth.filter((l) => isToday(l.createdAt)), (l) => l.assignedToId).length,
      calls: calls.length,
      connected: calls.filter((c) => c.durationSeconds > 0).length,
      quotes: mine(quotes.filter((q) => isToday(q.approvedAt)), (q) => q.lead?.assignedToId).length,
      advances: adv.length,
      advanceValue: adv.reduce((n, a) => n + a.value, 0),
    };
  };

  // ---- The team's month and each person with a target -------------------
  const whole = targetPlan(sumMonth(months.values()), day, days);
  const withTarget = [...months].flatMap(([id, m]) => {
    if (id === NO_OWNER) return [];
    const p = targetPlan(m, day, days);
    return p ? [{ id, p }] : [];
  });
  const users = await prisma.user.findMany({ where: { id: { in: withTarget.map((r) => r.id) } }, select: { id: true, name: true, email: true } });
  const work = await workOf(withTarget.map((r) => r.id), monthStart, dayStart, now);
  const nameOf = new Map(users.map((u) => [u.id, u.name ?? u.email ?? "Unknown"]));
  const overdueOf = new Map(overdue.map((o) => [o.assignedToId, o._count._all]));
  const people: SalesMonthPerson[] = withTarget
    .map(({ id, p }) => ({
      id,
      name: nameOf.get(id) ?? "Unknown",
      unit: p.unit,
      target: p.target,
      achieved: p.achieved,
      pct: p.pct,
      toGo: p.toGo,
      overdue: overdueOf.get(id) ?? 0,
      ...todayFor(id),
      engagedToday: work.engagedToday.get(id) ?? 0,
      leadsMonth: leadsMonth.filter((l) => l.assignedToId === id).length,
      engagedMonth: work.engagedMonth.get(id) ?? 0,
      quotesMonth: quotes.filter((q) => q.lead?.assignedToId === id).length,
      bookedMonth: closes.filter((a) => a.ownerId === id).length,
      wonNoPay: wonNoPay.filter((l) => l.assignedToId === id).length,
      cold: work.cold.get(id) ?? 0,
    }))
    .sort((a, b) => b.pct - a.pct || b.achieved - a.achieved || b.bookedMonth - a.bookedMonth || a.name.localeCompare(b.name));

  return { dayStart, dayEnd, monthStart, monthEnd, day, days, head, monthAdvances, closes, todayCloses, leadsMonth, quotes, wonNoPay, whole, people, todayFor, isToday };
}

/** The rest of the report: teams, venues, collections, and the sections that may be missing. */
async function finishDailySalesReport(
  now: Date,
  { day, head, closes, leadsMonth, quotes, whole, people, todayFor, isToday, monthStart, monthEnd, dayStart }: Pick<
    SalesMonth,
    "day" | "head" | "closes" | "leadsMonth" | "quotes" | "whole" | "people" | "todayFor" | "isToday" | "monthStart" | "monthEnd" | "dayStart"
  >,
): Promise<DailySalesReport> {
  // ---- Each sales team ---------------------------------------------------
  const advLeadIds = [...new Set(closes.flatMap((a) => (a.leadId ? [a.leadId] : [])))];
  const advLeads = advLeadIds.length
    ? await prisma.lead.findMany({ where: { id: { in: advLeadIds } }, select: { id: true, salesTeam: true, preferredVenueId: true } })
    : [];
  const advLead = new Map(advLeads.map((l) => [l.id, l]));
  const teamKeys = [...SALES_TEAMS.map((t) => t.key as string), "UNSORTED"];
  const teamOf = (v: string | null | undefined) => (v && teamKeys.includes(v) ? v : "UNSORTED");
  const teams: ReportTeam[] = teamKeys
    .map((key) => {
      const adv = closes.filter((a) => teamOf(a.leadId ? advLead.get(a.leadId)?.salesTeam : null) === key);
      const leads = leadsMonth.filter((l) => teamOf(l.salesTeam) === key);
      return {
        label: key === "UNSORTED" ? "Unsorted" : salesTeamLabel(key),
        newLeadsToday: leads.filter((l) => isToday(l.createdAt)).length,
        leadsMonth: leads.length,
        advancesMonth: adv.length,
        valueMonth: adv.reduce((n, a) => n + a.value, 0),
      };
    })
    .filter((t) => t.leadsMonth + t.advancesMonth > 0);

  // ---- Each venue ---------------------------------------------------------
  const venues = await venueRows(leadsMonth, quotes, closes, advLead, isToday);

  // ---- Collections (company-wide). A failure here must not stop the report.
  const collections = await collectionsFor(now, monthStart, monthEnd, dayStart).catch((e) => {
    console.error("[DAILY_SALES_REPORT] collections could not be loaded; sending without them", e);
    return undefined;
  });

  // Fix-list items not fixed for a week (only while the fix list is on). A
  // failure here must not stop the report either: it goes without the section.
  const fixList = await fixListFor(now);
  const chats = await chatsForReport(now).catch((e) => {
    console.error("[DAILY_SALES_REPORT] WhatsApp chats could not be loaded; sending without them", e);
    return undefined;
  });

  // What waits for the Head of Sales (only while sales accountability is on).
  const accountability = await accountabilityForReport(now).catch((e) => {
    console.error("[DAILY_SALES_REPORT] sales accountability could not be loaded; sending without it", e);
    return undefined;
  });

  const fmtDay = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
  const fmtMonth = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", month: "long" });
  return {
    day: fmtDay.format(now).replace(",", ""),
    month: fmtMonth.format(now),
    head: head?.name ?? null,
    dayOfMonth: day,
    team: whole && {
      unit: whole.unit,
      target: whole.target,
      achieved: whole.achieved,
      pct: whole.pct,
      expectedPct: whole.expectedPct,
      toGo: whole.toGo,
      perDay: whole.perDay,
      daysLeft: whole.daysLeft,
    },
    today: todayFor(null),
    people,
    teams,
    venues,
    ...(collections ? { collections } : {}),
    ...(fixList ? { fixList } : {}),
    ...(chats ? { chats } : {}),
    ...(accountability ? { accountability } : {}),
  };
}

/** "Not fixed for a week": undefined while the fix list is not on, or when it could not be read. */
async function fixListFor(now: Date): Promise<ReportFixListPerson[] | undefined> {
  if (fixListMode() !== "on") return undefined;
  try {
    return (await fixListWeekOld(now)).map((p) => ({ name: p.name, count: p.count, oldestDays: p.oldestDays }));
  } catch (e) {
    console.error("[DAILY_SALES_REPORT] fix list could not be loaded; sending without it", e);
    return undefined;
  }
}

/**
 * Money in and money still owed, for the whole company: the same payment steps
 * as the Collections panel (collections.server.ts), with no scope. Only amounts,
 * counts and staff names leave this function; the steps' customer names do not.
 */
async function collectionsFor(now: Date, monthStart: Date, monthEnd: Date, dayStart: Date): Promise<ReportCollections> {
  const [{ steps, todayKey }, paid] = await Promise.all([
    loadPaymentSteps(now),
    // Cash recorded this India month, by the date paid (else when it was recorded).
    prisma.payment.findMany({
      where: {
        status: "COMPLETED",
        OR: [{ paidAt: { gte: monthStart, lt: monthEnd } }, { paidAt: null, createdAt: { gte: monthStart, lt: monthEnd } }],
      },
      select: { amount: true, paidAt: true, createdAt: true },
    }),
  ]);
  const summary = summarizeCollections(steps, todayKey);
  const rows = groupCollections(steps, todayKey, (s) => s.ownerId);
  const ownerIds = rows.flatMap((r) => (r.key ? [r.key] : []));
  const users = ownerIds.length
    ? await prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, email: true } })
    : [];
  const nameOf = new Map(users.map((u) => [u.id, u.name ?? u.email ?? "Unknown"]));
  return {
    collectedToday: Math.round(paid.filter((p) => (p.paidAt ?? p.createdAt) >= dayStart).reduce((n, p) => n + Number(p.amount), 0)),
    collectedMonth: Math.round(paid.reduce((n, p) => n + Number(p.amount), 0)),
    outstanding: summary.outstanding,
    overdue: summary.overdue,
    overdueSteps: summary.overdueSteps,
    overdueAfterEvent: summary.overdueAfterEvent,
    dueNext7: summary.dueNext7,
    onTime: { pct: summary.onTime.pct, onTime: summary.onTime.onTime, total: summary.onTime.total },
    ageing: summary.ageing.map((a) => ({ label: a.label, amount: a.amount, count: a.count })),
    people: rows.map((r) => ({
      userId: r.key ?? null,
      name: r.key ? (nameOf.get(r.key) ?? "Unknown") : null,
      outstanding: r.outstanding,
      overdue: r.overdue,
      overdueSteps: r.overdueSteps,
      dueNext30: r.dueNext30,
      onTimePct: r.onTime.pct,
    })),
  };
}

/**
 * Leads won this month (closing day, closed-day.ts) with no completed payment on any invoice raised
 * from their quotations. They are not closed; the report lists them so they get
 * a payment entered or their status corrected.
 */
export async function wonWithoutPayment(monthStart: Date, monthEnd: Date): Promise<{ id: string; assignedToId: string | null }[]> {
  const won = await prisma.lead.findMany({
    where: { deletedAt: null, ...(await wonInWhere({ gte: monthStart, lt: monthEnd })) },
    select: { id: true, assignedToId: true },
  });
  if (won.length === 0) return [];
  const quotes = await prisma.salesQuotation.findMany({
    where: { leadId: { in: won.map((l) => l.id) } },
    select: { id: true, leadId: true, invoiceId: true },
  });
  const paid = quotes.length
    ? await prisma.invoice.findMany({
        where: {
          OR: [{ id: { in: quotes.flatMap((q) => q.invoiceId ?? []) } }, { salesQuotationId: { in: quotes.map((q) => q.id) } }],
          payments: { some: { status: "COMPLETED", amount: { gt: 0 } } },
        },
        select: { id: true, salesQuotationId: true },
      })
    : [];
  const paidLeads = new Set(
    quotes.filter((q) => paid.some((i) => i.id === q.invoiceId || i.salesQuotationId === q.id)).map((q) => q.leadId),
  );
  return won.filter((l) => !paidLeads.has(l.id));
}

/**
 * Per person: different leads they worked (a call that counts as contact, or a
 * note) this month and today, and their open leads nobody has worked in 7 days.
 * Leads are counted by client (contact), so two calls to one client are one lead.
 */
async function workOf(ids: string[], monthStart: Date, dayStart: Date, now: Date) {
  const engagedMonth = new Map<string, number>();
  const engagedToday = new Map<string, number>();
  const cold = new Map<string, number>();
  if (ids.length === 0) return { engagedMonth, engagedToday, cold };
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const [calls, notes, open] = await Promise.all([
    prisma.callLog.findMany({
      where: { agentId: { in: ids }, createdAt: { gte: monthStart }, ...QUALIFYING_CALL },
      select: { agentId: true, contactId: true, createdAt: true },
    }),
    prisma.crmNote.findMany({
      where: { authorId: { in: ids }, createdAt: { gte: monthStart }, leadId: { not: null } },
      select: { authorId: true, leadId: true, createdAt: true },
    }),
    prisma.lead.findMany({
      where: { assignedToId: { in: ids }, deletedAt: null, status: OPEN },
      select: { id: true, contactId: true, assignedToId: true },
    }),
  ]);
  const noteLeads = await prisma.lead.findMany({
    where: { id: { in: [...new Set(notes.map((n) => n.leadId!))] } },
    select: { id: true, contactId: true },
  });
  const contactOf = new Map(noteLeads.map((l) => [l.id, l.contactId]));
  const touches = [
    ...calls.map((c) => ({ uid: c.agentId, contactId: c.contactId, at: c.createdAt })),
    ...notes.flatMap((n) => {
      const c = contactOf.get(n.leadId!);
      return c ? [{ uid: n.authorId, contactId: c, at: n.createdAt }] : [];
    }),
  ];
  for (const id of ids) {
    const mine = touches.filter((t) => t.uid === id);
    engagedMonth.set(id, new Set(mine.map((t) => t.contactId)).size);
    engagedToday.set(id, new Set(mine.filter((t) => t.at >= dayStart).map((t) => t.contactId)).size);
  }

  // Going cold: worked by nobody (any rep, call or note) in the last 7 days.
  const contacts = [...new Set(open.map((l) => l.contactId))];
  const [recentCalls, recentNotes] = await Promise.all([
    prisma.callLog.findMany({ where: { contactId: { in: contacts }, createdAt: { gte: weekAgo }, ...QUALIFYING_CALL }, select: { contactId: true }, distinct: ["contactId"] }),
    prisma.crmNote.findMany({ where: { leadId: { in: open.map((l) => l.id) }, createdAt: { gte: weekAgo } }, select: { leadId: true }, distinct: ["leadId"] }),
  ]);
  const warmContacts = new Set(recentCalls.map((c) => c.contactId));
  const warmLeads = new Set(recentNotes.map((n) => n.leadId));
  for (const l of open) {
    if (!l.assignedToId || warmContacts.has(l.contactId) || warmLeads.has(l.id)) continue;
    cold.set(l.assignedToId, (cold.get(l.assignedToId) ?? 0) + 1);
  }
  return { engagedMonth, engagedToday, cold };
}

async function venueRows(
  leadsMonth: { id: string; createdAt: Date; preferredVenueId: string | null }[],
  quotes: { approvedAt: Date | null; venueId: string | null }[],
  advances: Advance[],
  advLead: Map<string, { preferredVenueId: string | null }>,
  isToday: (d: Date | null) => boolean,
): Promise<ReportVenue[]> {
  const keys = await venueKeysForLeads(leadsMonth);
  // Where the advance's booking is: the booking's hall, else the quotation's, else the lead's.
  const invoices = advances.length
    ? await prisma.invoice.findMany({
        where: { id: { in: advances.map((a) => a.invoiceId) } },
        select: { id: true, salesQuotationId: true, booking: { select: { venueId: true } } },
      })
    : [];
  const quoteIds = invoices.flatMap((i) => (i.salesQuotationId ? [i.salesQuotationId] : []));
  const invQuotes = await prisma.salesQuotation.findMany({
    where: { OR: [{ invoiceId: { in: advances.map((a) => a.invoiceId) } }, ...(quoteIds.length ? [{ id: { in: quoteIds } }] : [])] },
    orderBy: { createdAt: "desc" },
    select: { id: true, invoiceId: true, venueId: true, customVenueName: true },
  });
  const advVenue = (a: Advance): string => {
    const inv = invoices.find((i) => i.id === a.invoiceId);
    if (inv?.booking?.venueId) return inv.booking.venueId;
    const q = invQuotes.find((x) => x.invoiceId === a.invoiceId || x.id === inv?.salesQuotationId);
    if (q?.venueId) return q.venueId;
    if (q?.customVenueName) return OUTSIDE_HALL;
    return (a.leadId && advLead.get(a.leadId)?.preferredVenueId) || NO_HALL;
  };

  const rows = new Map<string, ReportVenue>();
  const row = (key: string) => {
    let r = rows.get(key);
    if (!r) {
      r = { name: key, newLeadsToday: 0, leadsMonth: 0, quotesMonth: 0, advancesMonth: 0, valueMonth: 0 };
      rows.set(key, r);
    }
    return r;
  };
  for (const l of leadsMonth) {
    for (const k of keys.get(l.id) ?? [NO_HALL]) {
      const r = row(k);
      r.leadsMonth++;
      if (isToday(l.createdAt)) r.newLeadsToday++;
    }
  }
  for (const q of quotes) row(q.venueId ?? OUTSIDE_HALL).quotesMonth++;
  for (const a of advances) {
    const r = row(advVenue(a));
    r.advancesMonth++;
    r.valueMonth += a.value;
  }

  const ids = [...rows.keys()].filter((k) => k !== NO_HALL && k !== OUTSIDE_HALL);
  const named = new Map((await prisma.venue.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((v) => [v.id, v.name]));
  for (const [k, r] of rows) {
    r.name = k === NO_HALL ? "No hall yet" : k === OUTSIDE_HALL ? "Outside venue" : (named.get(k) ?? "Unknown venue");
  }
  // Busiest first; the two catch-all rows last.
  const last = (r: ReportVenue) => (r.name === "No hall yet" || r.name === "Outside venue" ? 1 : 0);
  return [...rows.values()].sort(
    (a, b) => last(a) - last(b) || b.valueMonth - a.valueMonth || b.leadsMonth - a.leadsMonth || a.name.localeCompare(b.name),
  );
}

export function reportRecipients(raw: string | undefined): string[] {
  return [
    ...new Set(
      (raw ?? "")
        .split(/[,;\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)),
    ),
  ];
}

function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://app.theveloriagrand.com";
}

/** Claim a send for today. False = already sent (or being sent) today. */
async function claim(lane: string, until: Date): Promise<boolean> {
  const { count } = await prisma.cronLaneLease.createMany({ data: [{ lane, leaseUntil: until }], skipDuplicates: true });
  return count === 1;
}

async function giveBack(lane: string): Promise<void> {
  await prisma.cronLaneLease.deleteMany({ where: { lane } }).catch(() => undefined);
}

/** Send today's report to everyone who has not had it yet. Idempotent per India day. */
export async function sendDailySalesReport(now: Date = new Date()): Promise<ReportRunResult> {
  const none = { emails: 0, whatsapps: 0, failed: 0 };
  const hour = istHour(now);
  if (hour < REPORT_HOUR_IST) return { skipped: `Waits until ${REPORT_HOUR_IST}:00 India time`, ...none };
  if (hour >= REPORT_LAST_HOUR_IST + 1) return { skipped: "Today's sending window is over", ...none };
  const to = reportRecipients(process.env.DAILY_SALES_REPORT_TO);
  if (to.length === 0) return { skipped: "No recipients set (DAILY_SALES_REPORT_TO)", ...none };

  const day = istDateKey(now);
  const { end } = istDayWindow(now);
  const until = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  const template = process.env.DAILY_SALES_REPORT_WHATSAPP_TEMPLATE?.trim() || null;
  const emailOn = isEmailConfigured();

  const users = await prisma.user.findMany({
    where: { isActive: true, email: { in: to, mode: "insensitive" } },
    select: { id: true, email: true, phone: true, role: true },
  });
  const phones = template
    ? [...new Set(users.flatMap((u) => (u.phone?.trim() ? [canonicalPhone(u.phone)] : [])).filter((p) => p.replace(/\D/g, "").length >= 10))]
    : [];

  const lane = (kind: string, who: string) => `daily-sales-report:${day}:${kind}:${who}`;
  // Who still needs it today? Nothing to build when everyone has it.
  const lanes = [...(emailOn ? to.map((e) => lane("email", e)) : []), ...phones.map((p) => lane("wa", p))];
  if (lanes.length === 0) return { day, skipped: "Neither email nor WhatsApp is set up", ...none };
  const done = new Set((await prisma.cronLaneLease.findMany({ where: { lane: { in: lanes } }, select: { lane: true } })).map((l) => l.lane));
  if (lanes.every((l) => done.has(l))) return { day, ...none };

  const [report, head] = await Promise.all([buildDailySalesReport(now), loadSalesHead()]);
  const subject = reportSubject(report);
  const params = reportWhatsAppParams(report);
  // Each reader's email: full, or trimmed to their own collections row.
  const userOf = new Map(users.flatMap((u) => (u.email ? [[u.email.toLowerCase(), u] as const] : [])));
  const htmlBy = new Map<string | null, string>();
  const htmlFor = (email: string) => {
    const own = collectionsViewer(userOf.get(email), head?.id ?? null);
    let html = htmlBy.get(own);
    if (html === undefined) {
      html = reportEmailHtml(reportForViewer(report, own), appUrl());
      htmlBy.set(own, html);
    }
    return html;
  };

  let emails = 0;
  let whatsapps = 0;
  const failures: string[] = [];

  if (emailOn) {
    for (const email of to) {
      const key = lane("email", email);
      if (done.has(key) || !(await claim(key, until))) continue;
      const res = await sendEmail({ to: email, subject, html: htmlFor(email) }).catch((e) => ({ success: false, error: e instanceof Error ? e.message : "unknown" }));
      if (res.success) emails++;
      else {
        await giveBack(key);
        failures.push(`email ${email}: ${"error" in res ? res.error : "failed"}`);
      }
    }
  }
  if (template) {
    for (const phone of phones) {
      const key = lane("wa", phone);
      if (done.has(key) || !(await claim(key, until))) continue;
      const res = await sendWhatsApp({
        to: phone,
        template,
        language: process.env.DAILY_SALES_REPORT_WHATSAPP_LANG?.trim() || "en",
        // Positional {{1}}..{{7}}; insertion order is the template's order.
        params,
      }).catch((e) => ({ success: false, error: e instanceof Error ? e.message : "unknown" }));
      if (res.success) whatsapps++;
      else {
        await giveBack(key);
        failures.push(`WhatsApp …${phone.slice(-4)}: ${"error" in res ? res.error : "failed"}`);
      }
    }
  }

  // Tell the admins once, at the last try of the evening, if anyone still missed it.
  if (failures.length > 0 && hour >= REPORT_LAST_HOUR_IST && (await claim(`daily-sales-report:${day}:alerted`, until))) {
    await reportSystemFailure({
      area: "Daily sales report",
      title: `The 7 PM sales report did not reach ${failures.length} recipient${failures.length === 1 ? "" : "s"}`,
      detail: failures.join("; ").slice(0, 900),
    });
  } else if (failures.length > 0) {
    console.error("[DAILY_SALES_REPORT] send failed, will retry", failures);
  }

  return { day, emails, whatsapps, failed: failures.length };
}

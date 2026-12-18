"use server";

// My Calendar: the rows that come from leads (follow-ups and won event days).
// Task rows still come from crm-task.actions; BD visits from acq-visit.actions.
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { leadScopeWhere, venueScopeFor } from "@/lib/crm-venue/scope";
import { istMonthWindow } from "@/lib/crm/ist-month";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import { shortHallName, type LeadHall } from "@/lib/crm/lead-hall";
import { eventItem, followUpItem, type MyCalendarItem, type MyCalendarView } from "@/lib/crm/my-calendar";

type Result<T> = { success: true; data: T } | { success: false; error: string };

const MAX_ROWS = 500;

/**
 * Lead follow-ups and won event days in India's month `month`/`year`.
 *
 * Who sees what is the Follow-ups page's rule (getSalesFollowupQueue): Admin,
 * Super Admin and Sales Head can see the whole team; a Customer Relationship
 * Manager sees the leads their role opens; everyone else sees leads assigned
 * to them. "mine" narrows any of them to their own leads.
 */
export async function getMyCalendarLeadItems(input: {
  month: number;
  year: number;
  view?: MyCalendarView;
}): Promise<
  Result<{
    items: MyCalendarItem[];
    view: MyCalendarView;
    canSeeTeam: boolean;
    /** Open follow-ups that fell due before this month and are still not done. */
    earlierOverdue: number;
    /** True when the month held more rows than the cap. */
    capped: boolean;
  }>
> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  const user = session.user;
  const empty = { items: [], view: "mine" as const, canSeeTeam: false, earlierOverdue: 0, capped: false };
  // No lead access: the calendar still shows the person's tasks.
  if (!hasPermission(user.role, "leads:read")) return { success: true, data: empty };
  if (!Number.isInteger(input.month) || input.month < 1 || input.month > 12 || !Number.isInteger(input.year)) {
    return { success: false, error: "Invalid month" };
  }

  const role = user.role;
  const isManager = role === "ADMIN" || role === "SUPER_ADMIN" || role === "SALES_HEAD";
  const scope = await venueScopeFor(user);
  const canSeeTeam = isManager || scope.scoped;
  const view: MyCalendarView = canSeeTeam && input.view !== "mine" ? "team" : "mine";
  const owner: Prisma.LeadWhereInput =
    view === "mine" ? { assignedToId: user.id } : scope.scoped ? leadScopeWhere(scope) : {};

  const { start, end } = istMonthWindow(input.year, input.month);
  const now = new Date();
  const who = {
    id: true,
    title: true,
    contact: { select: { firstName: true, lastName: true, company: true } },
    assignedTo: { select: { name: true } },
  } satisfies Prisma.LeadSelect;

  const openWithFollowUp: Prisma.LeadWhereInput = {
    AND: [owner, { deletedAt: null, status: { notIn: ["WON", "LOST"] } }],
  };
  const earlierCut = start.getTime() < now.getTime() ? start : now;

  const [followUps, events, earlierOverdue] = await Promise.all([
    prisma.lead.findMany({
      where: { AND: [openWithFollowUp, { followUpDate: { gte: start, lt: end } }] },
      select: { ...who, followUpDate: true, eventDate: true },
      orderBy: { followUpDate: "asc" },
      take: MAX_ROWS + 1,
    }),
    prisma.lead.findMany({
      where: { AND: [owner, { deletedAt: null, status: "WON", eventDate: { gte: start, lt: end } }] },
      select: { ...who, eventDate: true, eventType: true, guestCount: true },
      orderBy: { eventDate: "asc" },
      take: MAX_ROWS,
    }),
    prisma.lead.count({
      where: { AND: [openWithFollowUp, { followUpDate: { lt: earlierCut } }] },
    }),
  ]);

  const capped = followUps.length > MAX_ROWS;
  const shown = followUps.slice(0, MAX_ROWS);
  // Which hall each of these leads is about, so a row says where, not just who.
  const halls = await hallsForLeads([...shown, ...events].map((l) => l.id)).catch(() => new Map<string, LeadHall>());
  const hallName = (id: string) => {
    const h = halls.get(id);
    return h ? shortHallName(h.name) : null;
  };
  const items: MyCalendarItem[] = [
    ...shown.map((l) => ({ ...followUpItem({ ...l, followUpDate: l.followUpDate as Date }, now), hallName: hallName(l.id) })),
    ...events.map((l) => ({ ...eventItem({ ...l, eventDate: l.eventDate as Date }), hallName: hallName(l.id) })),
  ];
  return { success: true, data: { items, view, canSeeTeam, earlierOverdue, capped } };
}

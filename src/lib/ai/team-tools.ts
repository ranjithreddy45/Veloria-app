import type OpenAI from "openai";
import type { Prisma } from "@prisma/client";
import type { ToolContext } from "./crm-tools";
import { effectiveDue, formatFollowUp } from "@/lib/crm/follow-up-time";
import { guestLabel } from "@/lib/crm/guest-band";
import { istDayKey } from "@/lib/crm/ist-month";
import { buildLeadListWhere, canSeeAllLeads } from "@/lib/crm/lead-filters";
import { hallsForLeads } from "@/lib/crm/lead-hall.server";
import { maskPhoneName } from "@/lib/crm/lead-name-mask";
import { QUEUE_GROUP_LABEL, shortSpan, type QueueGroup } from "@/lib/crm/lead-queue";
import { loadLeadQueue } from "@/lib/crm/lead-queue.server";
import { parseLeadQueueParams } from "@/lib/crm/lead-queue-params";
import { leadStatusLabel } from "@/lib/crm/lead-status-label";
import { loadLeadTimeline } from "@/lib/crm/lead-timeline.server";
import { canViewLeadAsync, leadViewer } from "@/lib/crm/lead-viewer";
import { loadCloseToday, loadTeamClose } from "@/lib/crm/sales-game.server";
import { loadTargetBoard } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import { istTodayKey } from "@/lib/india-time";
import { loadBookingMenu } from "@/lib/ops/beo-content";
import { loadEventReadiness, upcomingWhere, type EventReadiness } from "@/lib/ops/event-readiness.server";
import { claimsAllow } from "@/lib/permission-claims";
import { routePermission, type Permission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { loadLeadJourney } from "@/lib/sales/lead-journey.server";

// ============================================================
// Veloria AI's lookups for the sales and operations teams. All of them only
// read, and each takes its figures from the same code as the page it speaks
// for, so the assistant and the page can never disagree.
// ============================================================

interface TeamTool {
  permission: Permission;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
  definition: OpenAI.Chat.Completions.ChatCompletionFunctionTool;
}

const may = (ctx: ToolContext, p: Permission) => claimsAllow(ctx.role, ctx.claims, p);

/** The address of a page, only for someone the app would let in. */
function pageFor(ctx: ToolContext, href: string): string | undefined {
  const needs = routePermission(href);
  return !needs || may(ctx, needs) ? href : undefined;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const clip = (s: string | null | undefined, most = 300): string | null => {
  const t = s?.replace(/\s+/g, " ").trim();
  return t ? (t.length > most ? `${t.slice(0, most)}…` : t) : null;
};
const person = (c: { firstName: string; lastName: string | null }) => `${c.firstName} ${c.lastName ?? ""}`.trim();

// ------------------------------------------------------------
// Sales
// ------------------------------------------------------------

const CALLS_LISTED = 10;
const TO_DO_NOW: readonly QueueGroup[] = ["NEW", "OVERDUE", "TODAY"];

/** The Leads page's list, in its order: who to call, and why. */
async function whoToCall(args: Record<string, unknown>, ctx: ToolContext) {
  const now = new Date();
  const viewer = await leadViewer({ id: ctx.userId, role: ctx.role });
  const scope = args.whose === "everyone" && canSeeAllLeads(viewer.role) ? "all" : "mine";
  const queue = await loadLeadQueue(viewer, parseLeadQueueParams({ scope }), now);
  const groups = Object.entries(queue.groupCounts).filter(([g]) => g !== "CLOSED");
  return {
    whose: scope === "all" ? "everyone" : "this user's own leads",
    toDoNow: TO_DO_NOW.reduce((n, g) => n + (queue.groupCounts[g] ?? 0), 0),
    openLeadsByGroup: Object.fromEntries(groups.map(([g, n]) => [QUEUE_GROUP_LABEL[g as QueueGroup], n])),
    callInThisOrder: queue.rows
      .filter((r) => r.group !== "CLOSED")
      .slice(0, CALLS_LISTED)
      .map((r) => ({
        leadId: r.id,
        name: maskPhoneName(person(r.contact) || r.title),
        why: QUEUE_GROUP_LABEL[r.group],
        doWhat:
          r.group === "NEW"
            ? `Call now, came in ${shortSpan(now.getTime() - new Date(r.createdAt).getTime())} ago`
            : r.action && [r.action.verb, r.action.when].filter(Boolean).join(": "),
        status: leadStatusLabel(r.status),
        event: r.eventType,
        eventDate: r.eventDate && istDayKey(r.eventDate),
        guests: guestLabel(r),
        hall: r.hall?.name ?? null,
        estimatedValue: r.estimatedValue === null ? null : Number(r.estimatedValue),
        ...(scope === "all" ? { heldBy: r.assignedTo?.name ?? "Nobody" } : {}),
        link: `/leads/${r.id}`,
      })),
    page: `/leads?scope=${scope}`,
  };
}

const planFigures = (p: TargetPlan) => ({
  target: p.target,
  achieved: p.achieved,
  toGo: p.toGo,
  percentDone: p.pct,
  behindAnEvenPaceBy: Math.round(p.behind),
  neededPerDay: Math.ceil(p.perDay),
});

/** The dashboard's target, and the leads nearest to closing. */
async function targetProgress(_args: Record<string, unknown>, ctx: ToolContext) {
  const now = new Date();
  const board = await loadTargetBoard({ id: ctx.userId, role: ctx.role }, now);
  const team = board?.team ?? false;
  const close = team ? await loadTeamClose(now, 5) : await loadCloseToday(ctx.userId, now);
  return {
    ...(board
      ? {
          month: board.month,
          whose: team ? "the whole sales team" : "this user",
          countedIn: board.plan.unit === "value" ? "rupees without GST, each booking in the month of its first payment" : "bookings",
          ...planFigures(board.plan),
          daysLeftWithToday: board.plan.daysLeft,
          bookingsThatWouldCloseIt: board.bookings && { count: board.bookings.count, atAnAverageOf: Math.round(board.bookings.each) },
          ...(team ? { eachPerson: board.people.map((p) => ({ name: p.name, ...planFigures(p.plan) })) } : {}),
        }
      : { noTarget: "No target is set for this user this month." }),
    nearestToClosing: {
      howMany: close?.waiting ?? 0,
      alreadyContactedToday: close?.done ?? 0,
      leads: (close?.items ?? []).map((i) => ({
        leadId: i.id,
        name: maskPhoneName(i.name),
        doWhat: i.step,
        why: i.reasons,
        quotationWithGst: i.quoteTotal,
        ...("ownerName" in i ? { heldBy: i.ownerName as string } : {}),
        link: `/leads/${i.id}`,
      })),
    },
  };
}

const LEAD = {
  id: true, title: true, status: true, source: true, description: true, createdAt: true, followUpDate: true, lostReason: true,
  eventType: true, eventDate: true, slot: true, guestCount: true, guestBand: true, vegNonVeg: true, perPlateBudget: true, estimatedValue: true,
  assignedToId: true, salesTeam: true, preferredVenueId: true, contactId: true,
  contact: { select: { firstName: true, lastName: true, phone: true, email: true } },
  assignedTo: { select: { name: true } },
  salesQuotations: {
    orderBy: { createdAt: "desc" },
    select: {
      id: true, quoteNumber: true, version: true, status: true, grandTotal: true, createdAt: true, supersededById: true, approvedAt: true, submittedAt: true,
      submittedById: true, rejectedReason: true, invoiceId: true, bookingId: true, slotBlockedAt: true, venueId: true, customVenueName: true, eventDate: true,
      timeSlot: true, quoteGroupId: true, tierLabel: true,
    },
  },
} satisfies Prisma.LeadSelect;

const MATCHES = 6;
const NO_ONE = { error: "No lead matches that. Ask for the customer's name or phone number as it is on the lead." };

/** What to know before calling one customer: the lead page in short. */
async function customerBrief(args: Record<string, unknown>, ctx: ToolContext) {
  const viewer = await leadViewer({ id: ctx.userId, role: ctx.role });
  const search = text(args.search);
  const onScreen = (type: string) => (!search && ctx.entityType === type ? ctx.entityId : undefined);
  const id = text(args.leadId) || onScreen("lead");
  const contactId = onScreen("contact");
  if (!id && !search && !contactId) return { error: "Ask which customer: a name or a phone number." };

  const seen = buildLeadListWhere({ scope: "all", search: id ? undefined : search || undefined }, viewer).where as Prisma.LeadWhereInput;
  const found = await prisma.lead.findMany({
    where: { AND: [seen, id ? { id } : contactId ? { contactId } : {}] },
    select: LEAD,
    orderBy: { createdAt: "desc" },
    take: MATCHES,
  });
  if (found.length === 0) return NO_ONE;
  // Several enquiries from one person: the newest open one. Several people: ask.
  if (new Set(found.map((l) => l.contactId)).size > 1) {
    return {
      severalMatch: found.map((l) => ({ leadId: l.id, name: maskPhoneName(person(l.contact)), event: l.eventType, eventDate: l.eventDate && istDayKey(l.eventDate), status: leadStatusLabel(l.status), heldBy: l.assignedTo?.name ?? "Nobody" })),
      next: "Ask the user which one, then call this again with its leadId.",
    };
  }
  const l = found.find((x) => x.status !== "WON" && x.status !== "LOST") ?? found[0];
  if (!(await canViewLeadAsync(viewer, l))) return NO_ONE;

  const quotesToo = may(ctx, "quotes:read");
  const [timeline, journey, halls] = await Promise.all([
    loadLeadTimeline(l.id, { quotes: quotesToo }),
    loadLeadJourney(l, { id: ctx.userId, role: ctx.role }).catch((e: unknown) => {
      console.error("[AI customer brief] journey", e);
      return null;
    }),
    hallsForLeads([l.id]),
  ]);
  const money = may(ctx, "invoices:read") ? journey?.invoiceSummary : null;
  const quote = quotesToo ? journey?.liveQuote : null;
  const closed = l.status === "WON" || l.status === "LOST";
  return {
    leadId: l.id,
    name: person(l.contact),
    phone: l.contact.phone,
    status: leadStatusLabel(l.status),
    lostBecause: l.lostReason,
    heldBy: l.assignedTo?.name ?? "Nobody",
    cameIn: istDayKey(l.createdAt),
    source: l.source,
    event: l.eventType,
    eventDate: l.eventDate && istDayKey(l.eventDate),
    slot: l.slot,
    guests: guestLabel(l),
    food: l.vegNonVeg,
    perPlateBudget: l.perPlateBudget && Number(l.perPlateBudget),
    hall: halls.get(l.id)?.name ?? null,
    enquiry: clip(l.description, 600),
    nextFollowUp: l.followUpDate && !closed ? { when: formatFollowUp(l.followUpDate), overdue: effectiveDue(l.followUpDate) < new Date() } : null,
    quotation: quote && { number: quote.quoteNumber, status: quote.status, totalWithGst: quote.grandTotal, made: istDayKey(quote.createdAt) },
    money: money && money.invoiceCount > 0 ? { billed: money.invoiced, paid: money.paid, stillToPay: money.balanceDue } : null,
    stillMissing: [!l.eventType && "occasion", !l.eventDate && "event date", !l.guestCount && "guest count", !l.slot && "time of day", !halls.get(l.id) && "hall"].filter(Boolean),
    whatHappened: (timeline ?? []).slice(0, 12).map((e) => ({ when: formatFollowUp(e.at), what: e.title, details: clip(e.detail), by: e.who })),
    otherEnquiries: found.filter((x) => x.id !== l.id).map((x) => ({ leadId: x.id, event: x.eventType, status: leadStatusLabel(x.status) })),
    link: `/leads/${l.id}`,
  };
}

// ------------------------------------------------------------
// Operations
// ------------------------------------------------------------

const EVENTS_LISTED = 20;

const withLink = (ctx: ToolContext, e: EventReadiness) => ({ ...e, link: pageFor(ctx, `/bookings/${e.id}/operations`) });

/** Upcoming events with handover status and everything not ready or not filled in. */
async function eventsReadiness(args: Record<string, unknown>, ctx: ToolContext) {
  const asked = Number(args.days);
  const days = Number.isFinite(asked) && asked >= 0 ? Math.min(Math.round(asked), 365) : 7;
  const where = upcomingWhere(days);
  const [total, events] = await Promise.all([prisma.booking.count({ where }), loadEventReadiness(where, EVENTS_LISTED)]);
  return {
    from: istTodayKey(),
    days,
    howManyEvents: total,
    ...(total > events.length ? { onlyTheFirstAreListed: events.length } : {}),
    confirmedEventsNotReady: events.filter((e) => e.notReady.length > 0).length,
    confirmedEventsWithNoStaff: events.filter((e) => e.noStaff).length,
    confirmedEventsWithNoVendors: events.filter((e) => e.noVendors).length,
    events: events.map((e) => withLink(ctx, e)),
  };
}

/** Steps saved as JSON: only what is readable, and only its words. */
function steps(raw: unknown): { time: string; activity: string; owner: string }[] {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return (Array.isArray(raw) ? raw : [])
    .map((r: Record<string, unknown>) => ({ time: str(r?.time), activity: str(r?.activity), owner: str(r?.owner) }))
    .filter((r) => r.activity);
}

/** One event in full, for a brief the team can share. */
async function eventBrief(args: Record<string, unknown>, ctx: ToolContext) {
  const search = text(args.search);
  const id = text(args.bookingId) || (!search && ctx.entityType === "booking" ? ctx.entityId : undefined);
  const words = search.split(/\s+/).filter(Boolean).slice(0, 6);
  const where: Prisma.BookingWhereInput = id
    ? { id }
    : {
        AND: [
          upcomingWhere(null),
          ...words.map((w): Prisma.BookingWhereInput => {
            const like = { contains: w, mode: "insensitive" as const };
            return { OR: [{ eventName: like }, { eventType: like }, { bookingNumber: like }, { venue: { name: like } }] };
          }),
        ],
      };
  const found = await loadEventReadiness(where, id || !search ? 1 : 5);
  if (found.length === 0) return { error: "No upcoming event matches that. Ask for its name, hall or booking number." };
  if (found.length > 1) {
    return {
      severalMatch: found.map((e) => ({ bookingId: e.id, event: e.event, date: e.date, hall: e.hall })),
      next: "Ask the user which one, then call this again with its bookingId.",
    };
  }
  const event = found[0];
  const sheetToo = may(ctx, "beo:read");
  const bookingToo = may(ctx, "bookings:read");
  const [b, beo, menu, tasks] = await Promise.all([
    prisma.booking.findUniqueOrThrow({
      where: { id: event.id },
      select: {
        specialRequests: true,
        contact: { select: { firstName: true, lastName: true, phone: true } },
        bookingVendors: { select: { role: true, status: true, vendor: { select: { name: true, category: true } } } },
        handoverMeeting: { select: { location: true, agenda: true } },
        operation: {
          select: {
            runOfShow: true,
            staffAssignments: { orderBy: { shiftStart: "asc" }, select: { role: true, status: true, shiftStart: true, user: { select: { name: true } } } },
            vendorAssignments: { select: { status: true, arrivalTime: true, bookingVendor: { select: { vendor: { select: { name: true, category: true } } } } } },
          },
        },
      },
    }),
    sheetToo
      ? prisma.beo.findFirst({
          where: { bookingId: event.id },
          orderBy: { createdAt: "asc" },
          select: { runOfShow: true, floorPlanNotes: true, avNotes: true, decorNotes: true, staffingNotes: true, specialInstructions: true },
        })
      : null,
    loadBookingMenu(event.id, event.guests),
    prisma.executionTask.findMany({
      where: { isMandatory: true, status: { not: "COMPLETED" }, phase: { plan: { bookingId: event.id } } },
      orderBy: [{ slaFinishBy: "asc" }, { order: "asc" }],
      take: 20,
      select: { title: true, slaFinishBy: true, assignee: { select: { name: true } } },
    }),
  ]);
  const op = b.operation;
  const own = steps(op?.runOfShow);
  return {
    ...withLink(ctx, event),
    ...(bookingToo ? { customer: person(b.contact), customerPhone: b.contact.phone } : {}),
    specialRequests: clip(b.specialRequests, 600),
    handoverPlace: b.handoverMeeting?.location ?? null,
    handoverAgenda: clip(b.handoverMeeting?.agenda),
    menu: menu && menu.items.map((i) => `${i.category}: ${i.name}, ${i.quantity} ${i.unit}`).slice(0, 40),
    runOfShow: own.length ? own : steps(beo?.runOfShow),
    notes: beo && {
      floorPlan: clip(beo.floorPlanNotes),
      soundAndLight: clip(beo.avNotes),
      decor: clip(beo.decorNotes),
      staffing: clip(beo.staffingNotes),
      instructions: clip(beo.specialInstructions),
    },
    staff: (op?.staffAssignments ?? []).map((s) => ({ name: s.user.name, role: s.role, from: formatFollowUp(s.shiftStart), status: s.status })),
    vendors: op?.vendorAssignments.length
      ? op.vendorAssignments.map((v) => ({ name: v.bookingVendor.vendor.name, does: v.bookingVendor.vendor.category, arrives: v.arrivalTime, status: v.status }))
      : b.bookingVendors.map((v) => ({ name: v.vendor.name, does: v.role ?? v.vendor.category, arrives: null, status: v.status })),
    mustDoTasksOpen: tasks.map((t) => ({ task: t.title, by: t.slaFinishBy && formatFollowUp(t.slaFinishBy), assignedTo: t.assignee?.name ?? "Nobody" })),
  };
}

// ------------------------------------------------------------
// What the model is offered
// ------------------------------------------------------------

const describe = (name: string, description: string, properties: Record<string, unknown> = {}): TeamTool["definition"] => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties } },
});

export const TEAM_TOOLS: Record<string, TeamTool> = {
  getWhoToCall: {
    permission: "leads:read",
    run: whoToCall,
    definition: describe(
      "getWhoToCall",
      "Who to call or follow up with now, in the Leads page's own order, each with the reason. Use for 'who should I call', 'what should I do today', overdue or due-today follow-ups. 'toDoNow' and 'openLeadsByGroup' cover every lead; the list shows the first 10. Keep the order given.",
      { whose: { type: "string", enum: ["mine", "everyone"], description: "mine (default) = leads this user holds. everyone = the whole company's, when they ask about the team." } },
    ),
  },
  getTargetProgress: {
    permission: "leads:read",
    run: targetProgress,
    definition: describe(
      "getTargetProgress",
      "How far this user (or, for a manager, the sales team and each person) is from this month's sales target, what is needed each day, and the leads nearest to closing that would reduce the gap. Use for 'how am I doing', targets, and what to close.",
    ),
  },
  getCustomerBrief: {
    permission: "leads:read",
    run: customerBrief,
    definition: describe(
      "getCustomerBrief",
      "Everything worth knowing about one customer before a call: event, hall, guests, quotation, payments, next follow-up, what is still missing, and what happened lately (calls, notes, messages). Also call this first when asked to write a WhatsApp message to a customer. Give leadId, or search by name or phone. With neither, it uses the lead or contact open on screen.",
      {
        leadId: { type: "string", description: "The lead id, when another lookup gave it." },
        search: { type: "string", description: "Customer name or phone number." },
      },
    ),
  },
  getEventsReadiness: {
    permission: "operations:read",
    run: eventsReadiness,
    definition: describe(
      "getEventsReadiness",
      "Upcoming events from today, each with hall, time, guests, handover status and 'notReady': everything unfinished or never filled in (staff, vendors, menu, function sheet, kitchen plan, must-do tasks, sign-off). Use for what is coming up, what is not ready, handovers, and events with no staff or vendors. Events that are only on hold are not checked yet.",
      { days: { type: "number", description: "How many days ahead to look. Default 7." } },
    ),
  },
  getEventBrief: {
    permission: "operations:read",
    run: eventBrief,
    definition: describe(
      "getEventBrief",
      "One event in full for the operations team: hall, time, guests, menu, run of show, staff, vendors, open tasks and what is not ready. Use when asked about one event or for a brief to share. Give bookingId, or search by event name, hall or booking number. With neither, it uses the booking open on screen, else the next event.",
      {
        bookingId: { type: "string", description: "The booking id, when another lookup gave it." },
        search: { type: "string", description: "Event name, hall or booking number." },
      },
    ),
  },
};

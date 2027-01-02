import type OpenAI from "openai";
import { prisma } from "@/lib/prisma";
import { istDateKey } from "@/lib/india-time";
import { chatCompletionWithSystem } from "./openai-client";
import { buildEmailSystemPrompt } from "./system-prompt";
import { hasPermission, type Permission } from "@/lib/permissions";
import { isVenueScopedRole } from "@/lib/roles";
import { logActivity } from "@/lib/activity-logger";
import { utcDayRange } from "@/lib/sales/slot-util";
import { findLapsedHoldIds } from "@/lib/holds/release-lapsed-holds";
import { withoutLapsedHolds } from "@/lib/holds/slot-occupancy";
import { scheduleAutoPushToCallVibe } from "@/lib/integrations/callvibe/push";
import { enqueueNewLeadAlert } from "@/lib/crm/new-lead-alert";
import { teamForEventType } from "@/lib/crm/sales-team";
import { tryRecordLeadChange } from "@/lib/crm/lead-history";
import { closedDays, wonInWhere } from "@/lib/crm/closed-days.server";
import type { ClosedDay } from "@/lib/crm/closed-day";
import { istDayKey, istMonthOf, istMonthWindow, shiftDayKey } from "@/lib/crm/ist-month";
import { istDayWindow } from "@/lib/crm/lead-filters";
import { loadCollections } from "@/lib/finance/collections.server";
import { upcomingWhere } from "@/lib/ops/event-readiness.server";
import { claimsAllow, type PermissionClaims } from "@/lib/permission-claims";
import { TEAM_TOOLS } from "./team-tools";

// ============================================================
// Tool execution context — who is asking, and from where
// ============================================================
// Threaded into every tool so write tools act AS the user (createdById),
// enforce the same RBAC as the rest of the app, and so the assistant can
// reason about the page/entity the user is currently looking at.

export interface ToolContext {
  userId: string;
  userName: string;
  role: string;
  /** The session's own permission changes, for tools that decide what this person may see. */
  claims?: PermissionClaims;
  path?: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
}

// ============================================================
// Date range helper
// ============================================================

/** The first and last India day of a named period, or undefined for no period. */
function getDayRange(range?: string): { from: string; to: string } | undefined {
  const today = istDayKey(new Date());
  const { month, year } = istMonthOf();
  const months = (first: number, count: number) => ({
    from: istDayKey(istMonthWindow(year, first).start),
    to: shiftDayKey(istDayKey(istMonthWindow(year, first + count - 1).end), -1),
  });
  switch (range) {
    case "today":
      return { from: today, to: today };
    case "this_week": {
      const monday = shiftDayKey(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
      return { from: monday, to: shiftDayKey(monday, 6) };
    }
    case "this_month":
      return months(month, 1);
    case "last_month":
      return months(month - 1, 1);
    case "this_quarter":
      return months(Math.floor((month - 1) / 3) * 3 + 1, 3);
    default:
      return undefined;
  }
}

/** The period from its first India midnight to the end of its last India day. */
function getDateRange(range?: string): { gte: Date; lte: Date } | undefined {
  const days = getDayRange(range);
  return days && { gte: istDayWindow(days.from)!.start, lte: istDayWindow(days.to)!.end };
}

/** The closing day to show for a won lead, or null. */
function closedOnKey(days: ReadonlyMap<string, ClosedDay>, leadId: string): string | null {
  const day = days.get(leadId);
  return day ? istDayKey(day.at) : null;
}

// ============================================================
// CRM Tool Definitions (OpenAI function-calling format)
// ============================================================

/** Tools that create or change records. */
export const WRITE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "createTask",
  "logCommunication",
  "createLeadEnquiry",
  "moveDealStage",
]);

/** Whether the assistant may create or change records. It starts read-only:
 * this is off unless VELORIA_AI_ACTIONS is set to "on". */
export function assistantActionsOn(): boolean {
  return process.env.VELORIA_AI_ACTIONS?.trim().toLowerCase() === "on";
}

/** What a person must hold for each lookup: the permission of the page that
 * shows the same thing. getEntityDetail is missing on purpose: it depends on
 * the kind of record (ENTITY_PERMISSION). A tool in neither is refused. */
const TOOL_PERMISSION: Record<string, Permission | Permission[]> = {
  getLeadsData: "leads:read",
  getDealsData: "pipeline:read",
  getPipelineSummary: "pipeline:read",
  getBookingsData: "bookings:read",
  getUpcomingEvents: "bookings:read",
  getVenues: "bookings:read",
  checkVenueAvailability: "bookings:read",
  // One customer's messages: needs the customer too.
  getContactCommunications: ["contacts:read", "communications:read"],
  searchContacts: "contacts:read",
  draftEmail: "contacts:read",
  getRevenueStats: "payments:read",
  getCollectionsSummary: "invoices:read",
  getOverdueTasks: "tasks:read",
  createTask: "tasks:create",
  logCommunication: "contacts:update",
  createLeadEnquiry: "leads:create",
  moveDealStage: "pipeline:manage",
  ...Object.fromEntries(Object.entries(TEAM_TOOLS).map(([name, t]) => [name, t.permission])),
};

const ENTITY_PERMISSION: Record<string, Permission> = {
  lead: "leads:read",
  contact: "contacts:read",
  deal: "pipeline:read",
  booking: "bookings:read",
};

type Asker = Pick<ToolContext, "role" | "claims">;

const allows = (who: Asker, permission: Permission) => claimsAllow(who.role, who.claims, permission);

/** May this person use this tool? Includes the changes an admin made to their role. */
function mayUseTool(who: Asker, name: string): boolean {
  if (name === "getEntityDetail") return Object.values(ENTITY_PERMISSION).some((p) => allows(who, p));
  const needs = [TOOL_PERMISSION[name] ?? []].flat();
  return needs.length > 0 && needs.every((p) => allows(who, p));
}

const NO_ACCESS = JSON.stringify({
  error: "This user does not have access to this in Veloria. Say so in one short sentence and suggest they ask their admin if they need it.",
});

const toolName = (t: OpenAI.Chat.Completions.ChatCompletionTool) => (t.type === "function" ? t.function.name : "");

/** The tools offered to the model: what this person may see, and only the
 * ones that read unless changes are switched on. */
export function assistantTools(who: Asker): OpenAI.Chat.Completions.ChatCompletionTool[] {
  const actions = assistantActionsOn();
  return CRM_TOOLS.filter((t) => mayUseTool(who, toolName(t)) && (actions || !WRITE_TOOL_NAMES.has(toolName(t))));
}

/** The same, by name. */
export function assistantToolNames(who: Asker): ReadonlySet<string> {
  return new Set(assistantTools(who).map(toolName));
}

export const CRM_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  ...Object.values(TEAM_TOOLS).map((t) => t.definition),
  {
    type: "function",
    function: {
      name: "getLeadsData",
      description: "Get leads from the CRM with optional filters. Use this with status WON for 'how many did we win / close / book'. 'count' and 'byStatus' cover every matching lead; 'leads' lists only the newest 25. Each lead has the day it came in (createdAt) and, when won, the day it closed (closedOn). Without status WON, byStatus says where the leads that came in during the dates stand now: its WON number is not the wins of that period.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON", "LOST"],
            description: "Filter by where the lead stands now. 'New leads' in a period means every lead that came in then: leave status out for that. NEW is only for leads nobody has contacted yet.",
          },
          dateRange: {
            type: "string",
            enum: ["today", "this_week", "this_month", "last_month", "this_quarter"],
            description: "With status WON: the day the lead closed, whenever it came in. Otherwise: the day the lead came in. India time.",
          },
          source: {
            type: "string",
            enum: ["WEBSITE", "REFERRAL", "SOCIAL_MEDIA", "WALK_IN", "PHONE_INQUIRY", "EMAIL", "EVENT", "PARTNER", "ADVERTISEMENT", "OTHER"],
            description: "Filter by lead source",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getDealsData",
      description: "Get deals from the sales pipeline with optional filters. 'count' and 'pipelineTotal' cover every matching deal; 'deals' lists only the newest 25, with title, value, probability, stage, contact, assigned user and, when won, the day it closed (closedOn). Use the won stage for the value of deals won. For how many were won, use getLeadsData with status WON, because a won lead may have no deal here.",
      parameters: {
        type: "object",
        properties: {
          stage: {
            type: "string",
            description: "Filter by pipeline stage name",
          },
          dateRange: {
            type: "string",
            enum: ["today", "this_week", "this_month", "last_month", "this_quarter"],
            description: "With a won stage: the day the deal closed, whenever the lead came in. Otherwise: the day the deal was opened. India time.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getBookingsData",
      description: "Get event bookings with optional filters. Returns booking summaries including event date, status, venue, total amount, and guest count.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["HOLD", "TENTATIVE", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"],
            description: "Filter by booking status",
          },
          dateRange: {
            type: "string",
            enum: ["today", "this_week", "this_month", "last_month", "this_quarter"],
            description: "Filter by event date range",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getContactCommunications",
      description: "Get recent communications for a specific contact. Returns the last 10 messages including type, subject, content snippet, direction, and date.",
      parameters: {
        type: "object",
        properties: {
          contactId: {
            type: "string",
            description: "The contact ID to get communications for",
          },
        },
        required: ["contactId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getRevenueStats",
      description: "Get revenue statistics from completed payments. Returns this month, last month, this quarter, and all-time totals.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getCollectionsSummary",
      description: "Get money still to be collected from customers (pending collections, outstanding or overdue payments, who owes), plus what was collected today and this month. The same figures as the Collections page, limited to what this user may see: scope 'own' means only their own bookings. Use this, not getRevenueStats, for anything pending, outstanding, due or overdue.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getPipelineSummary",
      description: "Get the sales pipeline: totals (all deals, open, won, lost) and the deal count, value and average probability of each stage. The same figures as the Pipeline page for all teams. 'total' includes won and lost deals; use 'open' for what is still in play.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getUpcomingEvents",
      description: "Get upcoming bookings/events from today, soonest first: event date, status, venue, total amount and guest count. 'count' covers every one that matches; the list may be shorter.",
      parameters: {
        type: "object",
        properties: {
          days: {
            type: "number",
            description: "How many days ahead to look, e.g. 7 for the next 7 days. Leave out for everything upcoming.",
          },
          limit: {
            type: "number",
            description: "How many events to list (default 10)",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getOverdueTasks",
      description: "Get tasks past their due time and not done. 'count' covers every one that matches, 'assignedToThisUser' and 'byPerson' say whose they are; the list shows the 20 that have waited longest.",
      parameters: {
        type: "object",
        properties: {
          whose: { type: "string", enum: ["mine", "everyone"], description: "everyone (default), or mine = only tasks assigned to this user." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "searchContacts",
      description: "Search for contacts by name, email, or phone number. Returns matching contacts with their details and lead count.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search term to match against name, email, or phone",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "draftEmail",
      description: "Draft an email for a contact. Provide the contact ID, desired tone, and optional context. Returns a subject line and HTML body.",
      parameters: {
        type: "object",
        properties: {
          contactId: {
            type: "string",
            description: "Contact ID to draft the email for",
          },
          tone: {
            type: "string",
            enum: ["professional", "friendly", "urgent", "follow_up"],
            description: "Tone of the email",
          },
          context: {
            type: "string",
            description: "Additional context for the email (e.g., purpose, specific details to mention)",
          },
        },
        required: ["contactId", "tone"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getVenues",
      description: "List the company's venues with their id, name, and capacity. Use this to resolve a venue name to an id before checking availability.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "checkVenueAvailability",
      description: "Check whether a venue is available on a given date and time slot before promising a date to a client. Provide either venueId or venueName.",
      parameters: {
        type: "object",
        properties: {
          venueId: { type: "string", description: "The venue id (preferred)." },
          venueName: { type: "string", description: "The venue name, if id is unknown — it will be matched." },
          date: { type: "string", description: "Event date in YYYY-MM-DD format." },
          timeSlot: {
            type: "string",
            enum: ["MORNING", "AFTERNOON", "EVENING", "FULL_DAY"],
            description: "The time slot to check.",
          },
        },
        required: ["date", "timeSlot"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getEntityDetail",
      description: "Get a full detail summary of a single lead, contact, deal, or booking — including related context. If the user says 'this lead/contact/booking' and no id is given, omit the arguments to use the record currently open on their screen.",
      parameters: {
        type: "object",
        properties: {
          entityType: { type: "string", enum: ["lead", "contact", "deal", "booking"] },
          entityId: { type: "string", description: "The record id. Omit to use the currently-viewed record." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "createTask",
      description: "Create a follow-up task / reminder for the team. Use when the user asks to remember, follow up, or schedule an internal to-do. The task is created as the current user.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short task title." },
          description: { type: "string", description: "Optional details." },
          dueDate: { type: "string", description: "Optional due date YYYY-MM-DD." },
          priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] },
        },
        required: ["title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "logCommunication",
      description: "Log a communication (call, note, meeting, etc.) against a contact — e.g. after the user describes a phone call. Records it on the contact's timeline.",
      parameters: {
        type: "object",
        properties: {
          contactId: { type: "string", description: "Contact id to log against." },
          type: { type: "string", enum: ["NOTE", "CALL", "EMAIL", "SMS", "MEETING", "WHATSAPP"] },
          content: { type: "string", description: "What happened / the note body." },
          subject: { type: "string", description: "Optional short subject." },
          direction: { type: "string", enum: ["INBOUND", "OUTBOUND"] },
        },
        required: ["contactId", "type", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "createLeadEnquiry",
      description: "Capture a new enquiry. Finds an existing contact by phone/email or creates one, then creates a Lead attached to it. Ideal for logging a fresh phone/walk-in enquiry in one step.",
      parameters: {
        type: "object",
        properties: {
          contactFirstName: { type: "string" },
          contactLastName: { type: "string" },
          phone: { type: "string" },
          email: { type: "string" },
          leadTitle: { type: "string", description: "Short description, e.g. 'Dec wedding, 300 pax'." },
          eventType: { type: "string", description: "e.g. Wedding, Sangeet, Reception." },
          eventDate: { type: "string", description: "YYYY-MM-DD if known." },
          guestCount: { type: "number" },
          estimatedValue: { type: "number", description: "Estimated value in INR." },
          source: {
            type: "string",
            enum: ["WEBSITE", "REFERRAL", "SOCIAL_MEDIA", "WALK_IN", "PHONE_INQUIRY", "EMAIL", "EVENT", "PARTNER", "ADVERTISEMENT", "WHATSAPP", "INSTAGRAM", "OTHER"],
          },
        },
        required: ["contactFirstName", "leadTitle"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "moveDealStage",
      description: "Move a deal to a different pipeline stage. Provide the deal id and the target stage name (matched case-insensitively).",
      parameters: {
        type: "object",
        properties: {
          dealId: { type: "string" },
          stageName: { type: "string", description: "Target stage, e.g. 'Quote Sent', 'Token Paid'." },
        },
        required: ["dealId", "stageName"],
      },
    },
  },
];

// ============================================================
// Tool Executor
// ============================================================

export async function executeCRMTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext | undefined
): Promise<string> {
  // CRM venue scope: none of these tools filters by venue, so a venue-scoped
  // CRM gets nothing from them (the chat route refuses it before this too).
  if (isVenueScopedRole(ctx?.role)) {
    return JSON.stringify({ error: "The assistant is not available for your role." });
  }
  // Read-only until switched on. The model is not offered these tools then, so
  // this only matters if it asks for one anyway.
  if (WRITE_TOOL_NAMES.has(name) && !assistantActionsOn()) {
    return JSON.stringify({
      error: "The assistant cannot create or change records yet. Tell the user to do this on the page itself.",
    });
  }
  // The model is only offered what this person may see. Checked again here, in
  // case it asks for something else. Nobody known = nothing shown.
  if (!ctx || !mayUseTool(ctx, name)) return NO_ACCESS;
  try {
    const teamTool = TEAM_TOOLS[name];
    if (teamTool) return JSON.stringify(await teamTool.run(args, ctx));
    switch (name) {
      case "getLeadsData":
        return await getLeadsData(args);
      case "getDealsData":
        return await getDealsData(args);
      case "getBookingsData":
        return await getBookingsData(args);
      case "getContactCommunications":
        return await getContactCommunications(args);
      case "getRevenueStats":
        return await getRevenueStats();
      case "getPipelineSummary":
        return await getPipelineSummary();
      case "getCollectionsSummary":
        return await getCollectionsSummary(ctx);
      case "getUpcomingEvents":
        return await getUpcomingEvents(args);
      case "getOverdueTasks":
        return await getOverdueTasks(args, ctx);
      case "searchContacts":
        return await searchContacts(args);
      case "draftEmail":
        return await draftEmail(args);
      case "getVenues":
        return await getVenues();
      case "checkVenueAvailability":
        return await checkVenueAvailabilityTool(args);
      case "getEntityDetail":
        return await getEntityDetail(args, ctx);
      // ---- write tools (permission-checked, act as the current user) ----
      case "createTask":
        return await createTaskTool(args, ctx);
      case "logCommunication":
        return await logCommunicationTool(args, ctx);
      case "createLeadEnquiry":
        return await createLeadEnquiryTool(args, ctx);
      case "moveDealStage":
        return await moveDealStageTool(args, ctx);
      default:
        return JSON.stringify({ error: `Unknown tool: ${name}` });
    }
  } catch (error) {
    console.error(`[CRM Tool Error] ${name}:`, error);
    return JSON.stringify({ error: `Failed to execute ${name}: ${error instanceof Error ? error.message : "Unknown error"}` });
  }
}

// Guard used by write tools — returns an error JSON string if the actor
// lacks the permission, otherwise null.
function requirePermission(ctx: ToolContext | undefined, perm: Permission): string | null {
  if (!ctx?.userId) {
    return JSON.stringify({ error: "No user context — cannot perform this action." });
  }
  if (!hasPermission(ctx.role, perm)) {
    return JSON.stringify({ error: `You don't have permission to do this (${perm}).` });
  }
  return null;
}

// ============================================================
// Tool Implementations
// ============================================================

async function getLeadsData(args: Record<string, unknown>): Promise<string> {
  const dateRange = getDateRange(args.dateRange as string | undefined);

  const where: Record<string, unknown> = { deletedAt: null };
  if (args.source) where.source = args.source;
  if (args.status === "WON") {
    // A win belongs to the day it closed, not the day the lead came in.
    Object.assign(where, await wonInWhere(dateRange));
  } else {
    if (args.status) where.status = args.status;
    if (dateRange) where.createdAt = dateRange;
  }

  const [leads, groups] = await Promise.all([
    prisma.lead.findMany({
      where,
      include: {
        contact: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    prisma.lead.groupBy({ by: ["status"], where, _count: { _all: true } }),
  ]);
  const byStatus = Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
  const count = groups.reduce((sum, g) => sum + g._count._all, 0);
  const closed = await closedDays(leads.filter((l) => l.status === "WON").map((l) => l.id));

  const summary = leads.map((l) => ({
    id: l.id,
    title: l.title,
    status: l.status,
    source: l.source,
    contactName: `${l.contact.firstName} ${l.contact.lastName}`,
    estimatedValue: l.estimatedValue ? Number(l.estimatedValue) : null,
    bookingValue: l.bookingValue ? Number(l.bookingValue) : null,
    score: l.score,
    createdAt: istDayKey(l.createdAt),
    closedOn: closedOnKey(closed, l.id),
  }));

  return JSON.stringify({ count, byStatus, leads: summary });
}

async function getDealsData(args: Record<string, unknown>): Promise<string> {
  const dateRange = getDateRange(args.dateRange as string | undefined);

  const where: Record<string, unknown> = { lead: { deletedAt: null } };
  let wonStage = false;
  if (args.stage) {
    const stages = await prisma.pipelineStage.findMany({
      where: { name: { contains: args.stage as string, mode: "insensitive" } },
      select: { id: true, isWonStage: true },
    });
    where.stageId = { in: stages.map((s) => s.id) };
    wonStage = stages.length > 0 && stages.every((s) => s.isWonStage);
  }
  if (wonStage) {
    // Won deals go by the day the lead closed, not the day the deal was opened.
    where.lead = { deletedAt: null, ...(await wonInWhere(dateRange)) };
  } else if (dateRange) {
    where.createdAt = dateRange;
  }

  const [deals, totals] = await Promise.all([
    prisma.deal.findMany({
      where,
      include: {
        stage: { select: { name: true } },
        lead: {
          include: {
            contact: { select: { firstName: true, lastName: true } },
          },
        },
        assignedTo: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    prisma.deal.aggregate({ where, _count: { _all: true }, _sum: { value: true } }),
  ]);
  const closed = await closedDays(deals.filter((d) => d.lead.status === "WON").map((d) => d.leadId));

  const summary = deals.map((d) => ({
    id: d.id,
    title: d.title,
    value: Number(d.value),
    probability: d.probability,
    stage: d.stage.name,
    contactName: `${d.lead.contact.firstName} ${d.lead.contact.lastName}`,
    assignedTo: d.assignedTo?.name ?? "Unassigned",
    closedOn: closedOnKey(closed, d.leadId),
  }));

  return JSON.stringify({ count: totals._count._all, pipelineTotal: Number(totals._sum.value ?? 0), deals: summary });
}

async function getBookingsData(args: Record<string, unknown>): Promise<string> {
  const days = getDayRange(args.dateRange as string | undefined);

  const where: Record<string, unknown> = {};
  if (args.status) where.status = args.status;
  // Booking.date is a plain day (@db.Date), so it is compared as UTC midnights.
  if (days) where.date = { gte: new Date(`${days.from}T00:00:00Z`), lte: new Date(`${days.to}T00:00:00Z`) };

  const bookings = await prisma.booking.findMany({
    where,
    include: {
      venue: { select: { name: true } },
    },
    orderBy: { date: "desc" },
    take: 25,
  });

  const summary = bookings.map((b) => ({
    id: b.id,
    eventName: b.eventName,
    eventDate: istDateKey(b.date),
    status: b.status,
    venueName: b.venue.name,
    totalAmount: Number(b.totalAmount),
    guestCount: b.guestCount,
  }));

  return JSON.stringify({ count: bookings.length, bookings: summary });
}

async function getContactCommunications(args: Record<string, unknown>): Promise<string> {
  const contactId = args.contactId as string;

  const communications = await prisma.communication.findMany({
    where: { contactId },
    orderBy: { createdAt: "desc" },
    take: 10,
  });

  const summary = communications.map((c) => ({
    id: c.id,
    type: c.type,
    subject: c.subject,
    contentSnippet: c.content.slice(0, 150) + (c.content.length > 150 ? "..." : ""),
    direction: c.direction,
    createdAt: istDateKey(c.createdAt),
  }));

  return JSON.stringify({ count: communications.length, communications: summary });
}

async function getRevenueStats(): Promise<string> {
  // India's months: a payment at 1 am on the 1st belongs to the new month.
  const { year, month } = istMonthOf();
  const quarterStart = month - ((month - 1) % 3);
  const thisMonthWindow = istMonthWindow(year, month);
  const lastMonthWindow = istMonthWindow(year, month - 1);
  const thisQuarterWindow = {
    start: istMonthWindow(year, quarterStart).start,
    end: istMonthWindow(year, quarterStart + 2).end,
  };

  const [thisMonth, lastMonth, thisQuarter, total] = await Promise.all([
    prisma.payment.aggregate({
      _sum: { amount: true },
      where: { status: "COMPLETED", paidAt: { gte: thisMonthWindow.start, lt: thisMonthWindow.end } },
    }),
    prisma.payment.aggregate({
      _sum: { amount: true },
      where: { status: "COMPLETED", paidAt: { gte: lastMonthWindow.start, lt: lastMonthWindow.end } },
    }),
    prisma.payment.aggregate({
      _sum: { amount: true },
      where: { status: "COMPLETED", paidAt: { gte: thisQuarterWindow.start, lt: thisQuarterWindow.end } },
    }),
    prisma.payment.aggregate({
      _sum: { amount: true },
      where: { status: "COMPLETED" },
    }),
  ]);

  return JSON.stringify({
    thisMonth: Number(thisMonth._sum.amount ?? 0),
    lastMonth: Number(lastMonth._sum.amount ?? 0),
    thisQuarter: Number(thisQuarter._sum.amount ?? 0),
    total: Number(total._sum.amount ?? 0),
  });
}

async function getPipelineSummary(): Promise<string> {
  const stages = await prisma.pipelineStage.findMany({
    orderBy: { order: "asc" },
    include: {
      deals: {
        // A deleted lead takes its deal off the Pipeline page, so off these totals too.
        where: { lead: { deletedAt: null } },
        select: { value: true, probability: true },
      },
    },
  });

  const totalOf = (list: typeof stages) => ({
    dealCount: list.reduce((n, s) => n + s.deals.length, 0),
    totalValue: list.reduce((n, s) => n + s.deals.reduce((sum, d) => sum + Number(d.value), 0), 0),
  });

  const summary = stages.map((s) => ({
    stageName: s.name,
    ...totalOf([s]),
    avgProbability: s.deals.length > 0
      ? Math.round(s.deals.reduce((sum, d) => sum + d.probability, 0) / s.deals.length)
      : 0,
  }));

  return JSON.stringify({
    total: totalOf(stages),
    open: totalOf(stages.filter((s) => !s.isWonStage && !s.isLostStage)),
    won: totalOf(stages.filter((s) => s.isWonStage)),
    lost: totalOf(stages.filter((s) => s.isLostStage)),
    stages: summary,
  });
}

/** How many bookings with money owed are listed; the totals cover them all. */
const COLLECTIONS_LISTED = 10;

/** Pending collections, through the Collections page's own loader: the same
 * sums and the same rule on who sees what. */
async function getCollectionsSummary(ctx?: ToolContext): Promise<string> {
  const data = ctx ? await loadCollections({ ...ctx.claims, id: ctx.userId, role: ctx.role }) : null;
  if (!data) {
    return JSON.stringify({ error: "This user does not have access to collections." });
  }
  const { summary } = data;
  return JSON.stringify({
    scope: data.scope,
    asOf: data.todayKey,
    stillToCollect: summary.outstanding,
    bookingsWithMoneyOwed: summary.outstandingInvoices,
    overdue: summary.overdue,
    overduePayments: summary.overdueSteps,
    overdueAfterEventIsOver: summary.overdueAfterEvent,
    dueInNext7Days: summary.dueNext7,
    dueInNext30Days: summary.dueNext30,
    collectedToday: data.collectedToday,
    collectedThisMonth: data.collectedMonth,
    bySalesperson: data.people.map((p) => ({ name: p.name, stillToCollect: p.outstanding, overdue: p.overdue })),
    mostOwed: data.owed.slice(0, COLLECTIONS_LISTED).map((o) => ({
      customer: o.customer,
      invoiceNumber: o.invoiceNumber,
      stillToCollect: o.unpaid,
      overdue: o.overdue,
      nextDue: o.nextDueKey,
      eventDate: o.eventKey,
      salesperson: o.ownerName,
      venue: o.venueName,
    })),
    page: "/collections",
  });
}

async function getUpcomingEvents(args: Record<string, unknown>): Promise<string> {
  const limit = Math.min(Math.max(Math.round(Number(args.limit)) || 10, 1), 50);
  const days = args.days === undefined || !Number.isFinite(Number(args.days)) ? null : Math.min(Math.max(Math.round(Number(args.days)), 0), 730);
  const where = upcomingWhere(days);

  const [count, bookings] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({
      where,
      include: {
        venue: { select: { name: true } },
      },
      orderBy: { date: "asc" },
      // Asked for a period, list the whole of it.
      take: days === null ? limit : 50,
    }),
  ]);

  const summary = bookings.map((b) => ({
    id: b.id,
    eventName: b.eventName,
    eventDate: istDateKey(b.date),
    status: b.status,
    venueName: b.venue.name,
    totalAmount: Number(b.totalAmount),
    guestCount: b.guestCount,
  }));

  return JSON.stringify({ count, upcomingEvents: summary });
}

/** Overdue as the Tasks page means it: past its due time, not done, not a subtask. */
async function getOverdueTasks(args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const all = { parentId: null, dueDate: { lt: new Date() }, status: { not: "DONE" as const } };
  const where = args.whose === "mine" ? { ...all, assigneeId: ctx.userId } : all;
  const [groups, tasks] = await Promise.all([
    prisma.task.groupBy({ by: ["assigneeId"], where: all, _count: { _all: true } }),
    prisma.task.findMany({
      where,
      include: {
        assignee: { select: { name: true } },
      },
      orderBy: { dueDate: "asc" },
      take: 20,
    }),
  ]);
  const people = await prisma.user.findMany({
    where: { id: { in: groups.flatMap((g) => g.assigneeId ?? []) } },
    select: { id: true, name: true, email: true },
  });
  const nameOf = new Map(people.map((u) => [u.id, u.name ?? u.email ?? "Unnamed"]));
  const mine = groups.find((g) => g.assigneeId === ctx.userId)?._count._all ?? 0;
  const everyone = groups.reduce((n, g) => n + g._count._all, 0);

  const summary = tasks.map((t) => ({
    id: t.id,
    title: t.title,
    dueDate: t.dueDate ? istDateKey(t.dueDate) : null,
    assignedToName: t.assignee?.name ?? "Unassigned",
    priority: t.priority,
    status: t.status,
  }));

  return JSON.stringify({
    count: args.whose === "mine" ? mine : everyone,
    assignedToThisUser: mine,
    byPerson: groups
      .map((g) => ({ name: g.assigneeId ? (nameOf.get(g.assigneeId) ?? "Unknown") : "Nobody assigned", overdue: g._count._all }))
      .sort((a, b) => b.overdue - a.overdue),
    overdueTasks: summary,
    page: "/tasks",
  });
}

async function searchContacts(args: Record<string, unknown>): Promise<string> {
  const query = args.query as string;

  const contacts = await prisma.contact.findMany({
    where: {
      OR: [
        { firstName: { contains: query, mode: "insensitive" } },
        { lastName: { contains: query, mode: "insensitive" } },
        { email: { contains: query, mode: "insensitive" } },
        { phone: { contains: query } },
        { company: { contains: query, mode: "insensitive" } },
      ],
    },
    include: {
      _count: { select: { leads: { where: { deletedAt: null } } } },
    },
    take: 15,
  });

  const summary = contacts.map((c) => ({
    id: c.id,
    name: `${c.firstName} ${c.lastName}`,
    email: c.email,
    phone: c.phone,
    company: c.company,
    type: c.type,
    leadCount: c._count.leads,
  }));

  return JSON.stringify({ count: contacts.length, contacts: summary });
}

async function draftEmail(args: Record<string, unknown>): Promise<string> {
  const contactId = args.contactId as string;
  const tone = (args.tone as string) || "professional";
  const context = (args.context as string) || "";

  // Get contact details
  const contact = await prisma.contact.findUnique({
    where: { id: contactId },
    include: {
      leads: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 1 },
      bookings: { orderBy: { createdAt: "desc" }, take: 1, include: { venue: { select: { name: true } } } },
    },
  });

  if (!contact) {
    return JSON.stringify({ error: "Contact not found" });
  }

  const contactContext = [
    `Contact: ${contact.firstName} ${contact.lastName}`,
    contact.email ? `Email: ${contact.email}` : null,
    contact.company ? `Company: ${contact.company}` : null,
    contact.leads[0] ? `Latest Lead: ${contact.leads[0].title} (${contact.leads[0].status})` : null,
    contact.bookings[0] ? `Latest Booking: ${contact.bookings[0].eventName} at ${contact.bookings[0].venue.name} on ${istDateKey(contact.bookings[0].date)}` : null,
    context ? `Additional context: ${context}` : null,
  ].filter(Boolean).join("\n");

  const systemPrompt = buildEmailSystemPrompt(tone);
  const result = await chatCompletionWithSystem({
    system: systemPrompt,
    user: contactContext,
    temperature: 0.7,
    use: "assistant",
  });

  return result;
}

// ============================================================
// New read tools
// ============================================================

async function getVenues(): Promise<string> {
  const venues = await prisma.venue.findMany({
    where: { isActive: true },
    select: { id: true, name: true, capacity: true },
    orderBy: { name: "asc" },
  });
  return JSON.stringify({ count: venues.length, venues });
}

async function checkVenueAvailabilityTool(args: Record<string, unknown>): Promise<string> {
  const dateStr = args.date as string;
  const timeSlot = (args.timeSlot as string) || "FULL_DAY";
  let venueId = args.venueId as string | undefined;
  const venueName = args.venueName as string | undefined;

  if (!venueId && venueName) {
    const v = await prisma.venue.findFirst({
      where: { name: { contains: venueName, mode: "insensitive" }, isActive: true },
      select: { id: true, name: true },
    });
    if (!v) return JSON.stringify({ error: `No venue matched "${venueName}".` });
    venueId = v.id;
  }
  if (!venueId) return JSON.stringify({ error: "Provide a venueId or venueName." });

  // The same answer as the team's availability board (getAvailabilityGrid in
  // src/actions/availability.actions.ts): the UTC day of a YYYY-MM-DD date
  // (Booking.date and BlackoutDate.date are @db.Date), blackouts block, and a
  // lapsed hold (window passed, no money against it) does not.
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr ?? "");
  const day = ymd ? new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))) : new Date(dateStr);
  if (Number.isNaN(day.getTime())) return JSON.stringify({ error: "Invalid date." });
  if (!["MORNING", "AFTERNOON", "EVENING", "FULL_DAY"].includes(timeSlot)) {
    return JSON.stringify({ error: "Invalid time slot. Use MORNING, AFTERNOON, EVENING or FULL_DAY." });
  }
  const { gte, lt, utcDay } = utcDayRange(day);

  const slotConflicts =
    timeSlot === "FULL_DAY"
      ? ["MORNING", "AFTERNOON", "EVENING", "FULL_DAY"]
      : [timeSlot, "FULL_DAY"];

  const [rows, blackoutRows, venue] = await Promise.all([
    prisma.booking.findMany({
      where: {
        venueId,
        date: { gte, lt },
        status: { notIn: ["CANCELLED"] },
        timeSlot: { in: slotConflicts as never },
      },
      select: { id: true, bookingNumber: true, eventName: true, timeSlot: true, status: true, holdExpiresAt: true, date: true },
    }),
    prisma.blackoutDate.findMany({
      where: { venueId, date: { gte, lt } },
      select: { date: true, timeSlot: true, reason: true },
    }),
    prisma.venue.findUnique({ where: { id: venueId }, select: { name: true } }),
  ]);

  const dayRows = rows.filter((b) => new Date(b.date).getUTCDate() === utcDay);
  const lapsedIds = await findLapsedHoldIds(dayRows);
  const conflict = withoutLapsedHolds(dayRows, lapsedIds)[0];
  const lapsed = dayRows.filter((b) => lapsedIds.has(b.id));
  // A whole-day blackout blocks every slot, a slot's own blackout blocks that
  // slot, and a FULL_DAY request is blocked by any blackout on the day.
  const blackout = blackoutRows.find(
    (x) =>
      new Date(x.date).getUTCDate() === utcDay &&
      (x.timeSlot === null || timeSlot === "FULL_DAY" || x.timeSlot === timeSlot)
  );

  return JSON.stringify({
    venue: venue?.name,
    date: dateStr,
    timeSlot,
    available: !conflict && !blackout,
    reason: blackout
      ? `Blacked out: ${blackout.reason || "no reason given"}`
      : conflict
        ? `Already booked: "${conflict.eventName}" (${conflict.timeSlot}, ${conflict.status})`
        : null,
    ...(lapsed.length > 0
      ? {
          note: `Lapsed hold ${lapsed.map((b) => b.bookingNumber).join(", ")} (unpaid) no longer blocks this slot; the release job cancels it within minutes.`,
        }
      : {}),
  });
}

async function getEntityDetail(
  args: Record<string, unknown>,
  ctx?: ToolContext
): Promise<string> {
  const entityType = (args.entityType as string) || ctx?.entityType;
  const entityId = (args.entityId as string) || ctx?.entityId;
  if (!entityType || !entityId) {
    return JSON.stringify({
      error: "No entity specified and nothing is open on screen. Ask the user which record they mean.",
    });
  }

  const needs = ENTITY_PERMISSION[entityType];
  if (needs && !(ctx && allows(ctx, needs))) return NO_ACCESS;

  switch (entityType) {
    case "lead": {
      const l = await prisma.lead.findUnique({
        where: { id: entityId },
        include: {
          contact: { select: { firstName: true, lastName: true, email: true, phone: true } },
          assignedTo: { select: { name: true } },
          preferredVenue: { select: { name: true } },
        },
      });
      if (!l) return JSON.stringify({ error: "Lead not found." });
      return JSON.stringify({
        type: "lead",
        title: l.title,
        status: l.status,
        source: l.source,
        score: l.score,
        aiScore: l.aiScore,
        estimatedValue: l.estimatedValue ? Number(l.estimatedValue) : null,
        eventType: l.eventType,
        eventDate: l.eventDate ? istDateKey(l.eventDate) : null,
        guestCount: l.guestCount,
        slot: l.slot,
        vegNonVeg: l.vegNonVeg,
        perPlateBudget: l.perPlateBudget ? Number(l.perPlateBudget) : null,
        preferredVenue: l.preferredVenue?.name ?? null,
        contact: `${l.contact.firstName} ${l.contact.lastName}`,
        contactEmail: l.contact.email,
        contactPhone: l.contact.phone,
        assignedTo: l.assignedTo?.name ?? "Unassigned",
        followUpDate: l.followUpDate ? istDateKey(l.followUpDate) : null,
        description: l.description,
      });
    }
    case "contact": {
      const c = await prisma.contact.findUnique({
        where: { id: entityId },
        include: {
          _count: { select: { leads: { where: { deletedAt: null } }, bookings: true } },
          leads: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 3, select: { title: true, status: true } },
        },
      });
      if (!c) return JSON.stringify({ error: "Contact not found." });
      return JSON.stringify({
        type: "contact",
        name: `${c.firstName} ${c.lastName}`,
        email: c.email,
        phone: c.phone,
        company: c.company,
        customerType: c.customerType,
        vip: c.vipCustomer,
        lifetimeBookings: c.lifetimeBookings,
        totalRevenue: c.totalRevenue ? Number(c.totalRevenue) : 0,
        lastEventDate: c.lastEventDate ? istDateKey(c.lastEventDate) : null,
        leadCount: c._count.leads,
        bookingCount: c._count.bookings,
        recentLeads: c.leads.map((l) => `${l.title} (${l.status})`),
      });
    }
    case "deal": {
      const d = await prisma.deal.findUnique({
        where: { id: entityId },
        include: {
          stage: { select: { name: true } },
          assignedTo: { select: { name: true } },
          lead: { include: { contact: { select: { firstName: true, lastName: true } } } },
        },
      });
      if (!d) return JSON.stringify({ error: "Deal not found." });
      return JSON.stringify({
        type: "deal",
        title: d.title,
        value: Number(d.value),
        probability: d.probability,
        stage: d.stage.name,
        contact: `${d.lead.contact.firstName} ${d.lead.contact.lastName}`,
        assignedTo: d.assignedTo?.name ?? "Unassigned",
      });
    }
    case "booking": {
      const b = await prisma.booking.findUnique({
        where: { id: entityId },
        include: {
          venue: { select: { name: true } },
          contact: { select: { firstName: true, lastName: true, phone: true } },
        },
      });
      if (!b) return JSON.stringify({ error: "Booking not found." });
      return JSON.stringify({
        type: "booking",
        eventName: b.eventName,
        eventType: b.eventType,
        date: istDateKey(b.date),
        timeSlot: b.timeSlot,
        status: b.status,
        venue: b.venue.name,
        hallBooked: b.hallBooked,
        guestCount: b.guestCount,
        totalAmount: Number(b.totalAmount),
        perPlatePrice: b.perPlatePrice ? Number(b.perPlatePrice) : null,
        contact: `${b.contact.firstName} ${b.contact.lastName}`,
        contactPhone: b.contact.phone,
      });
    }
    default:
      return JSON.stringify({ error: `Unknown entity type: ${entityType}` });
  }
}

// ============================================================
// New write tools (permission-checked, logged, act as the user)
// ============================================================

async function createTaskTool(
  args: Record<string, unknown>,
  ctx?: ToolContext
): Promise<string> {
  const denied = requirePermission(ctx, "tasks:create");
  if (denied) return denied;

  const title = (args.title as string)?.trim();
  if (!title) return JSON.stringify({ error: "Task title is required." });

  const dueStr = args.dueDate as string | undefined;
  const dueDate = dueStr ? new Date(dueStr) : null;

  const task = await prisma.task.create({
    data: {
      title,
      description: (args.description as string) || null,
      dueDate: dueDate && !Number.isNaN(dueDate.getTime()) ? dueDate : null,
      priority: ((args.priority as string) || "MEDIUM") as never,
      creatorId: ctx!.userId,
      assigneeId: ctx!.userId,
    },
    select: { id: true, title: true },
  });

  logActivity({
    userId: ctx!.userId,
    action: "created",
    entityType: "Task",
    entityId: task.id,
    changes: { via: "Veloria AI" },
  });

  return JSON.stringify({ success: true, created: "task", id: task.id, title: task.title, actionUrl: `/tasks` });
}

async function logCommunicationTool(
  args: Record<string, unknown>,
  ctx?: ToolContext
): Promise<string> {
  const denied = requirePermission(ctx, "contacts:update");
  if (denied) return denied;

  const contactId = args.contactId as string;
  const content = (args.content as string)?.trim();
  if (!contactId || !content) return JSON.stringify({ error: "contactId and content are required." });

  const contact = await prisma.contact.findUnique({ where: { id: contactId }, select: { id: true } });
  if (!contact) return JSON.stringify({ error: "Contact not found." });

  const comm = await prisma.communication.create({
    data: {
      contactId,
      type: ((args.type as string) || "NOTE") as never,
      content,
      subject: (args.subject as string) || null,
      direction: ((args.direction as string) || "OUTBOUND") as never,
      createdById: ctx!.userId,
    },
    select: { id: true },
  });

  logActivity({
    userId: ctx!.userId,
    action: "created",
    entityType: "Communication",
    entityId: comm.id,
    changes: { contactId, via: "Veloria AI" },
  });

  return JSON.stringify({ success: true, created: "communication", id: comm.id, actionUrl: `/contacts/${contactId}` });
}

async function createLeadEnquiryTool(
  args: Record<string, unknown>,
  ctx?: ToolContext
): Promise<string> {
  const denied = requirePermission(ctx, "leads:create");
  if (denied) return denied;

  const firstName = (args.contactFirstName as string)?.trim();
  const leadTitle = (args.leadTitle as string)?.trim();
  if (!firstName || !leadTitle) {
    return JSON.stringify({ error: "contactFirstName and leadTitle are required." });
  }
  const lastName = ((args.contactLastName as string) || "").trim();
  const phone = (args.phone as string) || null;
  const email = (args.email as string) || null;

  // Find an existing contact by phone or email; otherwise create one.
  let contact = null as { id: string } | null;
  if (phone || email) {
    contact = await prisma.contact.findFirst({
      where: {
        OR: [
          ...(phone ? [{ phone }] : []),
          ...(email ? [{ email }] : []),
        ],
      },
      select: { id: true },
    });
  }
  let contactCreated = false;
  if (!contact) {
    contact = await prisma.contact.create({
      data: {
        firstName,
        lastName: lastName || "—",
        phone,
        email,
        enquirySource: "DIRECT", // logged by staff through the assistant
      },
      select: { id: true },
    });
    contactCreated = true;
  }

  const eventDateStr = args.eventDate as string | undefined;
  const eventDate = eventDateStr ? new Date(eventDateStr) : null;

  const lead = await prisma.lead.create({
    data: {
      title: leadTitle,
      contactId: contact.id,
      createdById: ctx!.userId,
      assignedToId: ctx!.userId,
      assignedAt: new Date(),
      source: ((args.source as string) || "PHONE_INQUIRY") as never,
      eventType: (args.eventType as string) || null,
      salesTeam: teamForEventType(args.eventType as string),
      eventDate: eventDate && !Number.isNaN(eventDate.getTime()) ? eventDate : null,
      guestCount: typeof args.guestCount === "number" ? (args.guestCount as number) : null,
      estimatedValue: typeof args.estimatedValue === "number" ? (args.estimatedValue as number) : null,
    },
    select: { id: true, title: true },
  });
  await tryRecordLeadChange(prisma, {
    leadId: lead.id,
    before: { assignedToId: null },
    after: { assignedToId: ctx!.userId },
    via: "assistant",
    actorId: ctx!.userId,
  });

  logActivity({
    userId: ctx!.userId,
    action: "created",
    entityType: "Lead",
    entityId: lead.id,
    changes: { via: "Veloria AI", contactCreated },
  });
  // Queue the new lead for CallVibe when auto-push is on. Never throws.
  scheduleAutoPushToCallVibe(contact.id);
  // This path skips runLeadIntake, so send the new-lead alert here. Never throws.
  await enqueueNewLeadAlert(lead.id);

  return JSON.stringify({
    success: true,
    created: "lead",
    leadId: lead.id,
    contactId: contact.id,
    contactCreated,
    actionUrl: `/leads/${lead.id}/edit`,
  });
}

async function moveDealStageTool(
  args: Record<string, unknown>,
  ctx?: ToolContext
): Promise<string> {
  const denied = requirePermission(ctx, "pipeline:manage");
  if (denied) return denied;

  const dealId = args.dealId as string;
  const stageName = (args.stageName as string)?.trim();
  if (!dealId || !stageName) return JSON.stringify({ error: "dealId and stageName are required." });

  const [deal, stage] = await Promise.all([
    prisma.deal.findUnique({ where: { id: dealId }, select: { id: true, title: true } }),
    prisma.pipelineStage.findFirst({
      where: { name: { contains: stageName, mode: "insensitive" } },
      select: { id: true, name: true, isWonStage: true, isLostStage: true },
    }),
  ]);
  if (!deal) return JSON.stringify({ error: "Deal not found." });
  if (!stage) return JSON.stringify({ error: `No pipeline stage matched "${stageName}".` });

  // Mirror the canonical pipeline.moveDeal side effects (pipeline.actions.ts):
  // set wonDate/lostDate for won/lost stages and clear the stale opposite, so
  // AI-moved deals don't linger as "active" (wonDate: null, lostDate: null) and
  // skew the ai-scoring cron and pipeline/ROAS analytics.
  const dealUpdate: Record<string, unknown> = { stageId: stage.id };
  if (stage.isWonStage) {
    dealUpdate.wonDate = new Date();
    dealUpdate.lostDate = null;
    dealUpdate.lostReason = null;
  } else if (stage.isLostStage) {
    dealUpdate.lostDate = new Date();
    dealUpdate.wonDate = null;
  } else {
    dealUpdate.wonDate = null;
    dealUpdate.lostDate = null;
    dealUpdate.lostReason = null;
  }

  await prisma.deal.update({
    where: { id: dealId },
    data: dealUpdate,
  });

  logActivity({
    userId: ctx!.userId,
    action: "updated",
    entityType: "Deal",
    entityId: dealId,
    changes: { stage: stage.name, via: "Veloria AI" },
  });

  return JSON.stringify({ success: true, updated: "deal", dealId, newStage: stage.name, actionUrl: `/pipeline` });
}

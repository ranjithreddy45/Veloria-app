"use server";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { serialize } from "@/lib/utils";
import { logActivity } from "@/lib/activity-logger";
import { stampLeadResponded } from "@/lib/lead-pipeline";
import { leadViewer, canViewLeadAsync } from "@/lib/crm/lead-viewer";
import { venueScopeFor, bookingInScope, contactInScope, contactScopeWhere } from "@/lib/crm-venue/scope";
import { scopedContactIds } from "@/lib/crm-venue-leads/ids";
import { summariseLeadCalls } from "@/lib/crm/call-insights";
import { callDispositionReachedCustomer } from "@/lib/crm/call-outcome";
import {
  logCallSchema,
  callFiltersSchema,
  type LogCallInput,
  type CallFiltersInput,
} from "@/schemas/call.schema";

// ============================================================
// Log Call
// ============================================================

export async function logCall(data: LogCallInput) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "communications:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = logCallSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    // CRM venue scope: only against a contact (and booking) they can see.
    // No-op for every other role.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) {
      if (!(await contactInScope(scope, parsed.data.contactId))) {
        return { success: false as const, error: "Contact not found" };
      }
      if (parsed.data.bookingId && !(await bookingInScope(scope, parsed.data.bookingId))) {
        return { success: false as const, error: "Booking not found" };
      }
    }

    // Look up the contact for follow-up task title
    const contact = await prisma.contact.findUnique({
      where: { id: parsed.data.contactId },
      select: { id: true, firstName: true, lastName: true },
    });

    if (!contact) {
      return { success: false as const, error: "Contact not found" };
    }

    // Create the Communication record
    const communication = await prisma.communication.create({
      data: {
        type: "CALL",
        direction: parsed.data.direction,
        content: parsed.data.notes || "Call logged",
        contactId: parsed.data.contactId,
        bookingId: parsed.data.bookingId || null,
        createdById: session.user.id,
      },
    });

    // Create the linked CallLog record
    const callLog = await prisma.callLog.create({
      data: {
        disposition: parsed.data.disposition,
        durationSeconds: parsed.data.durationSeconds,
        recordingUrl: parsed.data.recordingUrl || null,
        externalCallId: parsed.data.externalCallId || null,
        notes: parsed.data.notes || null,
        tags: parsed.data.tags,
        followUpDate: parsed.data.followUpDate || null,
        followUpNotes: parsed.data.followUpNotes || null,
        communicationId: communication.id,
        contactId: parsed.data.contactId,
        agentId: session.user.id,
      },
    });

    // An outbound call that REACHED the customer (Completed / Callback
    // requested) is the first response → stop the speed-to-lead SLA clock.
    // No answer / Busy / Voicemail / Wrong number are still saved above (and
    // count as calls made and as a touch), but the clock keeps running: the
    // customer has not been responded to yet. Same rule as the lead's
    // "Log call" (src/lib/crm/call-outcome.ts).
    if (
      parsed.data.direction === "OUTBOUND" &&
      callDispositionReachedCustomer(parsed.data.disposition)
    ) {
      await stampLeadResponded(parsed.data.contactId);
    }

    // If follow-up date is set, create a follow-up task
    if (parsed.data.followUpDate) {
      await prisma.task.create({
        data: {
          title: `Follow up call: ${contact.firstName} ${contact.lastName}`,
          description: parsed.data.followUpNotes || "Follow-up call scheduled",
          dueDate: parsed.data.followUpDate,
          priority: "MEDIUM",
          status: "TODO",
          assigneeId: session.user.id,
          creatorId: session.user.id,
        },
      });
    }

    // Log activity
    await logActivity({
      userId: session.user.id,
      action: "created",
      entityType: "CallLog",
      entityId: callLog.id,
      changes: {
        disposition: parsed.data.disposition,
        direction: parsed.data.direction,
        contactId: parsed.data.contactId,
        durationSeconds: parsed.data.durationSeconds,
      },
    });

    revalidatePath("/crm/calls");

    return { success: true as const, data: { id: callLog.id } };
  } catch (error) {
    console.error("[LOG_CALL_ERROR]", error);
    return { success: false as const, error: "Failed to log call" };
  }
}

// ============================================================
// Contact picker for "Log Call" — find a contact by name or phone.
// Gated on the same permission as logCall: whoever may log a call against a
// contact may find that contact to log it against. Returns only what the
// picker needs to tell people apart (name, phone, company).
// ============================================================

export async function searchContactsForCall(query: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }
    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "communications:create")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const q = (query ?? "").trim().slice(0, 100);
    if (q.length < 2) return { success: true as const, data: [] };

    // Every word must match some field, so "Ravi Kumar" finds first+last name.
    const tokens = q.split(/\s+/).filter(Boolean).slice(0, 4);
    const digits = q.replace(/\D/g, "");
    const tokenMatch = (t: string): Prisma.ContactWhereInput => ({
      OR: [
        { firstName: { contains: t, mode: "insensitive" } },
        { lastName: { contains: t, mode: "insensitive" } },
        { phone: { contains: t } },
        { email: { contains: t, mode: "insensitive" } },
        { company: { contains: t, mode: "insensitive" } },
      ],
    });
    // CRM venue scope: only their venues' contacts ({} for other roles).
    const scope = await venueScopeFor(session.user);
    const contacts = await prisma.contact.findMany({
      where: {
        deletedAt: null,
        OR: [
          { AND: tokens.map(tokenMatch) },
          // A phone typed with spaces/dashes ("98450 12345") still matches.
          ...(digits.length >= 5 ? [{ phone: { contains: digits } }] : []),
        ],
        ...(scope.scoped ? { AND: [contactScopeWhere(scope)] } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: { id: true, firstName: true, lastName: true, phone: true, company: true },
    });

    return {
      success: true as const,
      data: contacts.map((c) => ({
        id: c.id,
        name: [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || "Unnamed contact",
        phone: c.phone,
        company: c.company,
      })),
    };
  } catch (error) {
    console.error("[SEARCH_CONTACTS_FOR_CALL_ERROR]", error);
    return { success: false as const, error: "Could not search contacts" };
  }
}

// ============================================================
// Get Call Logs (Paginated + Filtered)
// ============================================================

export async function getCallLogs(filters?: CallFiltersInput) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "communications:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const parsed = filters
      ? callFiltersSchema.safeParse(filters)
      : { success: true as const, data: { page: 1, limit: 20 } };

    if (!parsed.success) {
      return {
        success: false as const,
        error: "Invalid filters",
        details: (parsed as { error: { flatten: () => { fieldErrors: Record<string, string[]> } } }).error.flatten().fieldErrors,
      };
    }

    const { page, limit, startDate, endDate, direction, disposition, agentId, contactId } =
      parsed.data as CallFiltersInput;

    const skip = (page - 1) * limit;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};

    // Date range filter on createdAt
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = startDate;
      if (endDate) where.createdAt.lte = endDate;
    }

    // Direction filter (on the linked communication)
    if (direction) {
      where.communication = { direction };
    }

    // Disposition filter
    if (disposition) {
      where.disposition = disposition;
    }

    // Agent filter
    if (agentId) {
      where.agentId = agentId;
    }

    // CRM venue scope: only calls with their venues' contacts.
    const scope = await venueScopeFor(session.user);
    if (scope.scoped) where.contact = contactScopeWhere(scope);

    // Contact filter
    if (contactId) {
      where.contactId = contactId;
    }

    const [data, total] = await Promise.all([
      prisma.callLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          communication: {
            select: {
              type: true,
              direction: true,
              createdAt: true,
              bookingId: true,
              metadata: true,
              content: true,
            },
          },
          contact: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              phone: true,
              email: true,
            },
          },
          agent: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      }),
      prisma.callLog.count({ where }),
    ]);

    return {
      success: true as const,
      data: serialize({
        data,
        total,
        page,
        limit,
      }),
    };
  } catch (error) {
    console.error("[GET_CALL_LOGS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch call logs" };
  }
}

// ============================================================
// Get Call Analytics
// ============================================================

export async function getCallAnalytics(params?: {
  startDate?: Date;
  endDate?: Date;
  agentId?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "communications:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};

    if (params?.startDate || params?.endDate) {
      where.createdAt = {};
      if (params.startDate) where.createdAt.gte = params.startDate;
      if (params.endDate) where.createdAt.lte = params.endDate;
    }

    if (params?.agentId) {
      where.agentId = params.agentId;
    }

    // CRM venue scope: every figure counts only calls with their venues'
    // contacts. null (no filter) for every other role.
    const scopeContactIds = await scopedContactIds(await venueScopeFor(session.user));
    if (scopeContactIds) where.contactId = { in: scopeContactIds };

    // Total calls count
    const totalCalls = await prisma.callLog.count({ where });

    // Average duration
    const avgDurationResult = await prisma.callLog.aggregate({
      where,
      _avg: { durationSeconds: true },
    });
    const avgDuration = avgDurationResult._avg.durationSeconds ?? 0;

    // Calls by disposition
    const callsByDisposition = await prisma.callLog.groupBy({
      by: ["disposition"],
      where,
      _count: { id: true },
    });

    // Calls by direction (from Communication where type = CALL)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const commWhere: any = { type: "CALL" };
    if (params?.startDate || params?.endDate) {
      commWhere.createdAt = {};
      if (params?.startDate) commWhere.createdAt.gte = params.startDate;
      if (params?.endDate) commWhere.createdAt.lte = params.endDate;
    }
    if (scopeContactIds) commWhere.contactId = { in: scopeContactIds };

    const callsByDirection = await prisma.communication.groupBy({
      by: ["direction"],
      where: commWhere,
      _count: { id: true },
    });

    // Calls today
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const callsToday = await prisma.callLog.count({
      where: {
        ...where,
        createdAt: { gte: todayStart, lte: todayEnd },
      },
    });

    // Calls by hour (using Prisma.sql for conditional WHERE clauses)
    const conditions = [Prisma.sql`1=1`];
    if (params?.startDate) {
      conditions.push(Prisma.sql`"createdAt" >= ${params.startDate}`);
    }
    if (params?.endDate) {
      conditions.push(Prisma.sql`"createdAt" <= ${params.endDate}`);
    }
    if (params?.agentId) {
      conditions.push(Prisma.sql`"agentId" = ${params.agentId}`);
    }
    if (scopeContactIds) {
      conditions.push(
        scopeContactIds.length
          ? Prisma.sql`"contactId" IN (${Prisma.join(scopeContactIds)})`
          : Prisma.sql`1=0`,
      );
    }
    const whereClause = Prisma.join(conditions, " AND ");

    const callsByHour = await prisma.$queryRaw<
      { hour: number; count: bigint }[]
    >`
      SELECT EXTRACT(HOUR FROM "createdAt") as hour, COUNT(*)::bigint as count
      FROM "CallLog"
      WHERE ${whereClause}
      GROUP BY hour
      ORDER BY hour
    `;

    return {
      success: true as const,
      data: serialize({
        totalCalls,
        avgDuration,
        callsByDisposition: callsByDisposition.map((d) => ({
          disposition: d.disposition,
          count: d._count.id,
        })),
        callsByDirection: callsByDirection.map((d) => ({
          direction: d.direction,
          count: d._count.id,
        })),
        callsToday,
        callsByHour: callsByHour.map((h) => ({
          hour: Number(h.hour),
          count: Number(h.count),
        })),
      }),
    };
  } catch (error) {
    console.error("[GET_CALL_ANALYTICS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch call analytics" };
  }
}

// ============================================================
// Delete Call Log
// ============================================================

export async function deleteCallLog(id: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    const role = (session.user as { role?: string }).role ?? "";
    if (!hasPermission(role, "communications:delete")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const callLog = await prisma.callLog.findUnique({
      where: { id },
      select: { id: true, communicationId: true, contactId: true },
    });

    if (!callLog) {
      return { success: false as const, error: "Call log not found" };
    }

    // Delete the CallLog first (it references Communication)
    await prisma.callLog.delete({ where: { id } });

    // Delete the linked Communication
    await prisma.communication.delete({
      where: { id: callLog.communicationId },
    });

    // Log activity
    await logActivity({
      userId: session.user.id,
      action: "deleted",
      entityType: "CallLog",
      entityId: id,
    });

    revalidatePath("/crm/calls");

    return { success: true as const, data: { id } };
  } catch (error) {
    console.error("[DELETE_CALL_LOG_ERROR]", error);
    return { success: false as const, error: "Failed to delete call log" };
  }
}

// ============================================================
// One lead's calls, with the AI read of each (the lead page's "Calls &
// insights"). Same visibility as the lead itself: whoever can open the lead
// sees its calls — no separate communications permission needed.
// ============================================================

export async function getLeadCallInsights(leadId: string) {
  try {
    const session = await auth();
    if (!session?.user) return { success: false as const, error: "Unauthorized" };
    if (!hasPermission(session.user.role ?? "", "leads:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    const lead = await prisma.lead.findFirst({
      where: { id: leadId, deletedAt: null },
      select: { id: true, contactId: true, assignedToId: true, salesTeam: true },
    });
    if (!lead) return { success: false as const, error: "Lead not found" };
    if (!(await canViewLeadAsync(await leadViewer(session.user), lead))) {
      return { success: false as const, error: "Lead not found" };
    }

    // Calls are stored per contact; CallVibe stamps the lead they were about.
    // A contact with several enquiries keeps each lead's calls on that lead;
    // calls with no lead stamp belong to every lead of the contact.
    const rows = await prisma.callLog.findMany({
      where: { contactId: lead.contactId },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        createdAt: true,
        disposition: true,
        durationSeconds: true,
        recordingUrl: true,
        notes: true,
        agent: { select: { name: true, email: true } },
        communication: { select: { direction: true, content: true, metadata: true } },
      },
    });
    const insights = summariseLeadCalls(
      rows
        .filter((r) => {
          const stamped = (r.communication?.metadata as { leadId?: unknown } | null)?.leadId;
          return typeof stamped !== "string" || stamped === lead.id;
        })
        .map((r) => ({
          id: r.id,
          createdAt: r.createdAt,
          disposition: r.disposition,
          durationSeconds: r.durationSeconds,
          recordingUrl: r.recordingUrl,
          notes: r.notes,
          agentName: r.agent?.name ?? r.agent?.email ?? null,
          direction: r.communication?.direction ?? null,
          content: r.communication?.content ?? null,
          metadata: r.communication?.metadata ?? null,
        })),
    );
    return { success: true as const, data: serialize(insights) };
  } catch (error) {
    console.error("[GET_LEAD_CALL_INSIGHTS_ERROR]", error);
    return { success: false as const, error: "Could not load this lead's calls." };
  }
}

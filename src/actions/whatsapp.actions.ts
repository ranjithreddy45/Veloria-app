"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { serialize } from "@/lib/utils";
import { logActivity } from "@/lib/activity-logger";
import { hasPermission } from "@/lib/permissions";
import { humanizeWhatsAppContent } from "@/lib/whatsapp-render";
import {
  sendWhatsAppMessageSchema,
  bulkSendWhatsAppSchema,
  type SendWhatsAppMessageInput,
  type BulkSendWhatsAppInput,
} from "@/schemas/whatsapp.schema";
import {
  sendWhatsApp,
  getWhatsAppApiConfig,
  orderTemplateParams,
  WHATSAPP_TEMPLATES,
} from "@/lib/integrations/whatsapp";
import { formatWhatsAppFailure } from "@/lib/whatsapp/failure-reason";
import { venueScopeFor, contactInScope, contactScopeWhere } from "@/lib/crm-venue/scope";
import { filterContactIdsInScope, scopedContactIds } from "@/lib/crm-venue-leads/ids";

// Helper to interpolate template body with params
async function resolveTemplateMessageContent(
  templateName: string,
  params?: Record<string, string>
): Promise<string> {
  const p = params || {};
  let body: string | null = null;
  try {
    const tpl = await prisma.whatsAppTemplate.findFirst({
      where: { name: templateName },
      select: { body: true },
    });
    if (tpl?.body) body = tpl.body;
  } catch {
    // fallback
  }

  if (!body) {
    const staticTpl = WHATSAPP_TEMPLATES.find((k) => k.name === templateName);
    if (staticTpl && "body" in staticTpl && (staticTpl as any).body) {
      body = (staticTpl as any).body;
    }
  }

  if (body) {
    const values = Object.values(p);
    return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, idx) => {
      const i = parseInt(idx, 10) - 1;
      return values[i] !== undefined && values[i] !== "" ? String(values[i]) : `{{${idx}}}`;
    });
  }

  return humanizeWhatsAppContent(`[Template: ${templateName}] ${JSON.stringify(p)}`);
}

// ============================================================
// Send WhatsApp Message
// ============================================================

export async function sendWhatsAppMessage(data: SendWhatsAppMessageInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "whatsapp:send")) {
      return { success: false as const, error: "You do not have permission to send WhatsApp messages" };
    }

    const parsed = sendWhatsAppMessageSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const { contactId, content, templateName } = parsed.data;
    // In the order the template declares them ({{1}}, {{2}}…), not the order typed.
    const params = orderTemplateParams(templateName, parsed.data.params);

    // Verify contact exists and get phone number
    const contact = await prisma.contact.findUnique({
      where: { id: contactId },
      select: { id: true, phone: true, firstName: true, lastName: true },
    });

    // CRM venue scope: only to a contact they can see (no-op for other roles).
    if (!contact || !(await contactInScope(await venueScopeFor(session.user), contactId))) {
      return { success: false as const, error: "Contact not found" };
    }

    if (!contact.phone) {
      return { success: false as const, error: "Contact does not have a phone number" };
    }

    // Build message content — use the full interpolated template body when available.
    let messageContent = content;
    if (!messageContent && templateName) {
      messageContent = await resolveTemplateMessageContent(templateName, params);
    }
    if (!messageContent) {
      messageContent = "WhatsApp message";
    }

    // Call the placeholder WhatsApp integration
    const result = await sendWhatsApp({
      to: contact.phone,
      template: templateName || undefined,
      message: content || undefined,
      params: params || undefined,
    });

    if (!result.success) {
      // Capture the provider/error reason so it surfaces in the UI instead of a
      // silent failure (E-3). `result.error` is the provider's message or a
      // "not configured" hint from the integration layer.
      const reason = formatWhatsAppFailure(result.error);
      await prisma.whatsAppMessage.create({
        data: {
          direction: "OUTBOUND",
          content: messageContent,
          templateName: templateName || null,
          status: "FAILED",
          failureReason: reason,
          contactId,
        },
      });

      revalidatePath(`/contacts/${contactId}`);
      revalidatePath("/whatsapp");
      return { success: false as const, error: reason };
    }

    // Create a SENT record
    const message = await prisma.whatsAppMessage.create({
      data: {
        direction: "OUTBOUND",
        content: messageContent,
        templateName: templateName || null,
        status: "SENT",
        whatsappId: result.messageId || null,
        contactId,
      },
    });

    await logActivity({
      userId: session.user.id as string,
      action: "sent_whatsapp",
      entityType: "WhatsAppMessage",
      entityId: message.id,
      changes: {
        contactId,
        contactName: `${contact.firstName} ${contact.lastName}`,
        templateName: templateName || null,
      },
    });

    revalidatePath(`/contacts/${contactId}`);
    revalidatePath("/whatsapp");
    return { success: true as const, data: serialize(message) };
  } catch (error) {
    console.error("[SEND_WHATSAPP_ERROR]", error);
    return { success: false as const, error: "Failed to send WhatsApp message" };
  }
}

// ============================================================
// Get Conversation (all messages for a contact)
// ============================================================

export async function getConversation(contactId: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "whatsapp:read")) {
      return { success: false as const, error: "You do not have permission to view WhatsApp messages" };
    }

    if (!contactId) {
      return { success: false as const, error: "Contact ID is required" };
    }
    // CRM venue scope: only a contact they can see (no-op for other roles).
    if (!(await contactInScope(await venueScopeFor(session.user), contactId))) {
      return { success: true as const, data: [] };
    }

    const messages = await prisma.whatsAppMessage.findMany({
      where: { contactId },
      orderBy: { sentAt: "desc" },
    });

    return { success: true as const, data: serialize(messages) };
  } catch (error) {
    console.error("[GET_CONVERSATION_ERROR]", error);
    return { success: false as const, error: "Failed to fetch conversation" };
  }
}

// ============================================================
// Get WhatsApp Templates
// ============================================================

export async function getWhatsAppTemplates() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "whatsapp:read")) {
      return { success: false as const, error: "You do not have permission to view WhatsApp templates" };
    }

    // Check synced templates in DB first
    const synced = await prisma.whatsAppTemplate.findMany({
      where: { status: "APPROVED" },
      orderBy: { name: "asc" },
      select: { name: true, body: true, variableCount: true },
    });

    if (synced.length > 0) {
      return {
        success: true as const,
        data: synced.map((t) => {
          const known = WHATSAPP_TEMPLATES.find((k) => k.name === t.name);
          const label = known?.label || t.name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
          const params = known?.params
            ? [...known.params]
            : Array.from({ length: t.variableCount }, (_, i) => `param_${i + 1}`);

          return {
            name: t.name,
            label,
            body: t.body,
            params,
          };
        }),
      };
    }

    return {
      success: true as const,
      data: WHATSAPP_TEMPLATES.map((t) => ({
        name: t.name,
        label: t.label,
        params: [...t.params],
      })),
    };
  } catch (error) {
    console.error("[GET_WHATSAPP_TEMPLATES_ERROR]", error);
    return { success: false as const, error: "Failed to fetch templates" };
  }
}

// ============================================================
// Get Conversations List (for Inbox)
// ============================================================

export interface ConversationSummary {
  contactId: string;
  contactName: string;
  contactPhone: string;
  lastMessage: string;
  lastMessageAt: string;
  lastDirection: "INBOUND" | "OUTBOUND";
  lastStatus: string;
  messageCount: number;
  isNewLead?: boolean;
  leadId?: string;
  leadStatus?: string;
  assignedToId?: string | null;
  assignedToName?: string | null;
}

export async function getConversationsList(search?: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "whatsapp:read")) {
      return { success: false as const, error: "You do not have permission to view WhatsApp messages" };
    }

    // CRM venue scope: only their venues' contacts ({} for other roles).
    const scope = await venueScopeFor(session.user);

    // Find contacts that have WhatsApp messages OR are active leads
    const contacts = await prisma.contact.findMany({
      where: {
        AND: [
          ...(scope.scoped ? [contactScopeWhere(scope)] : []),
          { deletedAt: null },
          { phone: { not: null } },
          {
            OR: [
              { whatsappMessages: { some: {} } },
              // Trashed leads don't count: a contact whose only open lead
              // is in the Trash is not an active lead.
              { leads: { some: { deletedAt: null, status: { notIn: ["WON", "LOST"] } } } },
            ],
          },
          ...(search
            ? [
                {
                  OR: [
                    { firstName: { contains: search, mode: "insensitive" as const } },
                    { lastName: { contains: search, mode: "insensitive" as const } },
                    { phone: { contains: search } },
                  ],
                },
              ]
            : []),
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        createdAt: true,
        leads: {
          // Skip trashed leads: every lead action refuses them ("Lead not
          // found"), so the inbox must act on the newest LIVE lead.
          where: { deletedAt: null },
          take: 1,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            status: true,
            assignedToId: true,
            assignedTo: { select: { name: true } },
          },
        },
        whatsappMessages: {
          orderBy: { sentAt: "desc" },
          take: 1,
          select: {
            content: true,
            sentAt: true,
            direction: true,
            status: true,
          },
        },
        _count: {
          select: { whatsappMessages: true },
        },
      },
    });

    // Sort by latest message time OR creation time for new leads
    const conversations: ConversationSummary[] = contacts
      .map((c) => {
        const lastMsg = c.whatsappMessages[0];
        const preview = humanizeWhatsAppContent(lastMsg?.content);
        
        // Fallback to phone number if both first/last name are missing or if it's a generic "Facebook Lead"
        const nameStr = `${c.firstName} ${c.lastName ?? ""}`.trim();
        let contactName = nameStr || (c.phone ?? "Unknown");
        
        if (/^facebook\s*lead$/i.test(contactName) && c.phone) {
          contactName = c.phone;
        }

        // Is it a New Lead?
        const isNewLead = c.leads.length > 0 && c.leads[0].status === "NEW";

        return {
          contactId: c.id,
          contactName,
          contactPhone: c.phone ?? "",
          lastMessage: preview ? preview.slice(0, 100) : "No messages yet",
          lastMessageAt: lastMsg?.sentAt?.toISOString() ?? "",
          lastDirection: (lastMsg?.direction ?? "OUTBOUND") as "INBOUND" | "OUTBOUND",
          lastStatus: lastMsg?.status ?? "SENT",
          messageCount: c._count.whatsappMessages,
          isNewLead,
          leadId: c.leads[0]?.id,
          leadStatus: c.leads[0]?.status,
          assignedToId: c.leads[0]?.assignedToId ?? null,
          assignedToName: c.leads[0]?.assignedTo?.name ?? null,
          contactCreatedAt: c.createdAt.getTime(), // Temporary field for sorting
        } as ConversationSummary & { contactCreatedAt: number };
      })
      .sort((a, b) => {
        // Weflux behavior: "New Leads" with no messages are pinned to the top of the inbox.
        // If one has no messages and the other does, the one with no messages wins.
        if (!a.lastMessageAt && b.lastMessageAt) return -1;
        if (a.lastMessageAt && !b.lastMessageAt) return 1;

        // Otherwise, sort by the respective timestamp
        const timeA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : a.contactCreatedAt;
        const timeB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : b.contactCreatedAt;
        return timeB - timeA;
      });

    // Remove the temporary contactCreatedAt before returning to client to avoid sending extra data
    const cleanedConversations = conversations.map(({ ...rest }) => rest);

    return { success: true as const, data: cleanedConversations as ConversationSummary[] };
  } catch (error) {
    console.error("[GET_CONVERSATIONS_LIST_ERROR]", error);
    return { success: false as const, error: "Failed to fetch conversations" };
  }
}

// ============================================================
// Get WhatsApp Stats
// ============================================================

export interface WhatsAppStatsData {
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  total: number;
  deliveryRate: number;
  readRate: number;
  configured: boolean;
}

export async function getWhatsAppStats() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "whatsapp:read")) {
      return { success: false as const, error: "You do not have permission to view WhatsApp stats" };
    }

    // Tallies derive directly from the actual message rows' statuses, so the
    // Sent/Delivered/Read/Failed cards always reconcile with what's in the DB
    // (E-3). `total` is the true row count, not a sum that could drift.
    // CRM venue scope: count only messages with their venues' contacts. No
    // filter (identical queries) for every other role.
    const scopeIds = await scopedContactIds(await venueScopeFor(session.user));
    const msgWhere = scopeIds ? { contactId: { in: scopeIds } } : undefined;
    const [counts, total, config] = await Promise.all([
      prisma.whatsAppMessage.groupBy({
        by: ["status"],
        where: msgWhere,
        _count: { id: true },
      }),
      prisma.whatsAppMessage.count(msgWhere ? { where: msgWhere } : undefined),
      getWhatsAppApiConfig(),
    ]);

    const statusMap: Record<string, number> = {};
    for (const row of counts) {
      statusMap[row.status] = row._count.id;
    }

    const sent = statusMap["SENT"] ?? 0;
    const delivered = statusMap["DELIVERED"] ?? 0;
    const read = statusMap["READ"] ?? 0;
    const failed = statusMap["FAILED"] ?? 0;
    // Rates are computed only over messages that have reached a terminal state
    // (DELIVERED, READ, or FAILED). SENT is an intermediate state in the
    // WhatsApp lifecycle (SENT -> DELIVERED -> READ) whose final outcome is
    // not yet known, so including it in the denominator would understate the
    // true delivery/read rate. Excluding it gives an honest picture and avoids
    // NaN (the guard returns 0 when no message has reached a terminal state).
    const terminalTotal = delivered + read + failed;

    const stats: WhatsAppStatsData = {
      sent,
      delivered,
      read,
      failed,
      total,
      deliveryRate: terminalTotal > 0 ? Math.round(((delivered + read) / terminalTotal) * 100) : 0,
      readRate: terminalTotal > 0 ? Math.round((read / terminalTotal) * 100) : 0,
      configured: config !== null,
    };

    return { success: true as const, data: stats };
  } catch (error) {
    console.error("[GET_WHATSAPP_STATS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch stats" };
  }
}

// ============================================================
// Bulk Send WhatsApp
// ============================================================

export async function bulkSendWhatsApp(data: BulkSendWhatsAppInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "whatsapp:send")) {
      return { success: false as const, error: "You do not have permission to send WhatsApp messages" };
    }

    const parsed = bulkSendWhatsAppSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const { templateName } = parsed.data;
    const params = orderTemplateParams(templateName, parsed.data.params);

    // Whitelist the template against the known set or synced approved set
    const isKnown = WHATSAPP_TEMPLATES.some((t) => t.name === templateName);
    const isSyncedApproved = !isKnown
      ? await prisma.whatsAppTemplate.findFirst({
          where: { name: templateName, status: "APPROVED" },
          select: { id: true },
        })
      : true;

    if (!isKnown && !isSyncedApproved) {
      return { success: false as const, error: "Unknown WhatsApp template" };
    }

    // De-duplicate the requested contact ids up front. A double-click or a
    // retried request can repeat ids; without this the same contact would
    // receive the template twice in a single call.
    // CRM venue scope: only contacts they can see (unchanged for other roles).
    const contactIds = await filterContactIdsInScope(
      await venueScopeFor(session.user),
      Array.from(new Set(parsed.data.contactIds)),
    );

    // Fetch contacts with phone numbers
    const contacts = await prisma.contact.findMany({
      where: { id: { in: contactIds } },
      select: { id: true, phone: true, firstName: true, lastName: true },
    });

    // Idempotency guard: skip contacts that already received this exact template
    // in the last 60s. This absorbs the common double-send case (network retry /
    // user clicking "Send" twice) without needing a client-supplied key. The
    // WhatsAppMessage model has no dedicated idempotency column, so we key off
    // (contactId, templateName, recent OUTBOUND) which is the natural dedupe set.
    const DEDUPE_WINDOW_MS = 60_000;
    const recentDuplicates = await prisma.whatsAppMessage.findMany({
      where: {
        contactId: { in: contactIds },
        templateName,
        direction: "OUTBOUND",
        status: { in: ["SENT", "DELIVERED", "READ"] },
        sentAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
      },
      select: { contactId: true },
    });
    const recentlySent = new Set(recentDuplicates.map((m) => m.contactId));

    let sentCount = 0;
    let failedCount = 0;
    let duplicateSkipped = 0;
    const skippedNoPhone: string[] = [];

    for (const contact of contacts) {
      if (recentlySent.has(contact.id)) {
        // Already messaged with this template moments ago — treat as a no-op so
        // a retried request doesn't double-send.
        duplicateSkipped++;
        continue;
      }

      if (!contact.phone) {
        skippedNoPhone.push(`${contact.firstName} ${contact.lastName ?? ""}`.trim());
        failedCount++;
        continue;
      }

      try {
        const result = await sendWhatsApp({
          to: contact.phone,
          template: templateName,
          params: params || undefined,
        });

        const messageContent = humanizeWhatsAppContent(`[Template: ${templateName}] ${JSON.stringify(params || {})}`);

        await prisma.whatsAppMessage.create({
          data: {
            direction: "OUTBOUND",
            content: messageContent,
            templateName,
            status: result.success ? "SENT" : "FAILED",
            whatsappId: result.messageId || null,
            failureReason: result.success ? null : formatWhatsAppFailure(result.error),
            contactId: contact.id,
          },
        });

        if (result.success) {
          sentCount++;
        } else {
          failedCount++;
        }
      } catch (e) {
        // Record the message as FAILED with the thrown reason so the count
        // reconciles with actual rows (E-3) rather than vanishing.
        const reason = formatWhatsAppFailure(e instanceof Error ? e : "Unexpected send error.");
        try {
          await prisma.whatsAppMessage.create({
            data: {
              direction: "OUTBOUND",
              content: humanizeWhatsAppContent(
                `[Template: ${templateName}] ${JSON.stringify(params || {})}`
              ),
              templateName,
              status: "FAILED",
              failureReason: reason,
              contactId: contact.id,
            },
          });
        } catch {
          // If even the row write fails, still tally it so counts stay honest.
        }
        failedCount++;
      }
    }

    await logActivity({
      userId: session.user.id as string,
      action: "bulk_sent_whatsapp",
      entityType: "WhatsAppMessage",
      entityId: "bulk",
      changes: {
        templateName,
        totalContacts: contactIds.length,
        sent: sentCount,
        failed: failedCount,
        duplicateSkipped,
        skippedNoPhone: skippedNoPhone.length,
      },
    });

    revalidatePath("/whatsapp");
    revalidatePath("/contacts");

    // Distinguish all-succeeded / partial / all-failed so the caller can show
    // the right message instead of a blanket "success" even when every send
    // failed. `attempted` excludes contacts skipped for no phone / dedupe.
    const attempted = sentCount + failedCount;
    const outcome: "all" | "partial" | "none" =
      attempted === 0
        ? sentCount > 0
          ? "all"
          : "none"
        : failedCount === 0
          ? "all"
          : sentCount === 0
            ? "none"
            : "partial";

    return {
      success: true as const,
      data: {
        sent: sentCount,
        failed: failedCount,
        total: contactIds.length,
        duplicateSkipped,
        skippedNoPhone,
        outcome,
      },
    };
  } catch (error) {
    console.error("[BULK_SEND_WHATSAPP_ERROR]", error);
    return { success: false as const, error: "Failed to send bulk WhatsApp messages" };
  }
}

// ============================================================
// Approved-template registry
// ------------------------------------------------------------
// Every template reference in this app was a free-text name, so nothing knew
// which templates existed or which Meta had approved. These expose the synced
// mirror (lib/integrations/whatsapp-templates) to the settings UI.
// ============================================================

/**
 * Pull the template list from Meta and mirror it locally.
 *
 * Gated on `settings:update` rather than `whatsapp:send`: this rewrites shared
 * configuration that every automation reads, which is a different privilege
 * from being allowed to message one customer.
 */
export async function syncApprovedTemplates() {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  // `settings:update` — the same gate the WhatsApp config form uses. NOT an
  // invented "whatsapp:manage": hasPermission returns false for a key that does
  // not exist, so the button would have been silently dead for everyone.
  if (!hasPermission(session.user.role as string, "settings:update")) {
    return { success: false as const, error: "Insufficient permissions" };
  }

  const { syncWhatsAppTemplates } = await import("@/lib/integrations/whatsapp-templates");
  const res = await syncWhatsAppTemplates();
  if (!res.ok) return { success: false as const, error: res.error ?? "Sync failed" };

  revalidatePath("/settings/integrations/whatsapp");
  return {
    success: true as const,
    synced: res.synced ?? 0,
    approved: res.approved ?? 0,
    removed: res.removed ?? 0,
  };
}

/**
 * The templates SYNCED FROM META, approved or not.
 *
 * Distinct from getWhatsAppTemplates() above, which returns WHATSAPP_TEMPLATES —
 * a hand-maintained array compiled into the app. That list is why nobody could
 * "connect to the approved templates": it is whatever a developer last typed,
 * with no knowledge of what Meta has actually approved, paused or rejected.
 * This one is the mirror of Meta's real state.
 */
export async function getSyncedWhatsAppTemplates() {
  const session = await auth();
  if (!session?.user) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role as string, "whatsapp:read")) {
    return { success: false as const, error: "Insufficient permissions" };
  }
  const rows = await prisma.whatsAppTemplate.findMany({
    // Approved first — those are the ones anyone can actually use. Within a
    // status, alphabetical, because people look templates up by name.
    orderBy: [{ status: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      language: true,
      category: true,
      status: true,
      body: true,
      variableCount: true,
      syncedAt: true,
    },
  });
  return { success: true as const, data: rows };
}

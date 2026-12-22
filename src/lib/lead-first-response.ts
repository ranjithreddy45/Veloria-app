// ============================================================
// Speed-to-Lead — instant automated first-response engine.
//
// On every new lead (driven from the single funnel runLeadIntake in
// lead-pipeline.ts), this:
//   1. round-robin assigns the lead to a sales rep if still unassigned
//      (reuses the existing AssignmentRule ROUND_ROBIN logic),
//   2. fires an instant WhatsApp first-response via the shared sendWhatsApp
//      engine and mirrors it to the unified WhatsAppMessage inbox,
//   3. records a 1:1 LeadFirstResponse audit row with latencyMs so the
//      sub-60-second speed-to-lead metric is measurable.
//
// Plain library (NOT "use server"): callable from runLeadIntake, server
// actions, and cron handlers alike. Fully self-contained, idempotent
// (LeadFirstResponse.leadId is @unique + an explicit guard), and it NEVER
// throws — speed-to-lead is best-effort and must not break lead creation.
// ============================================================

import { CALLER_UNKNOWN_REASON } from "@/lib/crm/caller-type";
import { isPhoneLead, PHONE_LEAD_SOURCE } from "@/lib/crm/call-lead";
import { prisma } from "@/lib/prisma";
import { notify } from "@/lib/notify";
import { sendWhatsApp } from "@/lib/integrations/whatsapp";
import { formatWhatsAppFailure } from "@/lib/whatsapp/failure-reason";
import { evaluateAssignmentRules } from "@/lib/assignment/evaluate";
import { tryRecordLeadChange } from "@/lib/crm/lead-history";
import { buildAiFirstResponse } from "@/lib/ai/first-response-message";
import { plannerSlotToEnum, SLOT_LABEL, type TimeSlotEnum } from "@/lib/sales/slot";
import { slotLikelyFree } from "@/lib/sales/slot-availability-internal";

// Window in which a pre-existing OUTBOUND WhatsApp (e.g. an AutoWelcomeConfig
// message already sent by captureLeadFromExternal) counts as the first
// response — so we don't double-message the same contact.
const RECENT_OUTBOUND_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

/** Why nothing was sent for a lead the WhatsApp AI agent handed over. */
export const ALREADY_CHATTING_REASON = "The AI assistant is already chatting with this customer on WhatsApp.";

interface SpeedToLeadLead {
  id: string;
  contactId: string;
  title?: string | null;
  assignedToId?: string | null;
  source?: string | null;
  eventType?: string | null;
  status?: string | null;
  guestCount?: number | null;
  score?: number | null;
  estimatedValue?: number | string | null;
  area?: string | null;
}

interface RunSpeedToLeadArgs {
  lead: SpeedToLeadLead;
  /** Current assignee if the caller already knows it (skips re-assign). */
  assignedToId?: string | null;
  /**
   * No staff notices (a lead from a call a rep already handled): the lead is
   * still routed and the customer still gets the first response, but the new
   * owner isn't told and a failed send raises no alert.
   */
  quiet?: boolean;
  /**
   * The owner on the lead is the catch-all default owner because nothing
   * routed it at capture. Only then do the rules get a second look here; a
   * lead given to that same person on purpose (by hand, a rule, a rotation)
   * keeps its owner.
   */
  ownerIsFallback?: boolean;
  /** Route the lead but send nothing: nobody has said the caller is a customer, or the AI agent is already chatting to them. */
  holdMessage?: boolean;
}

interface RunSpeedToLeadResult {
  ok: boolean;
  status: "SENT" | "FAILED" | "SKIPPED" | "ALREADY";
  reason?: string;
}

/** First active SUPER_ADMIN/ADMIN — system actor / fallback notify target. */
async function getSystemUserId(): Promise<string> {
  const admin = await prisma.user.findFirst({
    where: { role: { in: ["SUPER_ADMIN", "ADMIN"] }, isActive: true },
    select: { id: true },
  });
  return admin?.id || "";
}

/**
 * Tell the lead's owner, and the admin who watches for a provider outage, that
 * the automatic WhatsApp did not go. Silent for a `quiet` lead (a call a rep
 * already handled).
 */
async function notifyFirstResponseFailed(opts: {
  leadId: string;
  who: string;
  assignedToId: string | null;
  quiet?: boolean;
}): Promise<void> {
  if (opts.quiet) return;
  // The owner must act on it; the admin keeps sight of failures too (a run
  // of these usually means the WhatsApp provider itself is down).
  const admin = await getSystemUserId();
  const targets = Array.from(new Set([opts.assignedToId, admin].filter(Boolean))) as string[];
  for (const target of targets) {
    notify({
      userId: target,
      title: "⚡ Auto first-response failed",
      message: `Couldn't auto-message ${opts.who}. Reach out manually now.`,
      type: "SLA_WARNING",
      actionUrl: `/leads/${opts.leadId}`,
    });
  }
}

/**
 * Run speed-to-lead for one freshly created lead. Self-contained, idempotent,
 * never throws. Returns a small result for diagnostics / retry actions.
 */
export async function runSpeedToLead(
  args: RunSpeedToLeadArgs
): Promise<RunSpeedToLeadResult> {
  const startedAt = Date.now();
  const { lead } = args;

  try {
    // ---- Idempotency guard: one first-response per lead, ever. -----------
    const existing = await prisma.leadFirstResponse.findUnique({
      where: { leadId: lead.id },
      select: { id: true },
    });
    if (existing) {
      return { ok: true, status: "ALREADY" };
    }

    // ---- (1) Round-robin auto-assign if still unassigned. ----------------
    // runLeadIntake passes a lead shape without its owner, so read the current
    // owner from the database rather than treating every lead as unassigned:
    // re-running round-robin on a lead a rep already owns would hand it to a
    // second rep. A lead parked on the catch-all owner (capture found no rule
    // and fell back to the system admin) is still open for routing, as before:
    // the rules get a second look here with the fuller lead shape.
    let assignedToId =
      args.assignedToId ??
      lead.assignedToId ??
      (
        await prisma.lead.findUnique({ where: { id: lead.id }, select: { assignedToId: true } })
      )?.assignedToId ??
      null;
    let assignedViaRuleId: string | null = null;
    const parkedOnFallback = !!assignedToId && !args.assignedToId && args.ownerIsFallback === true;

    if (!assignedToId || parkedOnFallback) {
      const candidate = await evaluateAssignmentRules({
        id: lead.id,
        source: lead.source ?? "",
        eventType: lead.eventType ?? "",
        status: lead.status ?? "",
        guestCount: lead.guestCount ?? 0,
        score: lead.score ?? 0,
        estimatedValue:
          lead.estimatedValue != null ? Number(lead.estimatedValue) : 0,
        area:
          lead.area ??
          (await prisma.lead.findUnique({ where: { id: lead.id }, select: { area: true } }))?.area ??
          "",
      });
      if (candidate && candidate !== assignedToId) {
        const previousOwnerId = assignedToId;
        assignedToId = candidate;
        // Capture which active LEAD rule produced the assignment (audit only).
        try {
          const rule = await prisma.assignmentRule.findFirst({
            where: {
              entityType: "LEAD",
              isActive: true,
              OR: [
                { assignToUserId: candidate },
                { assignToTeam: { has: candidate } },
              ],
            },
            orderBy: { priority: "asc" },
            select: { id: true },
          });
          assignedViaRuleId = rule?.id ?? null;
        } catch {
          assignedViaRuleId = null;
        }
        // Persist the assignment on the lead.
        try {
          await prisma.lead.update({
            where: { id: lead.id },
            data: { assignedToId, assignedAt: new Date() },
          });
          await tryRecordLeadChange(prisma, {
            leadId: lead.id,
            before: { assignedToId: previousOwnerId },
            after: { assignedToId },
            via: "assignment_rule",
          });
          // Tell the new owner (app, email, WhatsApp) without delaying the
          // customer's first response below.
          if (!args.quiet) {
            const { scheduleLeadsAssignedNotify } = await import("@/lib/crm/lead-assigned-notify");
            scheduleLeadsAssignedNotify({ leadIds: [lead.id], assigneeId: assignedToId, assignedById: null, isNew: true });
          }
        } catch (e) {
          console.error("[runSpeedToLead] assign persist failed:", e);
        }
      }
    }

    // ---- (2) Load contact phone / name. ----------------------------------
    const contact = await prisma.contact.findUnique({
      where: { id: lead.contactId },
      select: { firstName: true, phone: true },
    });
    const phone = contact?.phone?.trim() || "";

    if (args.holdMessage) {
      const heldReason = isPhoneLead(String(lead.source ?? PHONE_LEAD_SOURCE)) ? CALLER_UNKNOWN_REASON : ALREADY_CHATTING_REASON;
      await prisma.leadFirstResponse.create({
        data: {
          leadId: lead.id,
          status: "SKIPPED",
          channel: "WHATSAPP",
          failReason: heldReason,
          latencyMs: Date.now() - startedAt,
          assignedToId,
          assignedViaRuleId,
        },
      });
      return { ok: true, status: "SKIPPED", reason: heldReason };
    }

    if (!phone) {
      await prisma.leadFirstResponse.create({
        data: {
          leadId: lead.id,
          status: "SKIPPED",
          channel: "WHATSAPP",
          failReason: "No phone number on contact — needs manual follow-up.",
          latencyMs: Date.now() - startedAt,
          assignedToId,
          assignedViaRuleId,
        },
      });
      return { ok: true, status: "SKIPPED", reason: "no_phone" };
    }

    // ---- Anti-double-send: was an OUTBOUND WhatsApp just sent? ------------
    // captureLeadFromExternal may already have fired an AutoWelcomeConfig
    // welcome. If so, record THAT as the first-response and skip a re-send.
    const recentOutbound = await prisma.whatsAppMessage.findFirst({
      where: {
        contactId: lead.contactId,
        direction: "OUTBOUND",
        sentAt: { gte: new Date(Date.now() - RECENT_OUTBOUND_WINDOW_MS) },
      },
      orderBy: { sentAt: "desc" },
      select: { id: true, whatsappId: true, status: true, sentAt: true, templateName: true },
    });

    if (recentOutbound) {
      await prisma.leadFirstResponse.create({
        data: {
          leadId: lead.id,
          status: recentOutbound.status === "FAILED" ? "FAILED" : "SENT",
          channel: "WHATSAPP",
          // Reused the welcome that capture already sent — not an AI reply.
          // Its real template name when it has one, so the cockpit can tell an
          // approved template from plain text.
          templateName: recentOutbound.templateName || "STATIC_FIRST_RESPONSE",
          sentAt: recentOutbound.sentAt,
          latencyMs: Date.now() - startedAt,
          whatsappMessageId: recentOutbound.whatsappId ?? null,
          assignedToId,
          assignedViaRuleId,
          failReason:
            recentOutbound.status === "FAILED"
              ? "Existing welcome WhatsApp had failed."
              : null,
        },
      });
      if (recentOutbound.status === "FAILED") {
        // The welcome was refused outright (bad number, template not approved,
        // no credit). Now that the welcome always runs first, this is the only
        // place that can tell a person, so tell them as the plain-text path
        // below always has.
        await notifyFirstResponseFailed({
          leadId: lead.id,
          who: (contact?.firstName || lead.title || "a new lead").trim(),
          assignedToId,
          quiet: args.quiet,
        });
        return {
          ok: false,
          status: "FAILED",
          reason: "The welcome WhatsApp was refused by the provider. Call the customer.",
        };
      }
      return { ok: true, status: "SENT", reason: "reused_existing_welcome" };
    }

    // NOTE: what follows is plain text, which WhatsApp delivers only inside the
    // 24 hours after the customer's own last message. The CRM cannot see that
    // window until customer replies are connected (no inbound webhook yet), so
    // it is still attempted for a lead that got no welcome template: a caller
    // who messaged the business number earlier today does receive it.
    // ---- (3) Build the AI first-response (LLM-first, static fallback). ----
    // The SpeedToLeadLead interface only carries a subset, so re-query the
    // lead (best-effort) for the fields that drive a personalised reply.
    let eventType: string | null = lead.eventType ?? null;
    let eventDate: Date | null = null;
    let slotEnum: TimeSlotEnum | null = null;
    let slotIsFree: boolean | null = null;
    try {
      const full = await prisma.lead.findUnique({
        where: { id: lead.id },
        select: {
          eventType: true,
          eventDate: true,
          slot: true,
          preferredVenueId: true,
        },
      });
      if (full) {
        eventType = full.eventType ?? eventType;
        eventDate = full.eventDate ?? null;
        slotEnum = full.slot ? plannerSlotToEnum(full.slot) : null;

        // Resolve the venue: explicit preference, else the single active default.
        let venueId = full.preferredVenueId ?? null;
        if (!venueId) {
          const venues = await prisma.venue.findMany({
            where: { isActive: true },
            select: { id: true },
            take: 2,
          });
          if (venues.length === 1) venueId = venues[0].id;
        }

        // Only claim availability when venue + date + slot all resolve.
        if (venueId && eventDate && slotEnum) {
          try {
            slotIsFree = await slotLikelyFree(venueId, eventDate, slotEnum);
          } catch {
            slotIsFree = null;
          }
        }
      }
    } catch (e) {
      console.error("[runSpeedToLead] AI context re-query failed:", e);
    }

    const ai = await buildAiFirstResponse({
      firstName: contact?.firstName,
      eventType,
      eventDate,
      slotLabel: slotEnum ? SLOT_LABEL[slotEnum] : null,
      slotLikelyFree: slotIsFree,
    });
    const text = ai.text;

    // ---- (3b) Send the instant WhatsApp first-response. ------------------
    const result = await sendWhatsApp({ to: phone, message: text });
    const latencyMs = Date.now() - startedAt;

    // ---- (4) Mirror to the unified WhatsAppMessage inbox. ----------------
    try {
      await prisma.whatsAppMessage.create({
        data: {
          direction: "OUTBOUND",
          content: text,
          status: result.success ? "SENT" : "FAILED",
          whatsappId: result.messageId || null,
          failureReason: result.success ? null : formatWhatsAppFailure(result.error),
          contactId: lead.contactId,
        },
      });
    } catch {
      // Inbox logging must never block the first-response flow.
    }

    // ---- (5) Record the LeadFirstResponse audit row. ---------------------
    await prisma.leadFirstResponse.create({
      data: {
        leadId: lead.id,
        status: result.success ? "SENT" : "FAILED",
        channel: "WHATSAPP",
        templateName:
          ai.method === "LLM" ? "AI_FIRST_RESPONSE" : "STATIC_FIRST_RESPONSE",
        sentAt: result.success ? new Date() : null,
        latencyMs,
        whatsappMessageId: result.messageId || null,
        failReason: result.success ? null : result.error?.slice(0, 500) ?? "Send failed",
        assignedToId,
        assignedViaRuleId,
      },
    });

    if (!result.success) {
      // Surface a failed automated first-response so a human can step in.
      await notifyFirstResponseFailed({
        leadId: lead.id,
        who: (contact?.firstName || lead.title || "a new lead").trim(),
        assignedToId,
        quiet: args.quiet,
      });
      return { ok: false, status: "FAILED", reason: result.error };
    }

    return { ok: true, status: "SENT" };
  } catch (e) {
    console.error("[runSpeedToLead] error:", e);
    // Best-effort: try to record a FAILED row so the cockpit shows it.
    try {
      const exists = await prisma.leadFirstResponse.findUnique({
        where: { leadId: lead.id },
        select: { id: true },
      });
      if (!exists) {
        await prisma.leadFirstResponse.create({
          data: {
            leadId: lead.id,
            status: "FAILED",
            channel: "WHATSAPP",
            failReason: e instanceof Error ? e.message.slice(0, 500) : "Unknown error",
            latencyMs: Date.now() - startedAt,
          },
        });
      }
    } catch {
      // give up quietly
    }
    return { ok: false, status: "FAILED", reason: "exception" };
  }
}

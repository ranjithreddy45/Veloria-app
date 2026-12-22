import { createPushEndpoint } from "../pipeline";
import { PushApiError } from "../errors";
import { ingestPushLead } from "../leads/ingest";
import { findNonCustomer } from "@/lib/crm/non-customer-number";
import { aiChatMode } from "@/lib/front-desk/mode";
import { sendPreview } from "@/lib/front-desk/preview.server";
import { customerAskedForPerson } from "@/lib/front-desk/waiting.server";
import { AI_CHAT_SOURCE, chatNote, parseAiChat, toPushLead, type AiChatPush } from "./schema";

// ============================================================
// POST /api/v1/push/ai-chat: the WhatsApp AI agent (AiSensy) hands a chat to
// the CRM. Same keys, limits and audit as every push; the lead itself is made
// by the /push/leads ingest, so owner, area rules, clock and alerts are the
// normal ones.
//
// Needs a key with leads:create and leads:update, source "whatsapp_ai".
// The answer goes back to a language model that may repeat it to the
// customer, so it says only "saved": no ids, names or statuses.
// AI_CHAT_LEADS_MODE: off (refuses) | preview (email only) | on.
// Docs: docs/whatsapp-front-desk/SPEC.md
// ============================================================

/** One person's enquiry over a few weeks of chatting is one lead. */
const CHAT_WINDOW_HOURS = 30 * 24;
/** Within this long a changed date or event is a correction, not a new enquiry. */
const SAME_CHAT_HOURS = 72;

const saved = (requestId: string, needsPerson: boolean) => ({
  success: true,
  message: needsPerson ? "Saved. The events team has the details." : "Saved.",
  request_id: requestId,
});

export const pushAiChatEndpoint = createPushEndpoint<AiChatPush>({
  endpoint: "/api/v1/push/ai-chat",
  scope: "leads:create",

  parse(body) {
    return parseAiChat(body);
  },

  describe() {
    return { source: AI_CHAT_SOURCE };
  },

  async process(chat, ctx) {
    const mode = aiChatMode();
    if (mode === "off") throw new PushApiError("PUSH_API_DISABLED", "The AI chat link is switched off.");
    if (mode === "preview") {
      const other = await findNonCustomer(chat.phone);
      await sendPreview(`WhatsApp AI lead: ${chat.name ?? "no name given"}`, [
        ["Name", chat.name ?? "Not given"],
        ["WhatsApp number", `ends ${chat.phone.slice(-4)}`],
        ["Event", chat.eventType ?? "Not given"],
        ["Event date", chat.eventDate ?? (chat.eventDateText ? `Not certain: "${chat.eventDateText}"` : "Not given")],
        ["Guests", chat.guestCount ? String(chat.guestCount) : "Not given"],
        ["Note on the lead", chatNote(chat)],
        ["Wants a person", chat.needsPerson ? "Yes: the lead's owner would be alerted" : "No"],
        ...(other ? ([["Would be skipped", `This number is marked as ${other.kind.toLowerCase()}, so no lead`]] as [string, string][]) : []),
      ]);
      return { status: 200, outcome: "duplicate", body: saved(ctx.requestId, chat.needsPerson) };
    }

    const result = await ingestPushLead(
      toPushLead(chat),
      {
        apiKeyId: ctx.apiKey.id,
        lineageId: ctx.apiKey.lineageId,
        scopes: ctx.apiKey.scopes,
        requestId: ctx.requestId,
        dedupWindowHours: CHAT_WINDOW_HOURS,
        maxNewLeadsPerDay: ctx.config.maxNewLeadsPerDay,
      },
      { sameChatHours: SAME_CHAT_HOURS, skipNonCustomers: true, holdCustomerMessages: true },
    );
    if (result.notACustomer) {
      return { status: 200, outcome: "duplicate", resourceType: "Lead", body: saved(ctx.requestId, chat.needsPerson) };
    }

    // Detached: the customer is waiting for the agent's next message, and the
    // 5-minute sweep picks up any alert that did not go out. Never throws.
    if (chat.needsPerson) void customerAskedForPerson(result.leadId, chat.reason);

    return {
      status: result.created ? 201 : 200,
      outcome: result.created ? "created" : result.updatedFields.length > 0 ? "updated" : "duplicate",
      resourceType: "Lead",
      resourceId: result.leadId,
      body: saved(ctx.requestId, chat.needsPerson),
    };
  },

  replay(stored, requestId) {
    return { status: 200, body: { ...stored, request_id: requestId } };
  },
});

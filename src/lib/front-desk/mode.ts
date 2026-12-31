import { emailList } from "@/lib/fix-list/escalation";

// ============================================================
// WhatsApp front desk: four automations, each with its own switch.
//
//   AI_CHAT_LEADS_MODE     the AiSensy AI agent hands its chats to the CRM
//   CUSTOMER_WAITING_MODE  "a customer is waiting for a person" alerts
//   CHAT_WATCH_MODE        reads who is waiting in AiSensy: page, alerts, 7 PM report
//   MISSED_CALL_REPLY_MODE "sorry we missed you" to customers we already know
//
//   off (default)  nothing happens
//   preview        nothing is saved and nobody is messaged; what WOULD have
//                  happened is emailed to WHATSAPP_PREVIEW_TO only
//   on             live
//
// Spec: docs/whatsapp-front-desk/SPEC.md
// ============================================================

export type FrontDeskMode = "off" | "preview" | "on";

export function parseMode(raw: string | undefined | null): FrontDeskMode {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "preview" || v === "on" ? v : "off";
}

export const aiChatMode = () => parseMode(process.env.AI_CHAT_LEADS_MODE);
export const customerWaitingMode = () => parseMode(process.env.CUSTOMER_WAITING_MODE);
export const chatWatchMode = () => parseMode(process.env.CHAT_WATCH_MODE);
export const missedCallReplyMode = () => parseMode(process.env.MISSED_CALL_REPLY_MODE);

/** Who gets previews. Nobody configured = previews are only logged. */
export const previewRecipients = (): string[] => emailList(process.env.WHATSAPP_PREVIEW_TO);

/** Who sees the WhatsApp chats page: the team once it is on, only the owner while it is a preview. */
export function chatWatchVisible(role: string | null | undefined): boolean {
  const mode = chatWatchMode();
  return mode === "on" || (mode === "preview" && role === "SUPER_ADMIN");
}

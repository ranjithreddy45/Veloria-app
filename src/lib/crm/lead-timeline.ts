import type { LeadHistoryVia } from "@/lib/crm/lead-history";

// ============================================================
// One lead's timeline: everything that happened, newest first, with who and
// when. Put together from the records each part of the app already keeps; this
// file only shapes and orders them. Pure.
// ============================================================

export type TimelineKind = "created" | "call" | "whatsapp" | "email" | "note" | "status" | "owner" | "visit" | "quote" | "other";

export interface TimelineEvent {
  id: string;
  kind: TimelineKind;
  at: Date;
  title: string;
  detail?: string | null;
  /** Who did it. Null = the system or the customer (the title says which). */
  who: string | null;
}

/** Status and owner changes are kept with full detail from this day (India time). */
export const HISTORY_SINCE_LABEL = "18 Dec 2026";

/** Said after a status or owner change that did not come from the lead itself. */
const VIA_WORDS: Partial<Record<LeadHistoryVia, string>> = {
  whatsapp_inbox: "from the WhatsApp inbox",
  quotation: "from a quotation",
  convert_to_deal: "when converted to a deal",
  bulk: "with a bulk change",
  pipeline: "from the pipeline",
  deal_booking: "when the deal became a booking",
  caller_type: "from “Who was this call?”",
  caller_type_undo: "from “Who was this call?”, undone",
  import: "by import",
  meta_sheet_import: "by import",
  macro: "by a macro",
  automation: "by an automation",
  assignment_rule: "by the assignment rules",
  capture: "when the enquiry came in",
  web_form: "when the enquiry came in",
  landing_form: "from the area on the form",
  whatsapp_reply: "when the customer wrote in",
  stranded_leads: "moved from someone who left",
  assistant: "by Veloria AI",
};

export function viaWords(via: string): string | null {
  return VIA_WORDS[via as LeadHistoryVia] ?? null;
}

/** "2 min 5 s", "48 s". */
export function talkTime(seconds: number): string | null {
  if (seconds <= 0) return null;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min${s ? ` ${s} s` : ""}` : `${s} s`;
}

/**
 * Some senders save a WhatsApp message twice: once as the message, once in the
 * contact log. The log copy is dropped when the message itself is within two
 * minutes of it.
 */
export function dropLoggedCopies<T extends { at: Date }>(logged: readonly T[], messages: readonly Date[]): T[] {
  const left = messages.map((d) => d.getTime());
  return logged.filter((l) => {
    const i = left.findIndex((t) => Math.abs(t - l.at.getTime()) <= 120_000);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/** Old status changes kept only "changed": dropped when the full record covers the same moment. */
export function withoutRecorded<T extends { at: Date }>(old: readonly T[], recorded: readonly Date[]): T[] {
  return old.filter((o) => !recorded.some((r) => Math.abs(r.getTime() - o.at.getTime()) <= 10_000));
}

export function newestFirst(events: readonly TimelineEvent[]): TimelineEvent[] {
  return [...events].sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));
}

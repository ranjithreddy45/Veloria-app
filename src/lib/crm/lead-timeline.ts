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
 * contact log. The log copy is dropped when the message itself went the same way
 * within two minutes of it.
 */
export function dropLoggedCopies<T extends { at: Date; direction: string }>(logged: readonly T[], messages: readonly { at: Date; direction: string }[]): T[] {
  const left = [...messages];
  return logged.filter((l) => {
    const i = left.findIndex((m) => m.direction === l.direction && Math.abs(m.at.getTime() - l.at.getTime()) <= 120_000);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/** Old status changes kept only "changed": dropped when the full record covers the same moment. */
export function withoutRecorded<T extends { at: Date }>(old: readonly T[], recorded: readonly Date[]): T[] {
  return old.filter((o) => !recorded.some((r) => Math.abs(r.getTime() - o.at.getTime()) <= 10_000));
}

const VISIT_WORDS: Record<string, string> = {
  REQUESTED: "Site visit asked for again",
  CONFIRMED: "Site visit confirmed",
  COMPLETED: "Site visit done",
  CANCELLED: "Site visit cancelled",
  NO_SHOW: "Site visit: customer did not come",
  RESCHEDULED: "Site visit moved",
};

export interface VisitRecord {
  id: string;
  status: string;
  createdAt: Date;
  confirmedAt: Date | null;
  completedAt: Date | null;
  updatedAt: Date;
}

/**
 * A visit keeps only its status now, so each step comes from the staff log, at
 * the time and by the person it happened. A step nobody logged (the customer
 * cancelled, or the app closed it) is added from the visit itself, with no name.
 */
export function visitEvents(
  v: VisitRecord,
  detail: string,
  bookedBy: string | null,
  steps: readonly { id: string; at: Date; status: string; who: string | null }[],
): TimelineEvent[] {
  const out: TimelineEvent[] = [
    { id: v.id, kind: "visit", at: v.createdAt, title: "Site visit booked", detail, who: bookedBy },
    ...steps.map((s): TimelineEvent => ({ id: s.id, kind: "visit", at: s.at, title: VISIT_WORDS[s.status] ?? "Site visit changed", who: s.who })),
  ];
  if (v.status !== "REQUESTED" && !steps.some((s) => s.status === v.status)) {
    const at = (v.status === "COMPLETED" ? v.completedAt : v.status === "CONFIRMED" ? v.confirmedAt : null) ?? v.updatedAt;
    out.push({ id: `${v.id}-now`, kind: "visit", at, title: VISIT_WORDS[v.status] ?? "Site visit changed", who: null });
  }
  return out;
}

export function newestFirst(events: readonly TimelineEvent[]): TimelineEvent[] {
  return [...events].sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));
}

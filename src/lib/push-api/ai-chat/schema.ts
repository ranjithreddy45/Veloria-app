import { EVENT_TYPES } from "@/lib/constants";
import { parseGuestBand } from "@/lib/crm/guest-band";
import { parseEventDate } from "@/lib/meta/field-map";
import { istDateKeyOf } from "@/lib/crm/follow-up-time";
import { isValidIsoDate, leadSourceFor, normalizePushPhone, type PushLead } from "../leads/schema";

// ============================================================
// POST /api/v1/push/ai-chat: what the WhatsApp AI agent sends.
//
// The sender is a language model filling in blanks, not a program: a date
// arrives as "12th December", guests as "around 300", and a value it does not
// have as "not provided". /push/leads rightly refuses all of those, and a
// refused lead here is a lost customer. So the only thing that can be refused
// is the phone number. Anything else we cannot read for certain is left blank
// on the lead and kept, in the customer's own words, in its notes.
// ============================================================

export const AI_CHAT_SOURCE = "whatsapp_ai";

export const AI_CHAT_FIELDS = [
  "phone",
  "name",
  "event_type",
  "event_date",
  "guests",
  "area",
  "venue",
  "visit_day",
  "summary",
  "needs_person",
  "reason",
] as const;

export interface AiChatPush {
  phone: string;
  name?: string;
  eventType?: string;
  /** Only when it is certain. */
  eventDate?: string;
  eventDateText?: string;
  guestCount?: number;
  guestsText?: string;
  area?: string;
  venue?: string;
  visitDay?: string;
  summary?: string;
  needsPerson: boolean;
  reason?: string;
}

const CONTROL_CHARS = new RegExp("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]", "g");
/** What a model writes when it has no answer, and a variable nobody filled in. */
const NO_ANSWER =
  /^(n\/?a|nil|none|null|undefined|unknown|not (yet )?(provided|given|specified|mentioned|shared|known|available|sure|decided|confirmed)|unspecified|tbd|to be decided|-+|\.+|\?+|\$\w+|\{\{.*\}\}|\[.*\]|<.*>)$/i;

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== "string" && typeof v !== "number") return undefined;
  const t = String(v).replace(CONTROL_CHARS, "").trim();
  if (!t || NO_ANSWER.test(t)) return undefined;
  const chars = Array.from(t);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : t;
}

export function yes(v: unknown): boolean {
  if (v === true || v === 1) return true;
  return typeof v === "string" && /^(true|yes|y|1)$/i.test(v.trim());
}

/** Our event type when the words clearly name one, else the customer's words. */
export function eventTypeOf(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const v = raw.toLowerCase().replace(/\s+/g, " ").trim();
  const exact = EVENT_TYPES.find((t) => t.toLowerCase() === v);
  if (exact) return exact;
  // "birthday" → "Birthday Party", "wedding ceremony" → "Wedding".
  const near = EVENT_TYPES.filter((t) => t !== "Other" && (t.toLowerCase().startsWith(`${v} `) || v.startsWith(`${t.toLowerCase()} `)));
  return near.length === 1 ? near[0] : raw;
}

/** YYYY-MM-DD when the day is certain and not in the past, else undefined. */
export function eventDateOf(raw: string | undefined, now: Date): string | undefined {
  if (!raw) return undefined;
  const v = raw
    .replace(/(\d)(st|nd|rd|th)\b/gi, "$1")
    .replace(/\bof\b/gi, " ")
    .replace(/^(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?\b,?/i, " ")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let key: string | undefined;
  const dmy = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    // Day first, as India writes it.
    key = `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
  } else if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    key = v.slice(0, 10);
  } else {
    // Check the day before letting Date roll "31 Feb" into March.
    const d = parseEventDate(v, now);
    const day = v.match(/\b(\d{1,2})\b(?!\d)/);
    if (d && day && Number(day[1]) === d.getUTCDate()) key = d.toISOString().slice(0, 10);
  }
  if (!key || !isValidIsoDate(key)) return undefined;
  // A past date is a wrong year far more often than a real event.
  return key >= istDateKeyOf(now) ? key : undefined;
}

export function parseAiChat(
  body: Record<string, unknown>,
  now: Date = new Date(),
): { ok: true; value: AiChatPush } | { ok: false; fields: Record<string, string> } {
  const rawPhone = text(body.phone, 40);
  // AiSensy puts 91 before $MobileNumber even when it already has it: 91 91 98765 43210.
  const phone = rawPhone ? normalizePushPhone(rawPhone.replace(/^\+?91(?=91[6-9]\d{9}$)/, "")) : null;
  if (!phone) return { ok: false, fields: { phone: "A WhatsApp number with its country code is required" } };

  const eventDateText = text(body.event_date, 100);
  const guestsText = text(body.guests, 60);
  const needsPerson = yes(body.needs_person);
  return {
    ok: true,
    value: {
      phone,
      name: text(body.name, 200),
      eventType: eventTypeOf(text(body.event_type, 100)),
      eventDate: eventDateOf(eventDateText, now),
      eventDateText,
      guestCount: parseGuestBand(guestsText)?.count ?? undefined,
      guestsText,
      area: text(body.area, 200),
      venue: text(body.venue, 200),
      visitDay: text(body.visit_day, 100),
      summary: text(body.summary, 2000),
      needsPerson,
      reason: needsPerson ? text(body.reason, 300) : undefined,
    },
  };
}

/** The lead's note: everything the customer said, in their words. */
export function chatNote(v: AiChatPush): string {
  return [
    "WhatsApp chat with the AI assistant.",
    v.eventDateText && !v.eventDate ? `Event date, as they said it: ${v.eventDateText}` : null,
    v.guestsText && String(v.guestCount ?? "") !== v.guestsText ? `Guests, as they said it: ${v.guestsText}` : null,
    v.area ? `Area: ${v.area}` : null,
    v.venue ? `Hall asked about: ${v.venue}` : null,
    v.visitDay ? `Wants to visit: ${v.visitDay}` : null,
    v.needsPerson ? `Asked for a person${v.reason ? `: ${v.reason}` : "."}` : null,
    v.summary ? `Summary: ${v.summary}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The same shape /push/leads works with, so every lead rule is shared. */
export function toPushLead(v: AiChatPush): PushLead {
  return {
    source: AI_CHAT_SOURCE,
    leadSource: leadSourceFor(AI_CHAT_SOURCE),
    name: v.name,
    phone: v.phone,
    eventType: v.eventType,
    eventDate: v.eventDate,
    guestCount: v.guestCount,
    venue: v.venue ?? v.area,
    message: chatNote(v),
    // consent stays unset: the customer is already chatting, so no welcome.
    touch: { medium: "whatsapp", campaign: "ai_agent" },
  };
}

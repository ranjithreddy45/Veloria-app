import { callOutcomeReachedCustomer } from "@/lib/crm/call-outcome";
import { DEFAULT_FOLLOW_UP_TIME, formatIstTime, istAt, istClock, istDateKeyOf, parseSlot } from "@/lib/crm/follow-up-time";
import { canonicalPhone } from "@/lib/phone";

// ============================================================
// The short form after a call: what happened, and what is next.
// Pure: shared by the form and the server action behind it.
// ============================================================

/**
 * The status a call moves a lead to, or null when it stays as it is. Only the
 * early statuses move; a call never drags a Qualified lead back.
 */
export function statusAfterCall(status: string, outcome: string): "CONTACTED" | "NOT_CONNECTED" | null {
  if (callOutcomeReachedCustomer(outcome)) {
    return ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED"].includes(status) ? "CONTACTED" : null;
  }
  return status === "NEW" ? "NOT_CONNECTED" : null;
}

const HALF_HOUR_MS = 30 * 60 * 1000;
/** Nobody should be promised a call after this hour (India time). */
const LAST_CALL_HOUR = 20;

export interface NextStepChoice {
  label: string;
  at: Date;
}

/** One-tap answers to "when next?", in India time. */
export function nextStepChoices(now: Date): NextStepChoice[] {
  const slot = parseSlot(DEFAULT_FOLLOW_UP_TIME)!;
  const day = (offset: number) => istAt(istDateKeyOf(now, offset), slot.hour, slot.minute);
  const soon = new Date(Math.ceil((now.getTime() + 4 * HALF_HOUR_MS) / HALF_HOUR_MS) * HALF_HOUR_MS);
  const soonFits = istDateKeyOf(soon) === istDateKeyOf(now) && istClock(soon).hour >= 9 && istClock(soon).hour < LAST_CALL_HOUR;
  const time = formatIstTime(day(1));
  return [
    ...(soonFits ? [{ label: `Today, ${formatIstTime(soon)}`, at: soon }] : []),
    { label: `Tomorrow, ${time}`, at: day(1) },
    { label: `In 2 days, ${time}`, at: day(2) },
    { label: `In a week, ${time}`, at: day(7) },
  ];
}

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const TWO_YEARS_MS = 2 * 366 * 24 * 60 * 60 * 1000;

/** A next step must be a real time that is still to come. Returns what is wrong, or null. */
export function nextStepError(at: Date, now: Date): string | null {
  if (Number.isNaN(at.getTime())) return "Pick when to follow up.";
  if (at.getTime() < now.getTime() - FIVE_MINUTES_MS) return "That time has already passed. Pick a later one.";
  if (at.getTime() > now.getTime() + TWO_YEARS_MS) return "That date is too far away. Pick an earlier one.";
  return null;
}

/**
 * Link that opens WhatsApp on the caller's own phone. Null for a number without
 * a known country, or one that can't be a mobile. A Bengaluru landline (080...)
 * looks the same as a mobile starting 80, so there WhatsApp itself says no.
 */
export function whatsAppLink(phone: string | null | undefined): string | null {
  const full = canonicalPhone(phone ?? "");
  if (!/^\+\d{8,15}$/.test(full)) return null;
  if (full.startsWith("+91") && !/^\+91[6-9]\d{9}$/.test(full)) return null;
  return `https://wa.me/${full.slice(1)}`;
}

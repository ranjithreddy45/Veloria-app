import { istDayKey } from "@/lib/crm/ist-month";

// ============================================================
// Which day did a Won lead really close? Pure.
// ------------------------------------------------------------
// Owner, 28 Dec 2026: a lead that closed in November but was only marked Won in
// December is a November win. Lead.wonAt is the moment someone pressed Won, so
// it cannot answer that. In order:
//   1. the day a person entered (Lead.closedOn);
//   2. the lead's first payment (owner, 21 Dec 2026: closed = first payment);
//   3. the day it was marked Won.
// 2 and 3 are never later than the event: an old booking entered or paid late
// closed on or before its event day.
//
// Lead.wonAt itself never changes: it is the conversion time sent to Google
// Ads, and a new time there would count the same booking twice.
// ============================================================

/** How the day is known: entered by a person, first payment, the event day, or the day it was marked Won. */
export type ClosedFrom = "entered" | "payment" | "event" | "marked";

export interface ClosedDay {
  at: Date;
  from: ClosedFrom;
}

export interface ClosedFacts {
  closedOn: Date | null;
  firstPaidAt: Date | null;
  wonAt: Date | null;
  eventDate: Date | null;
}

const NOON_IST_MS = (12 * 60 - 330) * 60_000;

/** 12 noon India time on a "YYYY-MM-DD" day: the same calendar day in India and in UTC. */
export function noonOf(dayKey: string): Date {
  return new Date(Date.parse(`${dayKey}T00:00:00Z`) + NOON_IST_MS);
}

/** Null = marked Won before won dates were kept, and nothing else says when. */
export function closedDay(f: ClosedFacts): ClosedDay | null {
  if (f.closedOn) return { at: f.closedOn, from: "entered" };
  const known: ClosedDay | null = f.firstPaidAt ? { at: f.firstPaidAt, from: "payment" } : f.wonAt ? { at: f.wonAt, from: "marked" } : null;
  if (!known || !f.eventDate) return known;
  const event = istDayKey(f.eventDate);
  return event < istDayKey(known.at) ? { at: noonOf(event), from: "event" } : known;
}

/** What to show beside the day, in plain words. */
export const CLOSED_FROM_LABEL: Record<ClosedFrom, string> = {
  entered: "entered by hand",
  payment: "first payment",
  event: "event day, the real day is not recorded",
  marked: "day it was marked Won",
};

const EARLIEST_DAY = "2020-01-01";

/** Check the day a person entered. `closedOn` null = go back to the automatic day. */
export function readClosedOn(value: unknown, eventDate: Date | null, now: Date): { ok: true; closedOn: Date | null } | { ok: false; error: string } {
  if (value === null || value === undefined || value === "") return { ok: true, closedOn: null };
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false, error: "Enter the closing day as a full date." };
  const day = noonOf(value);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) return { ok: false, error: "Enter the closing day as a full date." };
  if (value > istDayKey(now)) return { ok: false, error: "The closing day can't be in the future." };
  if (value < EARLIEST_DAY) return { ok: false, error: "That closing day is too far back. Check the year." };
  if (eventDate && value > istDayKey(eventDate)) return { ok: false, error: "The closing day can't be after the event." };
  return { ok: true, closedOn: noonOf(value) };
}

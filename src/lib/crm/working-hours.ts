import { istAt, istClock, istDateKeyOf } from "@/lib/crm/follow-up-time";

// ============================================================
// The sales team's working day, and how fast a new lead is called.
// ------------------------------------------------------------
// Owner, 19 Dec 2026: 10:30 AM to 7:30 PM India time, every day of the week,
// and one target of 5 minutes for the timer on the Leads page, the alerts, the
// points and the KRA response score. They all read this file.
// ============================================================

const OPEN = { hour: 10, minute: 30 } as const;
const CLOSE = { hour: 19, minute: 30 } as const;

/** A new lead should be called within this many working minutes. */
export const FIRST_CALL_MINUTES = 5;

const MIN_MS = 60 * 1000;

/**
 * `from` plus working minutes. A lead that arrives at 11 PM is due a few
 * minutes after the office opens, not in the middle of the night.
 */
export function addWorkingMinutes(from: Date, minutes: number): Date {
  const opens = (dayOffset: number) => istAt(istDateKeyOf(from, dayOffset), OPEN.hour, OPEN.minute);
  const { hour, minute } = istClock(from);
  const clock = hour * 60 + minute;
  let day = clock >= CLOSE.hour * 60 + CLOSE.minute ? 1 : 0;
  let at = day === 1 || clock < OPEN.hour * 60 + OPEN.minute ? opens(day) : from;

  let left = minutes * MIN_MS;
  for (;;) {
    const room = istAt(istDateKeyOf(at), CLOSE.hour, CLOSE.minute).getTime() - at.getTime();
    if (left <= room) return new Date(at.getTime() + left);
    left -= room;
    at = opens(++day);
  }
}

/** When a lead that arrived at `from` should have had its first call. */
export function firstCallDue(from: Date): Date {
  return addWorkingMinutes(from, FIRST_CALL_MINUTES);
}

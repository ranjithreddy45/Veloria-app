import { istDateKeyOf } from "@/lib/crm/follow-up-time";

// ============================================================
// The Leads page as an agenda: every open lead that has a next step, on the
// India day that step is due.
// ------------------------------------------------------------
// It reads the same answer the list reads (lead-queue.ts: `action.dueAt`), so
// a lead is never due at one time in the list and another in the agenda. A new
// lead nobody has called sits on the day its first call was due.
//
// Two kinds of lead have no place on a day, and the agenda must not hide them:
// open leads with nothing planned, and steps that fell due before the strip
// begins. Both are counted, and the screen links to them.
// Pure and safe in the browser.
// ============================================================

/** Days in the strip above the agenda. */
export const AGENDA_STRIP_DAYS = 7;
/** Where the chosen day sits when the strip is not pinned: three days back, three ahead. */
const DAYS_BEFORE = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/** yyyy-mm-dd, `n` days on. Calendar days, so a month end or leap day is right. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** "Sat" and "19" for a day key, the same in every time zone. */
export function dayParts(day: string): { weekday: string; date: string; month: string } {
  const d = new Date(`${day}T00:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", ...o }).format(d);
  return { weekday: part({ weekday: "short" }), date: part({ day: "numeric" }), month: part({ month: "short", year: "numeric" }) };
}

export interface AgendaInput {
  /** ISO time the lead's next step is due; null when nothing is planned. */
  dueAt: string | null;
  /** Won or lost. */
  closed: boolean;
}

export interface AgendaStrip {
  /** The day shown. */
  day: string;
  today: string;
  /** The first day of the strip. */
  from: string;
  days: { day: string; count: number }[];
  /** Open leads with nothing planned next. */
  noStep: number;
  /** Steps due before the strip's first day. */
  earlier: number;
  /** Steps due after its last day. */
  later: number;
}

/** The India day a lead's next step falls on, or null (closed, or nothing planned). */
export function agendaDay(l: AgendaInput): string | null {
  if (l.closed || !l.dueAt) return null;
  return istDateKeyOf(new Date(l.dueAt));
}

/**
 * The strip for the day asked for. `from` pins the strip (so picking a day in
 * it doesn't make the days jump); it is ignored when the day falls outside it.
 */
export function agendaStrip(leads: AgendaInput[], asked: { day: string | null; from: string | null }, now: Date): AgendaStrip {
  const today = istDateKeyOf(now);
  const day = asked.day ?? today;
  const pinned = asked.from !== null && daysBetween(asked.from, day) >= 0 && daysBetween(asked.from, day) < AGENDA_STRIP_DAYS;
  const from = pinned ? asked.from! : addDays(day, -DAYS_BEFORE);
  const to = addDays(from, AGENDA_STRIP_DAYS - 1);

  const counts = new Map<string, number>();
  let noStep = 0;
  let earlier = 0;
  let later = 0;
  for (const l of leads) {
    if (l.closed) continue;
    const d = agendaDay(l);
    if (!d) noStep += 1;
    else if (d < from) earlier += 1;
    else if (d > to) later += 1;
    else counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const days = Array.from({ length: AGENDA_STRIP_DAYS }, (_, i) => {
    const d = addDays(from, i);
    return { day: d, count: counts.get(d) ?? 0 };
  });
  return { day, today, from, days, noStep, earlier, later };
}

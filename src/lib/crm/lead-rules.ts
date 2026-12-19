import { istAt, istDateKeyOf } from "@/lib/crm/follow-up-time";

// ============================================================
// The two flags on a lead, and the numbers managers can change behind them.
// ------------------------------------------------------------
//   Stale     nobody has called, noted or messaged for too long: hours for a
//             lead still at New, days for any other open lead.
//   Good fit  a real event date (today or later) and enough guests, with the
//             property's own guest number where a manager set one.
//
// "Good fit" is deliberately not called Qualified: Status = Qualified is the
// sales stage, and that word also names the Google ad quality. This flag blocks
// nothing and is never sent to Google; the 50-guest rule for moving a lead to
// Status = Qualified lives in marketing/lead-status-rules.ts and is unchanged.
//
// Display only. Pure and safe in the browser.
// ============================================================

export interface LeadRuleSet {
  staleNewHours: number;
  staleOpenDays: number;
  minGuests: number;
  /** Venue id → guests needed there, where it differs. */
  byVenue: Record<string, number>;
}

/** Used until a manager changes them (same numbers as the LeadRules table defaults). */
export const DEFAULT_LEAD_RULES: LeadRuleSet = { staleNewHours: 24, staleOpenDays: 7, minGuests: 50, byVenue: {} };

const HOUR_MS = 60 * 60 * 1000;

export interface FlagInput {
  status: string;
  createdAt: Date;
  lastTouchedAt: Date | null;
  lastContactAt: Date | null;
  eventDate?: Date | null;
  guestCount?: number | null;
  venueId?: string | null;
}

const isClosed = (status: string) => status === "WON" || status === "LOST";

/** When this lead last had any attention, if that is too long ago. Null = not stale. */
export function staleSince(l: FlagInput, rules: LeadRuleSet, now: Date): Date | null {
  if (isClosed(l.status)) return null;
  const last = new Date(Math.max(l.createdAt.getTime(), l.lastTouchedAt?.getTime() ?? 0, l.lastContactAt?.getTime() ?? 0));
  const limit = l.status === "NEW" ? rules.staleNewHours * HOUR_MS : rules.staleOpenDays * 24 * HOUR_MS;
  return now.getTime() - last.getTime() > limit ? last : null;
}

export function guestsNeeded(rules: LeadRuleSet, venueId: string | null | undefined): number {
  return (venueId ? rules.byVenue[venueId] : undefined) ?? rules.minGuests;
}

export function isGoodFit(l: FlagInput, rules: LeadRuleSet, now: Date): boolean {
  if (isClosed(l.status) || !l.eventDate || !l.guestCount) return false;
  // Event dates are India calendar days: an event later today still counts.
  return l.eventDate >= istAt(istDateKeyOf(now), 0) && l.guestCount >= guestsNeeded(rules, l.venueId);
}

/** What is wrong with the numbers a manager typed, or null. */
export function leadRulesError(r: LeadRuleSet): string | null {
  const whole = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max;
  if (!whole(r.staleNewHours, 720)) return "Hours for a new lead must be a whole number from 1 to 720.";
  if (!whole(r.staleOpenDays, 365)) return "Days for an open lead must be a whole number from 1 to 365.";
  if (!whole(r.minGuests, 10_000)) return "Guests must be a whole number from 1 to 10,000.";
  if (Object.values(r.byVenue).some((n) => !whole(n, 10_000))) return "Each property's guests must be a whole number from 1 to 10,000.";
  return null;
}

/** Nothing was changed. The order of the properties does not matter. */
export function sameRules(a: LeadRuleSet, b: LeadRuleSet): boolean {
  const ids = Object.keys(a.byVenue);
  return (
    a.staleNewHours === b.staleNewHours &&
    a.staleOpenDays === b.staleOpenDays &&
    a.minGuests === b.minGuests &&
    ids.length === Object.keys(b.byVenue).length &&
    ids.every((id) => a.byVenue[id] === b.byVenue[id])
  );
}

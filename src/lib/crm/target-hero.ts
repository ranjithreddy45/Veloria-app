// ============================================================
// The dashboard's target card (owner's Targets design, 2 Jan 2027): one month,
// seen for the company, for one salesperson or for one venue. Pure.
// ------------------------------------------------------------
// Company and salesperson: the margin target once a manager has typed one
// (owner, 19 Dec 2026: margin, not revenue), the sales target until then.
// Margin counts only the bookings whose every cost is known, so the card always
// says how many those are; a missing cost is never read as profit.
// Venue: two goals, bookings won and their value. A level needs both.
// ============================================================

export type HeroScope = "company" | "person" | "venue";
export type GoalKind = "margin" | "sales" | "deals" | "revenue";

export interface Goal {
  kind: GoalKind;
  achieved: number;
  target: number;
}

/** The month of the company or of one salesperson. */
export interface HeroSide {
  sales: { achieved: number; target: number };
  /** `target` null = no margin target typed. */
  margin: { achieved: number; target: number | null };
  /** Bookings closed this month, and how many of them have every cost. */
  closed: number;
  costed: number;
}

export interface HeroPerson extends HeroSide {
  id: string;
  name: string;
  image: string | null;
}

export interface HeroVenue {
  id: string;
  name: string;
  /** The venue's Customer Relationship Manager. */
  crm: string | null;
  deals: { achieved: number; target: number };
  revenue: { achieved: number; target: number };
}

export interface HeroRank {
  id: string;
  name: string;
  image: string | null;
  share: number;
  /** Amounts; null for someone who may see only the share. */
  sub: { achieved: number; target: number } | null;
}

export interface TargetHeroData {
  month: string;
  daysLeft: number;
  /** Sees every salesperson; otherwise only themselves is in `people`. */
  manager: boolean;
  viewerId: string;
  mayEdit: boolean;
  mayEditVenues: boolean;
  company: HeroSide;
  people: HeroPerson[];
  venues: HeroVenue[];
  ranks: { kind: "margin" | "sales"; rows: HeroRank[] };
}

export const LEVELS = [1, 2, 3, 4] as const;

/** Margin when it has a target, else sales. */
export function sideGoal(s: HeroSide): Goal {
  return s.margin.target !== null && s.margin.target > 0 ? { kind: "margin", achieved: s.margin.achieved, target: s.margin.target } : { kind: "sales", ...s.sales };
}

/** A goal set to 0 is no goal. */
export function venueGoals(v: HeroVenue): Goal[] {
  const goals: Goal[] = [
    { kind: "deals", ...v.deals },
    { kind: "revenue", ...v.revenue },
  ];
  return goals.filter((g) => g.target > 0);
}

/** How far along: the goal furthest behind decides. Never below 0 (a booking can lose money). */
export function shareOf(goals: readonly Goal[]): number {
  return goals.length === 0 ? 0 : Math.max(0, Math.min(...goals.map((g) => g.achieved / g.target)));
}

/** What a goal asks for at a level: a quarter of the target each; a part booking is a whole one. */
export function levelGoal(g: Goal, level: number): number {
  const part = (g.target * level) / 4;
  return g.kind === "deals" ? Math.ceil(part) : part;
}

/** Levels reached, 0 to 4: every goal has to be there. */
export function levelsReached(goals: readonly Goal[]): number {
  return goals.length === 0 ? 0 : LEVELS.filter((l) => goals.every((g) => g.achieved >= levelGoal(g, l))).length;
}

/** The percent to print. A near miss stays below its next level: 74.8% is 74, not 75. */
export function heroPercent(share: number): number {
  const s = Math.max(0, share);
  return s >= 1 ? Math.floor(s * 100) : Math.min(Math.round(s * 100), Math.floor(s * 4) * 25 + 24);
}

export const leftOf = (g: Goal, level = 4): number => Math.max(0, levelGoal(g, level) - g.achieved);

/** A few bookings say nothing about the usual size of one (the same rule as target-plan). */
const ENOUGH = 5;

/** Bookings that would close the gap at this month's average; null when there are too few to tell. */
export function bookingsNeeded(goal: Goal, s: Pick<HeroSide, "closed" | "costed">): number | null {
  const left = leftOf(goal);
  const count = goal.kind === "margin" ? s.costed : s.closed;
  if (left === 0 || count < ENOUGH || goal.achieved <= 0) return null;
  return Math.ceil(left / (goal.achieved / count));
}

/** Furthest along first; people level on share keep the order of their names. */
export function rankShares<T extends { share: number; name: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));
}

/** Someone's place in the standings; level shares share a place. Null = nothing towards their target yet, so no place to hold. */
export function placeOf(share: number, rows: readonly { share: number }[]): number | null {
  return share > 0 ? 1 + rows.filter((r) => r.share > share).length : null;
}

/** What the saved view may open: a person or venue that is gone falls back to the first. */
export function pickView(data: TargetHeroData, saved: { scope?: unknown; person?: unknown; venue?: unknown } | null): { scope: HeroScope; person: HeroPerson | null; venue: HeroVenue | null } {
  const mine = data.people.find((p) => p.id === data.viewerId) ?? null;
  const person = data.people.find((p) => p.id === saved?.person) ?? mine ?? data.people[0] ?? null;
  const venue = data.venues.find((v) => v.id === saved?.venue) ?? data.venues.find((v) => venueGoals(v).length > 0) ?? data.venues[0] ?? null;
  const first: HeroScope = !data.manager && mine ? "person" : "company";
  const wanted = saved?.scope === "company" || saved?.scope === "person" || saved?.scope === "venue" ? saved.scope : first;
  const scope = (wanted === "person" && !person) || (wanted === "venue" && !venue) ? "company" : wanted;
  return { scope, person, venue };
}

/** A quotation the plan can tick. */
export interface PlanQuote {
  leadId: string;
  name: string;
  owner: string | null;
  /** Without GST. */
  value: number;
  /** What it would earn; null = a cost on it is missing. */
  margin: number | null;
}

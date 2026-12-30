// ============================================================
// The Sales sprint's other tabs (owner's design, 30 Dec 2026): personal bests
// and the month's contests. Pure: both only reshape figures the app already
// counts (the month against target, closures by week, the Velos ledger).
// Nothing here awards points, pay or a prize.
// ============================================================

/** The tabs, in the design's order. */
export const SPRINT_TABS = [
  { href: "/sales/sprint", title: "Sales sprint", icon: "Zap" },
  { href: "/sales/sprint/bests", title: "Personal bests", icon: "Medal" },
  { href: "/sales/sprint/competitions", title: "Competitions", icon: "Trophy" },
  { href: "/sales/sprint/rewards", title: "Reward store", icon: "Gift" },
  { href: "/sales/sprint/coach", title: "Sales coach", icon: "Sparkles" },
  { href: "/sales/sprint/earn", title: "Earn Velos", icon: "Gem" },
] as const;

export interface Best {
  /** This period so far. */
  now: number;
  /** The best earlier period on record; null = nothing before to beat. */
  best: number | null;
  /** What is left to pass the best (always more than it, never equal). Null with no best. */
  toBeat: number | null;
  /** The record is already passed. */
  beaten: boolean;
}

/**
 * This period against the person's own best earlier one. `step` is the
 * smallest amount that counts as "more": 1 for bookings and Velos, 1 rupee
 * for money. Equalling a record does not beat it.
 */
export function bestOf(now: number, earlier: readonly number[], step = 1): Best {
  const past = earlier.filter((n) => n > 0);
  if (past.length === 0) return { now, best: null, toBeat: null, beaten: false };
  const best = Math.max(...past);
  const beaten = now > best;
  return { now, best, toBeat: beaten ? 0 : best - now + step, beaten };
}

export interface Standing {
  id: string;
  name: string;
  value: number;
}

export interface Contest {
  key: string;
  title: string;
  /** "Monthly" | "Weekly" */
  period: string;
  rule: string;
  /** Everyone with something to show, best first. Ties share a place. */
  table: (Standing & { place: number; text: string })[];
  /** The viewer's own line; null = not in it (yet). */
  you: { place: number; text: string } | null;
}

/** Ranks best first; equal values share a place (1, 1, 3). Zero and below are left out. */
export function rankStandings(rows: readonly Standing[]): (Standing & { place: number })[] {
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  return sorted.map((r) => ({ ...r, place: sorted.findIndex((x) => x.value === r.value) + 1 }));
}

/** One contest from its standings. `text` words a value ("93%", "3 bookings"). */
export function contestOf(def: Pick<Contest, "key" | "title" | "period" | "rule">, rows: readonly Standing[], viewerId: string, text: (value: number) => string): Contest {
  const table = rankStandings(rows).map((r) => ({ ...r, text: text(r.value) }));
  const mine = table.find((r) => r.id === viewerId);
  return { ...def, table, you: mine ? { place: mine.place, text: mine.text } : null };
}

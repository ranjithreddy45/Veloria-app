import type { Racer } from "@/lib/crm/sales-race";
import type { WeeklyClosures } from "@/lib/crm/weekly-closures";

// ============================================================
// The game layer of the home dashboard. Pure: it only reshapes figures the
// page already counted (the target plan, the race, closures by week). Nothing
// here is a new way to count a sale, and nothing here awards points or pay.
// ============================================================

/** The month's four levels: a quarter, half, three quarters, the target. */
export const MILESTONES = [25, 50, 75, 100] as const;

export interface Level {
  /** How many of the four are reached. */
  reached: number;
  /** The next one, and how far away. Null once the target is done. */
  next: { pct: number; amount: number; toGo: number } | null;
}

export function levelOf(achieved: number, target: number): Level {
  if (!(target > 0)) return { reached: 0, next: null };
  // A paisa short of a level is still short of it; rounding must not hand it over.
  const amounts = MILESTONES.map((m) => (target * m) / 100);
  const reached = amounts.filter((a) => achieved >= a).length;
  const pct = MILESTONES[reached];
  return { reached, next: pct === undefined ? null : { pct, amount: amounts[reached]!, toGo: amounts[reached]! - achieved } };
}

export interface Streak {
  /** Weeks in a row with at least one closure. */
  weeks: number;
  /** Every week on record had one, so the real streak may be longer. */
  capped: boolean;
}

/**
 * `counts` = closures per week, newest first (the weekly table's row). The
 * week we are in does not break a streak until it is over: it only adds to it.
 */
export function closingStreak(counts: readonly number[]): Streak {
  const from = counts[0] ? 0 : 1;
  let weeks = 0;
  for (let i = from; i < counts.length && counts[i]! > 0; i++) weeks++;
  return { weeks, capped: weeks > 0 && from + weeks === counts.length };
}

/** A streak worth a badge: two weeks or more. */
export const streakText = (s: Streak): string | null => (s.weeks >= 2 ? `${s.weeks}${s.capped ? "+" : ""} weeks in a row` : null);

const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * A person's row in the weekly table. That table merges two logins of the same
 * name into one row, so the id may not match: then the name does.
 */
export function weeklyRowOf(weekly: Pick<WeeklyClosures, "rows"> | null, person: { id: string; name: string }) {
  if (!weekly) return null;
  return weekly.rows.find((r) => r.id === person.id) ?? weekly.rows.find((r) => nameKey(r.name) === nameKey(person.name)) ?? null;
}

export interface Quest {
  key: "milestone" | "board" | "week";
  title: string;
  detail: string;
  done: number;
  goal: number;
  complete: boolean;
}

/**
 * Three goals the whole team shares, each read off what the page already
 * shows: the next level of the target, everyone with a booking this month,
 * and more closures this week than last.
 */
export function teamQuests(input: {
  team: { achieved: number; target: number };
  racers: readonly Pick<Racer, "achieved" | "target">[];
  /** Everyone's closures per week, newest first. Null = no weekly table. */
  weekTotals: readonly number[] | null;
  /** Prints an amount of the team's target (rupees). */
  money: (n: number) => string;
}): Quest[] {
  const { team, racers, weekTotals, money } = input;
  const out: Quest[] = [];

  if (team.target > 0) {
    const level = levelOf(team.achieved, team.target);
    out.push(
      level.next
        ? {
            key: "milestone",
            title: level.next.pct === 100 ? "Reach the team target" : `Reach ${level.next.pct}% of the team target`,
            detail: `${money(level.next.toGo)} to go`,
            done: team.achieved,
            goal: level.next.amount,
            complete: false,
          }
        : { key: "milestone", title: "Reach the team target", detail: "Done. Everything now is over the target.", done: team.target, goal: team.target, complete: true },
    );
  }

  const players = racers.filter((r) => r.target > 0);
  if (players.length > 1) {
    const on = players.filter((r) => r.achieved > 0).length;
    out.push({
      key: "board",
      title: "Everyone on the board",
      detail: on === players.length ? "Everyone has closed a booking this month." : `${on} of ${players.length} have closed a booking this month`,
      done: on,
      goal: players.length,
      complete: on === players.length,
    });
  }

  if (weekTotals && weekTotals.length > 1) {
    const now = weekTotals[0]!;
    const last = weekTotals[1]!;
    const goal = last + 1;
    out.push({
      key: "week",
      title: "Beat last week",
      detail: now >= goal ? `${now} closed this week, ${last} last week.` : `${now} closed this week, ${last} last week: ${goal - now} more`,
      done: Math.min(now, goal),
      goal,
      complete: now >= goal,
    });
  }
  return out;
}

/** The three steps of the podium, in place order. An empty step = nobody there yet. */
export function podiumOf<T extends Pick<Racer, "place">>(racers: readonly T[]): [T | null, T | null, T | null] {
  const placed = racers.filter((r) => r.place !== null);
  return [placed[0] ?? null, placed[1] ?? null, placed[2] ?? null];
}

/** The newest closures, with who closed them. */
export function latestWins(weekly: Pick<WeeklyClosures, "rows" | "closures"> | null, size = 5) {
  if (!weekly) return [];
  const nameOf = new Map(weekly.rows.map((r) => [r.id, r.name]));
  return weekly.closures.slice(0, size).map((c) => ({ ...c, closer: nameOf.get(c.rowId) ?? null }));
}

/** ₹27.2 L / ₹1.6 Cr, to one decimal: the precision the target board has always printed. */
export function gameMoney(n: number): string {
  const v = Math.round(n);
  const fmt = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 1 });
  if (Math.abs(v) >= 1e7) return `₹${fmt(v / 1e7)} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${fmt(v / 1e5)} L`;
  return `₹${v.toLocaleString("en-IN")}`;
}

export interface TeamRecord {
  key: "streak" | "month" | "week";
  title: string;
  /** Who holds it; two people when tied, a count beyond that. Null = nobody yet. */
  holder: string | null;
  stat: string;
}

const holders = (names: string[]): string | null => (names.length === 0 ? null : names.length <= 2 ? names.join(" and ") : `${names.length} people`);

const WEEK_DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Three records to beat, read off the weekly table: the longest run of weeks
 * with a closure, the most closures this month, and the best single week of
 * the past three months. People who have left hold none.
 */
export function teamRecords(weekly: Pick<WeeklyClosures, "weeks" | "rows" | "closures"> | null, month: { key: string; name: string }): TeamRecord[] {
  if (!weekly) return [];
  const rows = weekly.rows.filter((r) => !r.left);
  const top = <T>(scored: { name: string; n: number; extra?: T }[], least: number) => {
    const best = Math.max(0, ...scored.map((x) => x.n));
    return best >= least ? { n: best, who: scored.filter((x) => x.n === best) } : null;
  };

  const streak = top(rows.map((r) => ({ name: r.name, n: closingStreak(r.counts).weeks, extra: closingStreak(r.counts).capped })), 2);
  const inMonth = top(rows.map((r) => ({ name: r.name, n: weekly.closures.filter((c) => c.rowId === r.id && c.day.startsWith(month.key)).length })), 1);
  const week = top(rows.map((r) => {
    const n = Math.max(0, ...r.counts);
    return { name: r.name, n, extra: weekly.weeks[r.counts.indexOf(n)] };
  }), 2);

  const names = (t: { who: { name: string }[] } | null) => (t ? holders(t.who.map((x) => x.name)) : null);
  return [
    { key: "streak", title: "Longest streak", holder: names(streak), stat: streak ? `${streak.n}${streak.who.every((x) => x.extra) ? "+" : ""} weeks in a row with a closure` : "Two weeks in a row takes it" },
    { key: "month", title: `Most closures in ${month.name}`, holder: names(inMonth), stat: inMonth ? `${inMonth.n} ${inMonth.n === 1 ? "closure" : "closures"}` : "The first closure takes it" },
    {
      key: "week",
      title: "Best week",
      holder: names(week),
      stat: week ? `${week.n} closures${week.who.length === 1 && week.who[0]!.extra ? `, week of ${WEEK_DAY.format(new Date(`${week.who[0]!.extra}T00:00:00Z`))}` : " in one week"}` : "Two closures in one week takes it",
    },
  ];
}

// ---- What the celebration remembers between visits ---------------------------

export interface Seen {
  /** "2026-12": a new month starts clean. */
  month: string;
  level: number;
  /** Ids of people whose target is done. */
  done: string[];
}

/**
 * What to cheer for since the last visit. Nothing on a first visit or in a new
 * month: the page must not throw confetti at news the person already knew.
 */
export function newsSince(before: Seen | null, now: Seen): { level: number | null; done: string[] } {
  if (!before || before.month !== now.month) return { level: null, done: [] };
  return {
    level: now.level > before.level ? now.level : null,
    done: now.done.filter((id) => !before.done.includes(id)),
  };
}

// ---- Where the figures lead (the leads list, already filtered) ---------------

const OPEN = "NEW,NOT_CONNECTED,CONTACT_NOT_CONNECTED,CONTACTED,QUALIFIED,PROPOSAL_SENT,NEGOTIATION";
/** `who` = a person's id, "team" for everyone, "mine" for the viewer's own. The target board's own links. */
export const achievedHref = (who: string) =>
  who === "team" ? "/leads?scope=all&show=advance" : who === "mine" ? "/leads?scope=mine&show=advance" : `/leads?scope=all&show=advance&owner=${encodeURIComponent(who)}`;
export const openLeadsHref = (who: string) =>
  who === "team" ? `/leads?scope=all&status=${OPEN}` : who === "mine" ? `/leads?scope=mine&status=${OPEN}` : `/leads?scope=all&owner=${encodeURIComponent(who)}&status=${OPEN}`;

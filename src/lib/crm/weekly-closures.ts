import { istDayKey, shiftDayKey } from "@/lib/crm/ist-month";

// ============================================================
// Who closed how many leads in each week, for the past 3 months. Pure.
// ------------------------------------------------------------
// A lead closes once, on the day of its first-ever payment (closedLeads in
// advances.server). The close belongs to whoever held the lead that day: many
// leads were handed over later, when people left or moved out of sales.
// ============================================================

/** Mondays (India) from the week that was 3 months ago to this one, newest first. */
export function closureWeeks(now: Date): string[] {
  const today = istDayKey(now);
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  // The same date 3 months back; 31 May goes to the last day of February.
  const lastDay = new Date(Date.UTC(y, m - 3, 0)).getUTCDate();
  const from = new Date(Date.UTC(y, m - 4, Math.min(d, lastDay))).toISOString().slice(0, 10);
  const weeks: string[] = [];
  for (let w = mondayOf(today); w >= mondayOf(from); w = shiftDayKey(w, -7)) weeks.push(w);
  return weeks;
}

/** The Monday of a "YYYY-MM-DD" day's week. */
export function mondayOf(day: string): string {
  return shiftDayKey(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** A recorded change of a lead's owner. `from` undefined = the record does not say who had it. */
export interface OwnerMove {
  at: Date;
  from?: string | null;
  to: string | null;
}

/**
 * Who held a lead at a moment. Never handed over since: today's owner. Handed
 * over since: whoever it was taken from, else whoever it was last given to
 * before. Null = not recorded.
 */
export function ownerAt(moves: readonly OwnerMove[], at: Date, ownerNow: string | null): string | null {
  const sorted = [...moves].sort((a, b) => a.at.getTime() - b.at.getTime());
  const next = sorted.find((m) => m.at > at);
  if (!next) return ownerNow;
  return next.from ?? sorted.filter((m) => m.at <= at).at(-1)?.to ?? null;
}

export interface Closure {
  /** Null = nobody recorded. */
  personId: string | null;
  leadId: string | null;
  customer: string;
  at: Date;
}

export interface Person {
  id: string;
  name: string;
  active: boolean;
}

export interface WeeklyClosures {
  /** Mondays, newest first; the first is the week we are in. */
  weeks: string[];
  rows: { id: string; name: string; left: boolean; total: number; counts: number[] }[];
  totals: number[];
  total: number;
  /** The leads behind the numbers, newest first. */
  closures: { rowId: string; week: string; day: string; leadId: string | null; customer: string }[];
}

const NOBODY = "nobody";

/**
 * `regulars` always get a row, so a week without a close shows as one. Two
 * accounts with the same name are one person (some staff have an old login).
 */
export function weeklyClosures(weeks: string[], closures: readonly Closure[], people: readonly Person[], regulars: readonly string[]): WeeklyClosures {
  const byId = new Map(people.map((p) => [p.id, p]));
  const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const main = new Map<string, Person>();
  for (const p of people) if (!main.has(key(p.name)) || p.active) main.set(key(p.name), p);

  const rows = new Map<string, WeeklyClosures["rows"][number]>();
  const rowOf = (id: string | null) => {
    const known = id ? byId.get(id) : undefined;
    const p = known && main.get(key(known.name))!;
    const rowId = p?.id ?? NOBODY;
    let row = rows.get(rowId);
    if (!row) rows.set(rowId, (row = { id: rowId, name: p?.name ?? "Not recorded", left: !!p && !p.active, total: 0, counts: weeks.map(() => 0) }));
    return row;
  };
  for (const id of regulars) if (byId.has(id)) rowOf(id);

  const list: WeeklyClosures["closures"] = [];
  for (const c of closures) {
    const day = istDayKey(c.at);
    const i = weeks.indexOf(mondayOf(day));
    if (i < 0) continue;
    const row = rowOf(c.personId);
    row.counts[i]! += 1;
    row.total += 1;
    list.push({ rowId: row.id, week: weeks[i]!, day, leadId: c.leadId, customer: c.customer });
  }

  const sorted = [...rows.values()].sort((a, b) => Number(a.id === NOBODY) - Number(b.id === NOBODY) || b.total - a.total || a.name.localeCompare(b.name));
  return {
    weeks,
    rows: sorted,
    totals: weeks.map((_, i) => sorted.reduce((n, r) => n + r.counts[i]!, 0)),
    total: list.length,
    closures: list.sort((a, b) => b.day.localeCompare(a.day) || a.customer.localeCompare(b.customer)),
  };
}

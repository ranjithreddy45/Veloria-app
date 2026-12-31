// ============================================================
// finance-ops: cash forecast, event profit and the MD's headline (spec §6, §7).
// Pure: the server loads the records, this adds them up. Unit-tested in
// forecast.test.ts. Days are IST day keys ("YYYY-MM-DD").
//
// Forecast = bank balance (latest imported statement, DECISIONS F10)
//          + dated money coming in from events that already paid an advance
//          − approved and known payments going out.
// Money already overdue is left out of "coming in"; payments going out that
// are already overdue are counted today (they still have to be paid).
// ============================================================

import { shortRupees } from "@/lib/finance-ops/checks";

export interface CashLine {
  id: string;
  /** IST day it is expected. */
  key: string;
  amount: number;
  label: string;
  /** Where the record opens. */
  href?: string | null;
  kind?: string;
}

export interface ForecastInput {
  todayKey: string;
  endKey: string;
  /** Null = no statement imported yet: the balance is unknown. */
  bank: number | null;
  ins: readonly CashLine[];
  outs: readonly CashLine[];
  warningLevel: number;
}

export interface ForecastDay {
  key: string;
  in: number;
  out: number;
  /** End-of-day balance; null when the bank balance is unknown. */
  balance: number | null;
}

export interface Forecast {
  todayKey: string;
  endKey: string;
  bank: number | null;
  comingIn: number;
  goingOut: number;
  /** Bank + in − out at the end date; null when the bank balance is unknown. */
  left: number | null;
  lowest: { key: string; amount: number } | null;
  belowWarning: boolean;
  /** First day below the warning level. */
  firstBelowKey: string | null;
  warningLevel: number;
  ins: CashLine[];
  outs: CashLine[];
  days: ForecastDay[];
}

const DAY = 86_400_000;
const nextKey = (k: string) => new Date(Date.parse(`${k}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
const sum = (xs: readonly CashLine[]) => Math.round(xs.reduce((n, x) => n + x.amount, 0) * 100) / 100;

export function cashForecast(f: ForecastInput): Forecast {
  const ins = f.ins.filter((l) => l.amount > 0 && l.key >= f.todayKey && l.key <= f.endKey).map((l) => ({ ...l }));
  const outs = f.outs
    .filter((l) => l.amount > 0 && l.key <= f.endKey)
    .map((l) => (l.key < f.todayKey ? { ...l, key: f.todayKey } : { ...l }));
  ins.sort((a, b) => a.key.localeCompare(b.key));
  outs.sort((a, b) => a.key.localeCompare(b.key));

  const days: ForecastDay[] = [];
  let bal = f.bank;
  let lowest: Forecast["lowest"] = null;
  let firstBelowKey: string | null = null;
  for (let k = f.todayKey, i = 0; k <= f.endKey && i < 400; k = nextKey(k), i++) {
    const inn = sum(ins.filter((l) => l.key === k));
    const out = sum(outs.filter((l) => l.key === k));
    if (bal != null) {
      bal = Math.round((bal + inn - out) * 100) / 100;
      if (!lowest || bal < lowest.amount) lowest = { key: k, amount: bal };
      if (firstBelowKey == null && bal < f.warningLevel) firstBelowKey = k;
    }
    days.push({ key: k, in: inn, out, balance: bal });
  }
  const comingIn = sum(ins);
  const goingOut = sum(outs);
  const left = f.bank == null ? null : Math.round((f.bank + comingIn - goingOut) * 100) / 100;
  return {
    todayKey: f.todayKey,
    endKey: f.endKey,
    bank: f.bank,
    comingIn,
    goingOut,
    left,
    lowest,
    belowWarning: firstBelowKey != null,
    firstBelowKey,
    warningLevel: f.warningLevel,
    ins,
    outs,
    days,
  };
}

// ------------------------------------------------------------
// Event profit: billed − vendor, food, staff and other direct cost.
// Owner's share and overheads are shown apart; the figure is "before owner
// share and overheads". A vendor cost of 0 (a hall-only booking) is correct.
// ------------------------------------------------------------

export interface EventCost {
  billed: number;
  vendor: number;
  food: number;
  staff: number;
  other: number;
}

export function eventProfit(c: EventCost): { cost: number; profit: number; margin: number | null } {
  const cost = Math.round((c.vendor + c.food + c.staff + c.other) * 100) / 100;
  const profit = Math.round((c.billed - cost) * 100) / 100;
  return { cost, profit, margin: c.billed > 0 ? Math.round((profit / c.billed) * 1000) / 10 : null };
}

export interface PropertyRowInput extends EventCost {
  venueId: string | null;
  venueName: string;
  due: number;
  ownerShare: number;
  closed: boolean;
}

export interface PropertyRow {
  venueId: string | null;
  venueName: string;
  events: number;
  closed: number;
  billed: number;
  due: number;
  cost: number;
  profit: number;
  margin: number | null;
  ownerShare: number;
}

/** Events held, by property, biggest billing first, with a total row. */
export function byProperty(rows: readonly PropertyRowInput[]): { rows: PropertyRow[]; total: PropertyRow } {
  const m = new Map<string, PropertyRow>();
  const add = (into: PropertyRow, r: PropertyRowInput) => {
    const p = eventProfit(r);
    into.events += 1;
    into.closed += r.closed ? 1 : 0;
    into.billed += r.billed;
    into.due += r.due;
    into.cost += p.cost;
    into.profit += p.profit;
    into.ownerShare += r.ownerShare;
  };
  const blank = (venueId: string | null, venueName: string): PropertyRow => ({ venueId, venueName, events: 0, closed: 0, billed: 0, due: 0, cost: 0, profit: 0, margin: null, ownerShare: 0 });
  const total = blank(null, "Total");
  for (const r of rows) {
    const k = r.venueId ?? "";
    if (!m.has(k)) m.set(k, blank(r.venueId, r.venueName));
    add(m.get(k)!, r);
    add(total, r);
  }
  const fin = (p: PropertyRow) => ({ ...p, margin: p.billed > 0 ? Math.round((p.profit / p.billed) * 1000) / 10 : null });
  return { rows: [...m.values()].map(fin).sort((a, b) => b.billed - a.billed), total: fin(total) };
}

// ------------------------------------------------------------
// The MD's headline: fixed rules, money overdue first, then cash.
// ------------------------------------------------------------

export interface HeadlineInput {
  /** Overdue money on events that are already over. */
  overdueAfterEvent: number;
  /** All overdue money (events over or not). */
  overdue: number;
  forecast: Pick<Forecast, "bank" | "belowWarning" | "firstBelowKey" | "lowest" | "warningLevel">;
}

export function dayLabel(key: string): string {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function headline(h: HeadlineInput): { text: string; tone: "ok" | "warn" } {
  const parts: string[] = [];
  let warn = false;
  if (h.overdueAfterEvent >= 1) {
    parts.push(`${shortRupees(h.overdueAfterEvent)} is still due from finished events.`);
    warn = true;
  } else if (h.overdue >= 1) {
    parts.push(`${shortRupees(h.overdue)} is overdue.`);
    warn = true;
  } else parts.push("Nothing is overdue.");

  const f = h.forecast;
  if (f.bank == null) {
    parts.push("The bank balance is not known yet: import a bank statement.");
    warn = true;
  } else if (f.belowWarning && f.firstBelowKey) {
    parts.push(`Cash falls below ${shortRupees(f.warningLevel)} on ${dayLabel(f.firstBelowKey)}.`);
    warn = true;
  } else parts.push("Cash is safe to month end.");
  return { text: parts.join(" "), tone: warn ? "warn" : "ok" };
}

import type { QueueView } from "@/lib/crm/lead-queue";

// ============================================================
// The numbers on the manager strip, counted from the same placed leads as the
// list, so each number equals the rows it opens. Pure.
// ============================================================

export interface TeamLead {
  status: string;
  createdAt: Date;
  firstRespondedAt: Date | null;
  views: readonly QueueView[];
}

export interface TeamNumbers {
  leads: number;
  uncontacted: number;
  replied: number;
  /** Middle first-response time, in minutes. Null when nobody has been replied to. */
  medianReplyMin: number | null;
  overdue: number;
  stale: number;
  visits: number;
  /** Leads that closed in the dates chosen, whenever they came in. */
  won: number;
  /** Of the leads that came in during the dates, the share now Won, with one decimal. */
  conversion: number | null;
}

export interface TeamTarget {
  /** Bookings whose advance came in this month. */
  bookings: number;
  /** Their value, or the amount a manager typed plus the advances since. */
  value: number;
  targetBookings: number;
  targetValue: number;
  /** When a manager typed the amount. Null = counted from the advances alone. */
  enteredAt: Date | null;
  /** On a total: some of the amounts in it were typed. */
  partTyped?: boolean;
}

export const NO_MONTH: TeamTarget = { bookings: 0, value: 0, targetBookings: 0, targetValue: 0, enteredAt: null };

/**
 * The team's month: every booking, also by people without a target or on a lead
 * nobody owns, because the total opens all of them.
 */
export function sumMonth(months: Iterable<TeamTarget>): TeamTarget {
  return [...months].reduce<TeamTarget>(
    (t, m) => ({
      bookings: t.bookings + m.bookings,
      value: t.value + m.value,
      targetBookings: t.targetBookings + m.targetBookings,
      targetValue: t.targetValue + m.targetValue,
      enteredAt: null,
      partTyped: t.partTyped || m.enteredAt !== null,
    }),
    { ...NO_MONTH, partTyped: false },
  );
}

export interface TeamRow {
  /** Owner id, venue id, or NONE / UNASSIGNED / OUTSIDE for nobody / no hall / an outside hall. */
  key: string;
  label: string;
  numbers: TeamNumbers;
  /** This month against target. People only. */
  month: TeamTarget | null;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** `leads` came in during the dates; `closed` closed in them (no dates: the same leads). */
export function teamNumbers(leads: readonly TeamLead[], closed?: readonly TeamLead[]): TeamNumbers {
  const count = (v: QueueView) => leads.filter((l) => l.views.includes(v)).length;
  const replies = leads
    .filter((l) => l.views.includes("replied"))
    // A call just before the lead was saved is an answer at once, not a minus time.
    .map((l) => Math.max(0, (l.firstRespondedAt!.getTime() - l.createdAt.getTime()) / 60_000));
  const wonOf = (xs: readonly TeamLead[]) => xs.filter((l) => l.status === "WON").length;
  return {
    leads: leads.length,
    uncontacted: count("uncontacted"),
    replied: replies.length,
    medianReplyMin: median(replies),
    overdue: count("overdue"),
    stale: count("stale"),
    visits: count("visited"),
    won: wonOf(closed ?? leads),
    conversion: leads.length ? Math.round((wonOf(leads) / leads.length) * 1000) / 10 : null,
  };
}

/** Group leads under every key they belong to. */
export function groupLeads<T>(leads: readonly T[], keys: (l: T) => readonly string[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const l of leads) {
    for (const k of keys(l)) {
      const group = out.get(k);
      if (group) group.push(l);
      else out.set(k, [l]);
    }
  }
  return out;
}

/** "4 min", "3.5 h", "2.1 d": short enough for a table cell. */
export function replyTime(minutes: number | null): string {
  if (minutes === null) return "–";
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = minutes / 60;
  const short = (n: number) => (n < 10 ? n.toFixed(1).replace(/\.0$/, "") : String(Math.round(n)));
  return h < 48 ? `${short(h)} h` : `${short(h / 24)} d`;
}

/** Percent of target reached, for the bar. Null when no target is set. */
export function targetPct(done: number, target: number): number | null {
  return target > 0 ? Math.min(100, Math.round((done / target) * 100)) : null;
}

// ============================================================
// The Sales dashboard's own rules. Pure: no database, no clock.
// ------------------------------------------------------------
// Every figure on the dashboard opens the list it was counted from (owner,
// 22 Dec 2026). The addresses are built here, in one place, so a number and
// its list can never be read two different ways. The counting itself is done
// by the helpers the 7 PM report, the target board and the Collections panel
// already use; nothing on the dashboard is counted a second way.
// ============================================================

import type { TargetPlan } from "@/lib/crm/target-plan";

/** Every status a lead can still close from. */
export const OPEN_STATUSES = ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION"] as const;
const OPEN = OPEN_STATUSES.join(",");

/** `owner` = a person's id; omitted = everyone. */
const withOwner = (params: Record<string, string>, owner?: string | null) => {
  const q = new URLSearchParams({ scope: "all", ...params });
  if (owner) q.set("owner", owner);
  return `/leads?${q.toString()}`;
};

/** Leads sold between two India days (each lead once, by its first-ever payment). */
export const soldHref = (from: string, to: string, owner?: string | null) => withOwner({ soldFrom: from, soldTo: to }, owner);
/** Open leads still to work. */
export const openHref = (owner?: string | null) => withOwner({ status: OPEN }, owner);
/** Open leads whose follow-up time has passed. */
export const overdueHref = (owner?: string | null) => withOwner({ due: "overdue" }, owner);
/** Open leads nobody has ever worked. */
export const untouchedHref = (owner?: string | null) => withOwner({ due: "untouched" }, owner);
/** Open leads, the one left alone longest first: where "going cold" is counted from. */
export const coldHref = (owner?: string | null) => withOwner({ status: OPEN, sort: "cold" }, owner);
/** Leads created between two India days. */
export const createdHref = (from: string, to: string, extra: Record<string, string> = {}) => withOwner({ createdFrom: from, createdTo: to, ...extra });
/** Leads marked Won in a period that still show no payment: the Won list for that period. */
export const wonHref = (from: string, to: string, owner?: string | null) => withOwner({ wonFrom: from, wonTo: to }, owner);
/** Leads with a quotation waiting for an answer. */
export const quotedHref = (owner?: string | null) => withOwner({ status: "PROPOSAL_SENT,NEGOTIATION" }, owner);

export type Pace = "done" | "behind" | "on-track";

/** One word for where a target stands. */
export function paceOf(plan: Pick<TargetPlan, "toGo" | "behind">): Pace {
  if (plan.toGo === 0) return "done";
  return plan.behind > 0 ? "behind" : "on-track";
}

/** "4 days left, with today" / "Last day, today". */
export function daysLeftText(daysLeft: number): string {
  return daysLeft <= 1 ? "Last day, today" : `${daysLeft} days left, with today`;
}

/** "3 bookings" / "1 booking". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** The first name, for a short line ("Nayana closed 2 today"). */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

export interface DayGoal {
  unit: "value" | "bookings";
  /** Closed today. */
  done: number;
  /** What today had to bring: what was left this morning, shared over the days left. */
  need: number;
}

/** Today's goal for the team, from the month's target. Null when there is no target or nothing was left this morning. */
export function dayGoal(whole: { unit: "value" | "bookings"; toGo: number; daysLeft: number } | null, today: { advances: number; advanceValue: number }): DayGoal | null {
  if (!whole) return null;
  const done = whole.unit === "value" ? today.advanceValue : today.advances;
  const need = (whole.toGo + done) / Math.max(1, whole.daysLeft);
  return need > 0 ? { unit: whole.unit, done, need } : null;
}

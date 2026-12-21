// ============================================================
// How a dashboard number reads (client-safe, pure). Numbers always carry a
// word, so colour is never the only signal; "No data" is written out.
// ============================================================

import type { MetricUnit, MetricValue } from "./dashboards";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function fmtValue(unit: MetricUnit, v: number | null): string {
  if (v == null) return "No data";
  if (unit === "PCT") return `${v}%`;
  if (unit === "AVG_DAYS") return `${v} day${v === 1 ? "" : "s"}`;
  if (unit === "PER_HIRE") return `₹${inr.format(v)}`;
  return inr.format(v);
}

/** The comparison line under a flow figure; null for a point-in-time figure. */
export function fmtDelta(m: Pick<MetricValue, "unit" | "delta" | "previous" | "snapshot">): { text: string; tone: "up" | "down" | "neutral" } | null {
  if (m.snapshot || !m.previous) return null;
  if (m.delta == null) return { text: `Previous: ${fmtValue(m.unit, m.previous.value)}`, tone: "neutral" };
  if (m.delta === 0) return { text: `No change from ${m.previous.range.label}`, tone: "neutral" };
  const sign = m.delta > 0 ? "+" : "−";
  const abs = Math.abs(m.delta);
  const amount = m.unit === "PCT" ? `${abs} points` : m.unit === "AVG_DAYS" ? `${abs} days` : m.unit === "PER_HIRE" ? `₹${inr.format(abs)}` : String(abs);
  return { text: `${sign}${amount} vs ${m.previous.range.label}`, tone: m.delta > 0 ? "up" : "down" };
}

/** Rising is good for these; for the rest (overdue, missed, delays) rising is bad. */
const GOOD_WHEN_UP = new Set(["tasks_completed", "tasks_completed_on_time", "tasks_on_time_rate", "checklist_daily_completion", "crm_compliance", "eod_on_time", "rec_candidates_sourced", "rec_shortlisted", "rec_interviews_scheduled", "rec_interviews_conducted", "rec_offers_released", "rec_offers_accepted", "rec_joined", "people_joiners", "people_exit_interviews", "recruitment_activity_today"]);
const NEUTRAL = new Set(["tasks_assigned", "tasks_due_today", "people_headcount_start", "people_headcount_end"]);

export function deltaIntent(key: string, tone: "up" | "down" | "neutral"): "good" | "bad" | "neutral" {
  if (tone === "neutral" || NEUTRAL.has(key)) return "neutral";
  const up = GOOD_WHEN_UP.has(key);
  return (tone === "up") === up ? "good" : "bad";
}

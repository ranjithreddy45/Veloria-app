// ============================================================
// HR-ops settings (HrOpsSetting rows; spec: every threshold configurable).
// Missing or invalid rows fall back to the spec's defaults.
// ============================================================

import { prisma } from "@/lib/prisma";
import { EOD_DEFAULTS, checkEodSettings, type EodSettings } from "../eod";
import { INTEGRITY_DEFAULTS, checkIntegritySettings, type IntegritySettings } from "../integrity";
import { DEFAULT_MIN_SAMPLE, NEW_HIRE_FEEDBACK_MILESTONES, isMilestone, type Milestone } from "../quality-of-hire";
import { INDICATOR_DEFAULTS, type IndicatorConfig, type IndicatorKey } from "../scorecard";
import { isPeriodKey } from "../scorecard-io";
import type { HrOpsRole } from "../access";
import { ATTENTION_DEFAULTS, DASHBOARD_DEFAULTS, checkAttentionSettings, checkDashboardSettings, type AttentionSettings, type DashboardSettings } from "../dashboards";

export const SETTING_KEYS = {
  eod: "eod.times",
  eodRoles: "eod.roles",
  pendingLimitHours: "checklist.pendingLimitHours",
  // Phase 5
  firstLivePeriod: "scorecard.firstLivePeriod",
  snapshotDay: "scorecard.snapshotDay",
  indicators: "scorecard.indicators",
  integrity: "integrity.thresholds",
  qohMinSample: "qoh.minSample",
  feedbackMilestones: "qoh.feedbackMilestones",
  reviewsStartedAt: "reviews.startedAt",
  // Phase 6
  dashboards: "dashboards.settings",
  attention: "attention.settings",
} as const;

export const EOD_ROLES_DEFAULT: HrOpsRole[] = ["HR_HEAD", "HR_EXECUTIVE"];

export async function loadEodSettings(): Promise<EodSettings> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: SETTING_KEYS.eod }, select: { value: true } });
  const v = { ...EOD_DEFAULTS, ...((row?.value as Partial<EodSettings> | null) ?? {}) };
  return checkEodSettings(v) ? EOD_DEFAULTS : v;
}

export async function loadEodRoles(): Promise<HrOpsRole[]> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: SETTING_KEYS.eodRoles }, select: { value: true } });
  return Array.isArray(row?.value) && row.value.length ? (row.value as HrOpsRole[]) : EOD_ROLES_DEFAULT;
}

export async function loadPendingLimitHours(): Promise<number> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: SETTING_KEYS.pendingLimitHours }, select: { value: true } });
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : 24;
}

// ------------------------------------------------------------
// Phase 5: scorecard, integrity, quality of hire
// ------------------------------------------------------------
async function value(key: string): Promise<unknown> {
  return (await prisma.hrOpsSetting.findUnique({ where: { key }, select: { value: true } }))?.value ?? null;
}

/** The first month that is live (rated); null = every month is shadow (D97). */
export async function loadFirstLivePeriod(): Promise<string | null> {
  const v = await value(SETTING_KEYS.firstLivePeriod);
  return typeof v === "string" && isPeriodKey(v) ? v : null;
}

/** Day of the month (1–28) the previous month's snapshot is taken, at 06:00 IST. */
export async function loadSnapshotDay(): Promise<number> {
  const n = Number(await value(SETTING_KEYS.snapshotDay));
  return Number.isInteger(n) && n >= 1 && n <= 28 ? n : 3;
}

export async function loadIndicatorConfig(): Promise<Record<IndicatorKey, IndicatorConfig>> {
  const v = (await value(SETTING_KEYS.indicators)) as Partial<Record<IndicatorKey, IndicatorConfig>> | null;
  const out = { ...INDICATOR_DEFAULTS };
  if (v && typeof v === "object") for (const k of Object.keys(out) as IndicatorKey[]) if (v[k] && typeof v[k] === "object") out[k] = { ...out[k], ...v[k] };
  return out;
}

export async function loadIntegritySettings(): Promise<IntegritySettings> {
  const v = { ...INTEGRITY_DEFAULTS, ...(((await value(SETTING_KEYS.integrity)) as Partial<IntegritySettings> | null) ?? {}) };
  return checkIntegritySettings(v) ? INTEGRITY_DEFAULTS : v;
}

export async function loadQohMinSample(): Promise<number> {
  const n = Number(await value(SETTING_KEYS.qohMinSample));
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : DEFAULT_MIN_SAMPLE;
}

export async function loadFeedbackMilestones(): Promise<Milestone[]> {
  const v = await value(SETTING_KEYS.feedbackMilestones);
  return Array.isArray(v) && v.every((n) => typeof n === "number" && isMilestone(n)) ? (v as Milestone[]) : [...NEW_HIRE_FEEDBACK_MILESTONES];
}

/** When reviews were first switched on (milestones before it are not scheduled, D102). Set once, by the first sweep. */
export async function reviewsStartedAt(now: Date): Promise<Date> {
  const v = await value(SETTING_KEYS.reviewsStartedAt);
  if (typeof v === "string" && !Number.isNaN(Date.parse(v))) return new Date(v);
  await prisma.hrOpsSetting.upsert({ where: { key: SETTING_KEYS.reviewsStartedAt }, create: { key: SETTING_KEYS.reviewsStartedAt, value: now.toISOString() }, update: {} });
  const again = await value(SETTING_KEYS.reviewsStartedAt);
  return typeof again === "string" ? new Date(again) : now;
}

// ------------------------------------------------------------
// Phase 6: dashboards and the attention panel
// ------------------------------------------------------------
/** Dashboard thresholds (fresh within, stuck after, repeated extensions); the defaults when missing or invalid. */
export async function loadDashboardSettings(): Promise<DashboardSettings> {
  const v = { ...DASHBOARD_DEFAULTS, ...((await value(SETTING_KEYS.dashboards)) as Partial<DashboardSettings> | null ?? {}) };
  return checkDashboardSettings(v) ? DASHBOARD_DEFAULTS : v;
}

/** The attention panel's thresholds (spec 10.3); the defaults when missing or invalid. */
export async function loadAttentionSettings(): Promise<AttentionSettings> {
  const v = { ...ATTENTION_DEFAULTS, ...((await value(SETTING_KEYS.attention)) as Partial<AttentionSettings> | null ?? {}) };
  return checkAttentionSettings(v) ? ATTENTION_DEFAULTS : v;
}

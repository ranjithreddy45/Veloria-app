// ============================================================
// Quality of hire (spec 6.4) — pure.
//
//  • Reviews scheduled at 7, 15, 30, 60, 90 and 180 days after joining, owned
//    by the reporting manager (AC 11). Short form at 7 and 15, full from 30.
//  • Attendance and retention are filled from system data, never typed.
//  • The new employee is asked, separately and briefly, about onboarding,
//    management support and role clarity; shown beside the hire's rating.
//  • Analysis by recruiter, department, source and role, with sample sizes,
//    and no ranking below a minimum (default 5 hires).
//  • KPI 10 counts only the day 30/60/90 reviews; KPI 2 reads the day-90
//    rating (kpi10Facts / day90Fact build the scorecard's facts).
//  • Every measure keeps the ids of the records it counted (spec 10.5).
//
// No database access: server/hire-reviews.ts and the review actions feed it.
// ============================================================

import { istDayKey, istTime, shiftDayKey } from "./calendar";
import type { Day90Fact, DeadlineFact, HireRating, RecordGroup, Ref } from "./scorecard";

export const REVIEW_MILESTONES = [7, 15, 30, 60, 90, 180] as const;
export type Milestone = (typeof REVIEW_MILESTONES)[number];
export const isMilestone = (n: number): n is Milestone => (REVIEW_MILESTONES as readonly number[]).includes(n);

/** Only these count for KPI 10 (spec 6.4). */
export const KPI10_MILESTONES: readonly Milestone[] = [30, 60, 90];
export const SHORT_FORM_MILESTONES: readonly Milestone[] = [7, 15];
/** When the new employee is asked about their own start (default; owner may change). */
export const NEW_HIRE_FEEDBACK_MILESTONES: readonly Milestone[] = [30, 90];
/** No ranking for a group with fewer hires than this (spec 6.4 default). */
export const DEFAULT_MIN_SAMPLE = 5;

// ------------------------------------------------------------
// Schedule (AC 11)
// ------------------------------------------------------------

export interface ScheduledReview {
  milestoneDay: Milestone;
  /** IST day N calendar days after the joining day. */
  dueDayKey: string;
  /** 23:59 IST that day (calendar days, like the hiring deadlines — D50). */
  dueAt: Date;
  /** The reporting manager; null = no manager, so management owns it. */
  ownerEmployeeId: string | null;
  ownerFallback: "MANAGEMENT" | null;
  form: "SHORT" | "FULL";
  /** Also asks the new employee for their own feedback. */
  asksNewHire: boolean;
  /** The database's unique key (employeeId, milestoneDay) as text: a second run makes nothing new. */
  dedupeKey: string;
}

export interface SkippedReview {
  milestoneDay: Milestone;
  reason: "LEFT_BEFORE" | "BEFORE_SCHEDULE_START";
  detail: string;
}

export const reviewDueAt = (joinedAt: Date, day: number): Date => istTime(shiftDayKey(istDayKey(joinedAt), day), "23:59");

/**
 * All six reviews for one joiner. A milestone after the person left is not
 * scheduled. `notBefore` (the moment reviews were switched on) skips
 * milestones already past then, so switching on never creates a pile of
 * overdue reviews for long-serving staff (same rule as checklists, D38).
 */
export function reviewSchedule(p: {
  employeeId: string;
  joinedAt: Date;
  reportingManagerEmployeeId: string | null;
  exitAt?: Date | null;
  notBefore?: Date | null;
  feedbackMilestones?: readonly Milestone[];
}): { scheduled: ScheduledReview[]; skipped: SkippedReview[] } {
  const scheduled: ScheduledReview[] = [];
  const skipped: SkippedReview[] = [];
  const fb = p.feedbackMilestones ?? NEW_HIRE_FEEDBACK_MILESTONES;
  for (const day of REVIEW_MILESTONES) {
    const dueAt = reviewDueAt(p.joinedAt, day);
    const dueDayKey = shiftDayKey(istDayKey(p.joinedAt), day);
    if (p.exitAt && p.exitAt < istTime(dueDayKey, "00:00")) {
      skipped.push({ milestoneDay: day, reason: "LEFT_BEFORE", detail: `Left before day ${day}.` });
      continue;
    }
    if (p.notBefore && dueAt < p.notBefore) {
      skipped.push({ milestoneDay: day, reason: "BEFORE_SCHEDULE_START", detail: `Day ${day} fell before reviews were switched on.` });
      continue;
    }
    scheduled.push({
      milestoneDay: day,
      dueDayKey,
      dueAt,
      ownerEmployeeId: p.reportingManagerEmployeeId,
      ownerFallback: p.reportingManagerEmployeeId ? null : "MANAGEMENT",
      form: (SHORT_FORM_MILESTONES as readonly number[]).includes(day) ? "SHORT" : "FULL",
      asksNewHire: (fb as readonly number[]).includes(day),
      dedupeKey: `${p.employeeId}:${day}`,
    });
  }
  return { scheduled, skipped };
}

/** Which scheduled reviews don't exist yet (generation is idempotent). */
export function reviewsToCreate(schedule: ScheduledReview[], existingMilestones: readonly number[]): ScheduledReview[] {
  const have = new Set(existingMilestones);
  return schedule.filter((r) => !have.has(r.milestoneDay));
}

// ------------------------------------------------------------
// Forms
// ------------------------------------------------------------

export type FieldKind = "RATING" | "TEXT" | "CHOICE" | "SYSTEM";

export interface FormField {
  key: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  options?: readonly string[];
  /** SYSTEM fields: where the value comes from. */
  source?: "ATTENDANCE" | "RETENTION";
  /** CHOICE options allowed only from this milestone. */
  optionsFrom?: Record<string, Milestone>;
}

export const OVERALL_OPTIONS: readonly HireRating[] = ["EXCEEDS", "MEETS", "BELOW", "UNSATISFACTORY"];
export const OVERALL_LABEL: Record<HireRating, string> = { EXCEEDS: "Exceeds expectations", MEETS: "Meets expectations", BELOW: "Below expectations", UNSATISFACTORY: "Unsatisfactory" };
export const PROBATION_OPTIONS = ["ON_TRACK", "AT_RISK", "CONFIRM", "EXTEND", "NOT_CONFIRMED"] as const;
export type ProbationOutcome = (typeof PROBATION_OPTIONS)[number];
export const PROBATION_LABEL: Record<ProbationOutcome, string> = { ON_TRACK: "On track", AT_RISK: "At risk", CONFIRM: "Confirm", EXTEND: "Extend probation", NOT_CONFIRMED: "Do not confirm" };

const ATTENDANCE: FormField = { key: "attendance", label: "Attendance", kind: "SYSTEM", required: false, source: "ATTENDANCE" };
const RETENTION: FormField = { key: "retention", label: "Retention", kind: "SYSTEM", required: false, source: "RETENTION" };

/** Day 7 and 15: a few quick ratings (spec 6.4). */
export const SHORT_FORM: readonly FormField[] = [
  ATTENDANCE,
  RETENTION,
  { key: "behaviour", label: "Behaviour", kind: "RATING", required: true },
  { key: "reliability", label: "Reliability", kind: "RATING", required: true },
  { key: "settling", label: "Settling in", kind: "RATING", required: true },
  { key: "concern", label: "Anything to act on now?", kind: "TEXT", required: false },
];

/** Day 30 onwards: the full structured form (spec 6.4). */
export const FULL_FORM: readonly FormField[] = [
  { key: "jobKnowledge", label: "Job knowledge", kind: "RATING", required: true },
  { key: "productivity", label: "Productivity", kind: "RATING", required: true },
  ATTENDANCE,
  { key: "qualityOfWork", label: "Quality of work", kind: "RATING", required: true },
  { key: "behaviour", label: "Behaviour", kind: "RATING", required: true },
  { key: "reliability", label: "Reliability", kind: "RATING", required: true },
  { key: "targets", label: "Achievement of targets", kind: "RATING", required: true },
  { key: "trainingNeeds", label: "Training needs", kind: "TEXT", required: false },
  { key: "probation", label: "Probation outcome", kind: "CHOICE", required: true, options: PROBATION_OPTIONS, optionsFrom: { CONFIRM: 90, EXTEND: 90, NOT_CONFIRMED: 90 } },
  RETENTION,
  { key: "overall", label: "Overall", kind: "CHOICE", required: true, options: OVERALL_OPTIONS },
];

export const formFor = (day: Milestone): readonly FormField[] => ((SHORT_FORM_MILESTONES as readonly number[]).includes(day) ? SHORT_FORM : FULL_FORM);

/** The new employee's own short form (spec 6.4). */
export const NEW_HIRE_FORM: readonly FormField[] = [
  { key: "onboardingQuality", label: "Quality of your onboarding", kind: "RATING", required: true },
  { key: "managementSupport", label: "Support from your manager", kind: "RATING", required: true },
  { key: "roleClarity", label: "Clarity about your role", kind: "RATING", required: true },
  { key: "comment", label: "Anything else?", kind: "TEXT", required: false },
];

export type Answers = Record<string, unknown>;
const MAX_TEXT = 2000;

/** Check a submitted form. System fields may not be typed in: the server fills them. */
export function checkAnswers(form: readonly FormField[], answers: Answers, milestone?: Milestone): string | null {
  const known = new Set(form.map((f) => f.key));
  for (const k of Object.keys(answers)) if (!known.has(k)) return `Unknown field "${k}".`;
  for (const f of form) {
    const v = answers[f.key];
    if (f.kind === "SYSTEM") {
      if (v !== undefined) return `${f.label} is filled from system data and can't be entered.`;
      continue;
    }
    const empty = v === undefined || v === null || (typeof v === "string" && v.trim() === "");
    if (empty) {
      if (f.required) return `${f.label} is required.`;
      continue;
    }
    if (f.kind === "RATING" && !(Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5)) return `${f.label} is a rating from 1 to 5.`;
    if (f.kind === "TEXT" && (typeof v !== "string" || v.length > MAX_TEXT)) return `${f.label} is text up to ${MAX_TEXT} characters.`;
    if (f.kind === "CHOICE") {
      if (typeof v !== "string" || !f.options?.includes(v)) return `${f.label}: choose one of the options.`;
      const from = f.optionsFrom?.[v];
      if (from != null && milestone != null && milestone < from) return `${f.label}: "${v}" can be chosen from day ${from}.`;
    }
  }
  return null;
}

export function checkReviewAnswers(milestone: Milestone, answers: Answers): string | null {
  return checkAnswers(formFor(milestone), answers, milestone);
}

// ------------------------------------------------------------
// System-filled fields
// ------------------------------------------------------------

export type AttendanceDayStatus = "PRESENT" | "ABSENT" | "HALF_DAY" | "WFH" | "ON_LEAVE" | "HOLIDAY" | "WEEKEND";

export interface SystemFields {
  attendance: { value: number | null; formula: string; groups: RecordGroup[] };
  retention: { value: "EMPLOYED" | "LEFT"; ref: Ref; exitAt: string | null };
}

/**
 * Attendance % from attendance records between joining and the milestone:
 * present (and WFH) count 1, half days ½, absences 0; approved leave, holidays
 * and weekly offs are not working days and are left out. Retention from the
 * employee record.
 */
export function systemFields(p: { employee: Ref; days: { ref: Ref; status: AttendanceDayStatus }[]; exitAt: Date | null; at: Date }): SystemFields {
  const present = p.days.filter((d) => d.status === "PRESENT" || d.status === "WFH");
  const half = p.days.filter((d) => d.status === "HALF_DAY");
  const absent = p.days.filter((d) => d.status === "ABSENT");
  const notWorking = p.days.filter((d) => d.status === "ON_LEAVE" || d.status === "HOLIDAY" || d.status === "WEEKEND");
  const den = present.length + half.length + absent.length;
  const num = present.length + half.length / 2;
  const value = den ? Math.round((num / den) * 1000) / 10 : null;
  const left = !!p.exitAt && p.exitAt <= p.at;
  return {
    attendance: {
      value,
      formula: den ? `${num} of ${den} working days attended = ${value}%` : "No attendance records yet.",
      groups: [
        { key: "present", label: "Present or working from home", refs: present.map((d) => d.ref) },
        { key: "half", label: "Half days", refs: half.map((d) => d.ref) },
        { key: "absent", label: "Absent", refs: absent.map((d) => d.ref) },
        { key: "excluded", label: "Leave, holidays, weekly offs (not counted)", refs: notWorking.map((d) => d.ref) },
      ],
    },
    retention: { value: left ? "LEFT" : "EMPLOYED", ref: p.employee, exitAt: left ? p.exitAt!.toISOString() : null },
  };
}

// ------------------------------------------------------------
// The hire's rating beside the new employee's own view
// ------------------------------------------------------------

export interface NewHireFeedback {
  ref: Ref;
  milestoneDay: Milestone;
  onboardingQuality: number;
  managementSupport: number;
  roleClarity: number;
}

/** A feedback score at or under this is "low" (1–5 scale). */
export const LOW_FEEDBACK = 2;

/**
 * Show the manager's rating and the new employee's own view together, so a
 * poor outcome is not blamed on recruitment by default (spec 6.4). Neutral:
 * it names what was rated low, never who is at fault.
 */
export function ratingInContext(review: { ref: Ref; overall: HireRating | null } | null, feedback: NewHireFeedback[]): { lowAreas: string[]; feedbackRefs: Ref[]; note: string | null } {
  const areas: [keyof Pick<NewHireFeedback, "onboardingQuality" | "managementSupport" | "roleClarity">, string][] = [
    ["onboardingQuality", "onboarding"],
    ["managementSupport", "management support"],
    ["roleClarity", "role clarity"],
  ];
  const low = areas.filter(([k]) => feedback.some((f) => f[k] <= LOW_FEEDBACK)).map(([, l]) => l);
  const poor = review?.overall === "BELOW" || review?.overall === "UNSATISFACTORY";
  return {
    lowAreas: low,
    feedbackRefs: feedback.map((f) => f.ref),
    note: poor && low.length ? `The new employee rated ${low.join(", ")} low. Read the outcome with that in mind; it may not be down to recruitment.` : null,
  };
}

// ------------------------------------------------------------
// Facts for the scorecard
// ------------------------------------------------------------

export interface ReviewRow {
  ref: Ref;
  employeeId: string;
  companyId: string | null;
  milestoneDay: number;
  dueAt: Date;
  /** Server-set when submitted. */
  submittedAt: Date | null;
  /** The employee's exit date, if any. */
  employeeExitAt?: Date | null;
  /** The employee record was deleted. */
  employeeDeleted?: boolean;
}

/**
 * KPI 10's reviews: only days 30, 60 and 90 (spec 6.4). A review that fell due
 * on or after the employee left (or whose employee record was deleted) is not
 * HR's to make happen: it is left out and listed "Left before day N" (D116).
 */
export function kpi10Facts(reviews: ReviewRow[]): DeadlineFact[] {
  return reviews
    .filter((r) => (KPI10_MILESTONES as readonly number[]).includes(r.milestoneDay))
    .map((r) => {
      const gone = !!r.employeeDeleted || (!!r.employeeExitAt && r.employeeExitAt <= r.dueAt);
      return { ref: r.ref, companyId: r.companyId, dueAt: r.dueAt, doneAt: r.submittedAt, ...(gone ? { omit: { kind: "LEFT" as const, reason: `Left before day ${r.milestoneDay}` } } : {}) };
    });
}

/** KPI 2's fact for one hire: reached day 90, still employed, and the day-90 overall rating. */
export function day90Fact(p: { employee: Ref; companyId: string | null; joinedAt: Date; exitAt: Date | null; review90: { ref: Ref; overall: HireRating | null; submittedAt: Date | null } | null }): Day90Fact {
  const day90At = reviewDueAt(p.joinedAt, 90);
  const left = !!p.exitAt && p.exitAt < istTime(shiftDayKey(istDayKey(p.joinedAt), 90), "00:00");
  const rated = p.review90?.submittedAt ? p.review90.overall : null;
  return { ref: p.employee, companyId: p.companyId, day90At, left, rating: rated ?? null, reviewRef: p.review90?.ref ?? null };
}

// ------------------------------------------------------------
// Analysis by recruiter, department, source and role (spec 6.4)
// ------------------------------------------------------------

export interface HireOutcome {
  employee: Ref;
  companyId: string | null;
  recruiterUserId: string | null;
  recruiterLabel?: string | null;
  departmentId: string | null;
  departmentLabel?: string | null;
  source: string | null;
  role: string | null;
  joinedAt: Date;
  exitAt: Date | null;
  /** Left by choice (resignation) or not; null while employed. */
  voluntaryExit: boolean | null;
  review90: { ref: Ref; overall: HireRating | null; submittedAt: Date | null } | null;
  probation: { ref: Ref; outcome: "CONFIRMED" | "EXTENDED" | "NOT_CONFIRMED" | null } | null;
  feedback: NewHireFeedback[];
}

export type Dimension = "recruiter" | "department" | "source" | "role";

export interface Measure {
  key: string;
  label: string;
  /** % or average; null with nothing to count. */
  value: number | null;
  numerator: number;
  denominator: number;
  groups: RecordGroup[];
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
const reached = (h: HireOutcome, day: number, asOf: Date) => reviewDueAt(h.joinedAt, day) <= asOf;
const leftBefore = (h: HireOutcome, day: number) => !!h.exitAt && h.exitAt < istTime(shiftDayKey(istDayKey(h.joinedAt), day), "00:00");

function measure(key: string, label: string, met: HireOutcome[], missed: HireOutcome[], labels: [string, string], pending: HireOutcome[] = []): Measure {
  const groups: RecordGroup[] = [
    { key: "met", label: labels[0], refs: met.map((h) => h.employee) },
    { key: "missed", label: labels[1], refs: missed.map((h) => h.employee) },
  ];
  if (pending.length) groups.push({ key: "pending", label: "Not counted yet", refs: pending.map((h) => h.employee) });
  return { key, label, value: pct(met.length, met.length + missed.length), numerator: met.length, denominator: met.length + missed.length, groups };
}

/** The quality-of-hire measures for a set of hires, as at `asOf`. */
export function qualityMeasures(hires: HireOutcome[], asOf: Date): Measure[] {
  const at90 = hires.filter((h) => reached(h, 90, asOf));
  const at180 = hires.filter((h) => reached(h, 180, asOf));
  const notYet90 = hires.filter((h) => !reached(h, 90, asOf));

  // Employed and rated meets-or-better at day 90 (KPI 2's measure). Left = not met; no review yet = pending.
  const meets: HireOutcome[] = [];
  const notMeets: HireOutcome[] = [];
  const awaiting: HireOutcome[] = [];
  for (const h of at90) {
    if (leftBefore(h, 90)) notMeets.push(h);
    else if (!h.review90?.submittedAt || !h.review90.overall) awaiting.push(h);
    else (h.review90.overall === "EXCEEDS" || h.review90.overall === "MEETS" ? meets : notMeets).push(h);
  }

  const probationDecided = hires.filter((h) => h.probation?.outcome);
  const feedback = hires.flatMap((h) => h.feedback);
  const fbAvg = feedback.length ? Math.round((feedback.reduce((s, f) => s + (f.onboardingQuality + f.managementSupport + f.roleClarity) / 3, 0) / feedback.length) * 10) / 10 : null;

  return [
    measure("meets90", "Employed and meets expectations at day 90", meets, notMeets, ["Meets or exceeds", "Left, or below expectations"], [...awaiting, ...notYet90]),
    measure("retained90", "Still employed at day 90", at90.filter((h) => !leftBefore(h, 90)), at90.filter((h) => leftBefore(h, 90)), ["Employed", "Left before day 90"], notYet90),
    measure("retained180", "Still employed at day 180", at180.filter((h) => !leftBefore(h, 180)), at180.filter((h) => leftBefore(h, 180)), ["Employed", "Left before day 180"]),
    measure("earlyAttritionVoluntary", "Resigned before day 90", at90.filter((h) => leftBefore(h, 90) && h.voluntaryExit === true), at90.filter((h) => !(leftBefore(h, 90) && h.voluntaryExit === true)), ["Resigned early", "Did not resign early"]),
    measure("probationConfirmed", "Probation confirmed", probationDecided.filter((h) => h.probation!.outcome === "CONFIRMED"), probationDecided.filter((h) => h.probation!.outcome !== "CONFIRMED"), ["Confirmed", "Extended or not confirmed"]),
    {
      key: "newHireExperience",
      label: "New employees' own rating of their start (1–5)",
      value: fbAvg,
      numerator: feedback.length,
      denominator: feedback.length,
      groups: [{ key: "feedback", label: "Feedback forms", refs: feedback.map((f) => f.ref) }],
    },
  ];
}

export interface AnalysisGroup {
  key: string;
  label: string;
  /** Hires that reached day 90 — the sample the ranking rests on. */
  sample: number;
  hires: Ref[];
  measures: Measure[];
  /** Null below the minimum sample: shown, never ranked (spec 6.4). */
  rank: number | null;
  note: string | null;
}

function dimensionOf(h: HireOutcome, d: Dimension): { key: string; label: string } {
  const none = { key: "__none", label: "Not recorded" };
  if (d === "recruiter") return h.recruiterUserId ? { key: h.recruiterUserId, label: h.recruiterLabel ?? h.recruiterUserId } : none;
  if (d === "department") return h.departmentId ? { key: h.departmentId, label: h.departmentLabel ?? h.departmentId } : none;
  if (d === "source") return h.source?.trim() ? { key: h.source.trim().toLowerCase(), label: h.source.trim() } : none;
  return h.role?.trim() ? { key: h.role.trim().toLowerCase(), label: h.role.trim() } : none;
}

/**
 * Quality of hire grouped by one dimension. Groups with fewer than
 * `minSample` hires at day 90 are shown with their sample size and no rank.
 * Ranked groups are ordered by "employed and meets at day 90"; ties share a rank.
 */
export function analyseQualityOfHire(hires: HireOutcome[], dimension: Dimension, asOf: Date, minSample = DEFAULT_MIN_SAMPLE): { dimension: Dimension; minSample: number; groups: AnalysisGroup[] } {
  const buckets = new Map<string, { label: string; hires: HireOutcome[] }>();
  for (const h of hires) {
    const { key, label } = dimensionOf(h, dimension);
    const b = buckets.get(key) ?? { label, hires: [] };
    b.hires.push(h);
    buckets.set(key, b);
  }
  const groups: AnalysisGroup[] = [...buckets.entries()].map(([key, b]) => {
    const measures = qualityMeasures(b.hires, asOf);
    const sample = b.hires.filter((h) => reached(h, 90, asOf)).length;
    return {
      key,
      label: b.label,
      sample,
      hires: b.hires.map((h) => h.employee),
      measures,
      rank: null,
      note: sample < minSample ? `Fewer than ${minSample} hires at day 90 (${sample}) — not ranked.` : null,
    };
  });
  const rate = (gr: AnalysisGroup) => gr.measures.find((m) => m.key === "meets90")!.value;
  const rankable = groups.filter((gr) => gr.sample >= minSample && rate(gr) != null).sort((a, b) => rate(b)! - rate(a)!);
  rankable.forEach((gr, i) => {
    gr.rank = i > 0 && rate(rankable[i - 1]) === rate(gr) ? rankable[i - 1].rank : i + 1;
  });
  groups.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || b.sample - a.sample || a.label.localeCompare(b.label));
  return { dimension, minSample, groups };
}

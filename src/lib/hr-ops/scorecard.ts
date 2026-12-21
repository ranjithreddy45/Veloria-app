// ============================================================
// The HR Manager's performance scorecard (spec 8) — pure.
//
//  • 13 KPIs, 100 points, scored monthly (8.1). Points, targets, half-point
//    limits and sample sizes are DATA (ScorecardDefinition, stored versioned
//    in HrScorecardVersion); the formulas are code, keyed by KPI.
//  • Fairness (8.3): ratios and outcomes only; management delays, confirmed
//    external dependencies and approved leave are taken off the clock and
//    listed with who confirmed them; a KPI with no data is left out and its
//    points spread over the rest; under 60 measurable points → "Insufficient
//    data", no rating; shadow months carry no rating.
//  • Ratings (8.4) inform people. NOTHING here triggers discipline, an
//    improvement plan, a pay change or termination, and the result has no
//    field that could (SCORE_USE_POLICY). Unlike src/lib/kra/scoring.ts it
//    has no payout — that engine is deliberately not reused (DECISIONS D14).
//  • Every number carries the ids of the records it counted (10.5): facts
//    arrive as records with a Ref, and every part keeps them in `groups`.
//  • Operating-discipline indicators (8.2) are shown beside the score and
//    carry zero points.
//
// No database access: server/scorecard-data.ts gathers the facts (DECISIONS D80–D115).
// ============================================================

import { istTime, shiftDayKey } from "./calendar";

// ------------------------------------------------------------
// Records, periods
// ------------------------------------------------------------

/** A source record: the table and id a number opens (spec 10.5). */
export interface Ref {
  type: string;
  id: string;
  label?: string;
}

export interface Period {
  /** "2026-12" */
  key: string;
  /** 00:00 IST on the 1st. */
  start: Date;
  /** 00:00 IST on the 1st of the next month (exclusive). */
  end: Date;
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The IST calendar month "YYYY-MM". */
export function monthPeriod(key: string): Period {
  if (!MONTH_RE.test(key)) throw new Error(`Bad period "${key}" — expected YYYY-MM`);
  const first = `${key}-01`;
  return { key, start: istTime(first, "00:00"), end: istTime(nextMonthKey(key) + "-01", "00:00") };
}

export function nextMonthKey(key: string): string {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export function previousMonthKey(key: string): string {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Dec 2026" */
export function periodLabel(key: string): string {
  return `${MON[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
}

const inPeriod = (at: Date, p: { start: Date; end: Date }) => at >= p.start && at < p.end;

// ------------------------------------------------------------
// Facts: what the loaders hand in. Every fact is one record with its Ref.
// companyId null = applies to every company (e.g. a bench role for all).
// ------------------------------------------------------------

/** Why time is taken off a clock (spec 8.3). */
export type ExclusionKind =
  /** A management clock past due (requisition decision, interview slot, written feedback — spec 6.2). */
  | "MANAGEMENT_DELAY"
  /** A dependency management confirmed (HrTaskExclusion — spec 3.2). */
  | "EXTERNAL_DEPENDENCY"
  /** The person's approved leave. */
  | "LEAVE"
  /** A requisition on hold now (the DB moves its deadlines only on resume — D119). */
  | "ON_HOLD";

/** A stretch of time not attributable to the person, with who confirmed it. */
export interface TimeExclusion {
  /** The record that proves it: the clock, the exclusion, the leave request. */
  ref: Ref;
  kind: ExclusionKind;
  start: Date;
  /** Null = still running. */
  end: Date | null;
  reason: string;
  /** User id, or null when the system measured it (a management clock). */
  confirmedBy: string | null;
}

/** Something with a deadline: done by it or not. */
export interface DeadlineFact {
  ref: Ref;
  companyId: string | null;
  dueAt: Date;
  /** When it was done (server time); null = not done. */
  doneAt: Date | null;
  timeExclusions?: TimeExclusion[];
  /**
   * When this deadline's clock started (join day, raisedAt, KRA month end,
   * assignedAt, clockStartAt). Excluded time before it never moves the
   * deadline (D117). Null/undefined = no lower bound.
   */
  windowStart?: Date | null;
  /** Not counted at all, and listed with the reason (e.g. the employee left before the review fell due — D116). */
  omit?: { kind: "LEFT" | "AWAITING_CONFIRMATION"; reason: string } | null;
}

/** A yes/no outcome decided at a moment (offer accepted or declined; joined or failed to join). */
export interface OutcomeFact {
  ref: Ref;
  companyId: string | null;
  /** Null = not decided yet (not counted anywhere). */
  decidedAt: Date | null;
  success: boolean;
}

/** One record counted at a moment (an interview held, an offer released, a payroll run, a notice). */
export interface CountFact {
  ref: Ref;
  companyId: string | null;
  at: Date;
}

/** The day-90 rating of a hire (spec 6.4 full form). Meets or better counts for KPI 2. */
export type HireRating = "EXCEEDS" | "MEETS" | "BELOW" | "UNSATISFACTORY";

export interface Day90Fact {
  /** The employee. */
  ref: Ref;
  companyId: string | null;
  /** Joining + 90 days. */
  day90At: Date;
  /** Left before day 90 — a failure whatever the rating. */
  left: boolean;
  /** The day-90 review's overall rating; null = not documented yet. */
  rating: HireRating | null;
  reviewRef: Ref | null;
}

export interface BenchRoleFact {
  ref: Ref;
  companyId: string | null;
  target: number;
  /** Active, pre-screened bench entries at the cut-off. */
  activeEntries: Ref[];
}

export interface FilingFact extends DeadlineFact {
  hasProof: boolean;
}

export interface HeadcountFact {
  ref: Ref;
  companyId: string | null;
}

export interface ExitFact {
  ref: Ref;
  companyId: string | null;
  exitAt: Date;
  /** Resignation (voluntary) or not. */
  voluntary: boolean;
  exitInterview: Ref | null;
}

export interface DisciplineActionFact {
  ref: Ref;
  companyId: string | null;
  at: Date;
  /** Has a documented outcome. */
  documented: boolean;
}

export interface GrievanceFact extends DeadlineFact {
  /** POSH: committee-only, never counted or shown here (spec 2.1). */
  restricted?: boolean;
}

/**
 * Everything the 13 KPIs read. A field left undefined means "no source record
 * yet" (the KPI is shown as not measured, never as 0). Loaders may hand in more
 * than the month — each formula picks the records that belong to the period.
 */
export interface ScorecardFacts {
  /** K1: one per requisition — joinDueAt, joinedAt, management clocks as exclusions. */
  positions?: DeadlineFact[];
  /** K2: hires whose day 90 falls in this month or the lookback months. */
  hiresDay90?: Day90Fact[];
  /** K3a: requisitions' first-shortlist deadline (LAUNCH has none). */
  firstShortlists?: DeadlineFact[];
  /** K3b: interviews held and offers released. */
  interviewsHeld?: CountFact[];
  offersReleased?: CountFact[];
  /** K4a: offers decided (accepted = success). K4b: acceptances resolved (joined = success). */
  offerDecisions?: OutcomeFact[];
  joinOutcomes?: OutcomeFact[];
  /** K5a: repeat roles and their bench at the cut-off. K5b: launch requisitions' join deadline. */
  benchRoles?: BenchRoleFact[];
  launchJoins?: DeadlineFact[];
  /** K6 */
  statutoryFilings?: FilingFact[];
  statutoryNotices?: CountFact[];
  /** K7a: payroll input submissions; K7b: runs and corrections after a run. */
  payrollInputs?: DeadlineFact[];
  payrollRuns?: CountFact[];
  payrollCorrections?: CountFact[];
  /** K8: personnel file complete within 7 days of joining. */
  joinerFiles?: DeadlineFact[];
  /** K9: an employee's monthly KRA scored by the 5th. */
  kraClosures?: DeadlineFact[];
  /** K10: day-1 induction and the day 30/60/90 reviews (only those — spec 6.4). */
  inductions?: DeadlineFact[];
  probationReviews?: DeadlineFact[];
  /** K11 */
  headcountOpening?: HeadcountFact[];
  headcountClosing?: HeadcountFact[];
  exits?: ExitFact[];
  /** K12 */
  grievances?: GrievanceFact[];
  disciplinaryActions?: DisciplineActionFact[];
  /** K13: the weekly hiring tracker and the monthly HR report (their checklist items). */
  reportSubmissions?: DeadlineFact[];
}

/** Keep the facts of one company (and those that apply to all). Used for the per-company breakdown. */
export function factsForCompany(f: ScorecardFacts, companyId: string): ScorecardFacts {
  const out: ScorecardFacts = {};
  for (const [k, v] of Object.entries(f) as [keyof ScorecardFacts, { companyId: string | null }[] | undefined][]) {
    if (v) (out as Record<string, unknown>)[k] = v.filter((x) => x.companyId === companyId || x.companyId === null);
  }
  return out;
}

/** Keep the facts of these companies (and those that apply to all) — a viewer who holds only some of the covered companies (A4). */
export function factsForCompanies(f: ScorecardFacts, companyIds: readonly string[]): ScorecardFacts {
  const keep = new Set(companyIds);
  const out: ScorecardFacts = {};
  for (const [k, v] of Object.entries(f) as [keyof ScorecardFacts, { companyId: string | null }[] | undefined][]) {
    if (v) (out as Record<string, unknown>)[k] = v.filter((x) => x.companyId === null || keep.has(x.companyId));
  }
  return out;
}

/** Every company named in the facts. */
export function companiesIn(f: ScorecardFacts): string[] {
  const s = new Set<string>();
  for (const v of Object.values(f) as ({ companyId: string | null }[] | undefined)[]) for (const x of v ?? []) if (x.companyId) s.add(x.companyId);
  return [...s].sort();
}

// ------------------------------------------------------------
// Definition (versioned data) and the KPI registry (code)
// ------------------------------------------------------------

export const KPI_KEYS = [
  "positions_sla",
  "quality_of_hire",
  "shortlist",
  "offer_conversion",
  "bench_launch",
  "statutory",
  "payroll_inputs",
  "documentation",
  "kra_closure",
  "onboarding_reviews",
  "attrition",
  "grievance_discipline",
  "reporting",
] as const;
export type KpiKey = (typeof KPI_KEYS)[number];

export type PartKind =
  /** A share of records that met the bar; higher is better. Half points within `halfBandPp` of target. */
  | "RATIO"
  /** A number where lower is better (interviews per offer, corrections, attrition %): full at or under target, half at or under halfLimit. */
  | "LOWER_BETTER"
  /** Every record must pass; no half points (KPIs 6 and 13). */
  | "PASS_FAIL";

export type PartUnit = "PCT" | "PER_OFFER" | "COUNT";

export interface PartConfig {
  /** Share of the KPI's points (two-part KPIs: 0.5 each — gap default, spec 8.1). */
  share: number;
  /** RATIO: % target; LOWER_BETTER: the full-points ceiling; PASS_FAIL: 100. */
  target: number;
  /** LOWER_BETTER only: half points up to and including this (gap default, spec 8.1). */
  halfLimit?: number | null;
  /** Fewer records than this → "not enough data", left out rather than scored 0. */
  minSample: number;
}

export interface KpiConfig {
  points: number;
  parts: Record<string, PartConfig>;
  /** Formula parameters (e.g. KPI 2's fallback). */
  params?: Record<string, number>;
}

export type Rating = "EXCEEDS" | "MEETS" | "BELOW" | "UNACCEPTABLE";
export const RATING_LABEL: Record<Rating, string> = {
  EXCEEDS: "Exceeds",
  MEETS: "Meets",
  BELOW: "Below expectations",
  UNACCEPTABLE: "Unacceptable — needs management review",
};

export interface ScorecardDefinition {
  version: number;
  kpis: Record<KpiKey, KpiConfig>;
  /** "Half points within 10 percentage points of target" (charter). Inclusive. */
  halfBandPp: number;
  /** Under this many measurable points → "Insufficient data", no rating (spec 8.3). */
  minMeasurablePoints: number;
  /** Highest first; a score at or above `min` gets the rating (spec 8.4). */
  ratingBands: { rating: Rating; min: number }[];
}

/** Spec 8.1 with the charter's gap defaults (open item 2). Version 1. */
export const DEFAULT_SCORECARD: ScorecardDefinition = {
  version: 1,
  halfBandPp: 10,
  minMeasurablePoints: 60,
  ratingBands: [
    { rating: "EXCEEDS", min: 90 },
    { rating: "MEETS", min: 75 },
    { rating: "BELOW", min: 60 },
    { rating: "UNACCEPTABLE", min: 0 },
  ],
  kpis: {
    positions_sla: { points: 20, parts: { all: { share: 1, target: 85, minSample: 1 } } },
    quality_of_hire: { points: 15, parts: { all: { share: 1, target: 85, minSample: 1 } }, params: { minInMonth: 3, lookbackMonths: 3 } },
    shortlist: { points: 5, parts: { a: { share: 0.5, target: 90, minSample: 1 }, b: { share: 0.5, target: 4, halfLimit: 5, minSample: 1 } } },
    offer_conversion: { points: 5, parts: { a: { share: 0.5, target: 80, minSample: 1 }, b: { share: 0.5, target: 90, minSample: 1 } } },
    bench_launch: { points: 5, parts: { a: { share: 0.5, target: 100, minSample: 1 }, b: { share: 0.5, target: 100, minSample: 1 } } },
    statutory: { points: 10, parts: { all: { share: 1, target: 100, minSample: 1 } } },
    payroll_inputs: { points: 5, parts: { a: { share: 0.5, target: 100, minSample: 1 }, b: { share: 0.5, target: 0, halfLimit: 1, minSample: 1 } } },
    documentation: { points: 5, parts: { all: { share: 1, target: 100, minSample: 1 } } },
    kra_closure: { points: 5, parts: { all: { share: 1, target: 100, minSample: 1 } } },
    onboarding_reviews: { points: 5, parts: { all: { share: 1, target: 100, minSample: 1 } } },
    attrition: { points: 5, parts: { a: { share: 0.5, target: 4, halfLimit: 6, minSample: 1 }, b: { share: 0.5, target: 100, minSample: 1 } } },
    grievance_discipline: { points: 5, parts: { all: { share: 1, target: 100, minSample: 1 } } },
    reporting: { points: 10, parts: { all: { share: 1, target: 100, minSample: 1 } } },
  },
};

export type KpiGroup = "RECRUITMENT" | "OPERATIONS" | "PEOPLE" | "REPORTING";
export const KPI_GROUP_LABEL: Record<KpiGroup, string> = {
  RECRUITMENT: "Recruitment",
  OPERATIONS: "HR operations and compliance",
  PEOPLE: "People and performance",
  REPORTING: "Reporting",
};

export interface PartSpec {
  key: string;
  label: string;
  kind: PartKind;
  unit: PartUnit;
}

/** What each KPI is, what it reads and how fairness applies. The formula is in FORMULAS. */
export interface KpiSpec {
  key: KpiKey;
  number: number;
  title: string;
  group: KpiGroup;
  measure: string;
  parts: PartSpec[];
  /** The tables server/scorecard-data.ts reads. */
  sources: string[];
  /** How management delays, approved exclusions and leave are removed (spec 8.3). */
  fairness: string;
}

const one = (label: string, kind: PartKind = "RATIO", unit: PartUnit = "PCT"): PartSpec[] => [{ key: "all", label, kind, unit }];

export const KPI_REGISTRY: KpiSpec[] = [
  {
    key: "positions_sla",
    number: 1,
    title: "Positions closed within SLA",
    group: "RECRUITMENT",
    measure: "Positions joined within the band's deadline ÷ positions due in the month",
    parts: one("Joined within deadline"),
    sources: ["RecRequisition (joinDueAt, joinedAt; held time already added by the DB)", "RecManagementClock (time past due → excluded)"],
    fairness: "Time a management clock (interview slot, written feedback) ran past due is added to the deadline (Phase 4 hrAttributableLateMinutes). A requisition belongs to the month its deadline falls in after that time is added.",
  },
  {
    key: "quality_of_hire",
    number: 2,
    title: "Quality of hire",
    group: "RECRUITMENT",
    measure: "Hires still employed and rated meets expectations at day 90 ÷ hires reaching day 90 in the month",
    parts: one("Employed and meets expectations at day 90"),
    sources: ["Employee (dateOfJoining, status, dateOfExit)", "HrHireReview day 90 (overall rating)", "HrHireLink (hire → requisition, recruiter)"],
    fairness: "Fewer than 3 hires reaching day 90 → the last three months together (spec 8.1). A hire whose day-90 review is not written yet is left out and listed (the manager owns the review; KPI 10 counts the missing review).",
  },
  {
    key: "shortlist",
    number: 3,
    title: "Shortlist speed and quality",
    group: "RECRUITMENT",
    measure: "(a) First shortlists on time; (b) interviews per offer",
    parts: [
      { key: "a", label: "First shortlists on time", kind: "RATIO", unit: "PCT" },
      { key: "b", label: "Interviews per offer", kind: "LOWER_BETTER", unit: "PER_OFFER" },
    ],
    sources: ["RecRequisition (shortlistDueAt, firstShortlistAt)", "RecManagementClock", "RecStageEvent INTERVIEW_HELD", "RecStageEvent to OFFER_RELEASED"],
    fairness: "(a) as KPI 1. (b) counts only interviews held and offers released in the month; no offers → not measured.",
  },
  {
    key: "offer_conversion",
    number: 4,
    title: "Offer conversion",
    group: "RECRUITMENT",
    measure: "(a) Offers accepted ÷ made; (b) joined ÷ accepted",
    parts: [
      { key: "a", label: "Offers accepted", kind: "RATIO", unit: "PCT" },
      { key: "b", label: "Accepted offers that joined", kind: "RATIO", unit: "PCT" },
    ],
    sources: ["RecStageEvent (OFFER_RELEASED, then OFFER_ACCEPTED or any exit)", "RecStageEvent (after OFFER_ACCEPTED: JOINED or any exit)"],
    fairness: "Each offer counts once, in the month it was decided; undecided offers are not counted. (a) after an offer is released, any exit before acceptance counts as not accepted; (b) after acceptance, any exit before joining counts as failed to join (D120).",
  },
  {
    key: "bench_launch",
    number: 5,
    title: "Bench readiness and venue launches",
    group: "RECRUITMENT",
    measure: "(a) Repeat roles holding 3 standby candidates; (b) new-venue Relationship Managers joined within 7 days of signing",
    parts: [
      { key: "a", label: "Repeat roles with a full bench", kind: "RATIO", unit: "PCT" },
      { key: "b", label: "Launch RMs joined within 7 days", kind: "RATIO", unit: "PCT" },
    ],
    sources: ["RecBenchRole (target), RecBenchEntry (active)", "RecRequisition band LAUNCH (joinDueAt from signing, joinedAt)", "RecManagementClock"],
    fairness: "(a) is the bench at the cut-off. (b) as KPI 1.",
  },
  {
    key: "statutory",
    number: 6,
    title: "Statutory compliance",
    group: "OPERATIONS",
    measure: "Filings and payments on or before the due date with proof; no notices or penalties",
    parts: one("All filed on time with proof, no notices", "PASS_FAIL"),
    sources: ["HrStatutoryFiling (dueDate, filedAt, proof)", "HrStatutoryNotice (receivedAt)"],
    fairness: "Pass or fail (charter). Statutory due dates are law: no time is excluded.",
  },
  {
    key: "payroll_inputs",
    number: 7,
    title: "Payroll input accuracy",
    group: "OPERATIONS",
    measure: "(a) Inputs submitted by cut-off; (b) corrections after payroll is run",
    parts: [
      { key: "a", label: "Inputs submitted by cut-off", kind: "RATIO", unit: "PCT" },
      { key: "b", label: "Corrections after the run", kind: "LOWER_BETTER", unit: "COUNT" },
    ],
    sources: ["HrPayrollInputSubmission (cutoffAt, submittedAt)", "HrPayrollRun (run in the month)", "HrPayrollCorrection"],
    fairness: "(b) is measured only in a month with a payroll run; exactly one correction is half points (gap default).",
  },
  {
    key: "documentation",
    number: 8,
    title: "Documentation completeness",
    group: "OPERATIONS",
    measure: "Employees with a complete file within 7 days of joining",
    parts: one("Complete file within 7 days"),
    sources: ["Employee (dateOfJoining)", "HrRequiredDocType (mandatory)", "HrDocument (scope EMPLOYEE)"],
    fairness: "Confirmed external dependencies (e.g. a document the employee must supply, confirmed by management) are taken off the clock.",
  },
  {
    key: "kra_closure",
    number: 9,
    title: "KRA scorecard closure",
    group: "PEOPLE",
    measure: "Employees with a scored monthly KRA by the 5th",
    parts: one("KRA scored by the 5th"),
    sources: ["KraScorecard (submittedAt; employeeId is a User id)", "HrKraDocument (period YYYY-MM)"],
    fairness: "Counted in the month the 5th falls in (November's KRAs in December).",
  },
  {
    key: "onboarding_reviews",
    number: 10,
    title: "Onboarding and probation reviews",
    group: "PEOPLE",
    measure: "Day 1 induction done; day 30, 60 and 90 reviews documented",
    parts: one("Induction and day 30/60/90 reviews documented"),
    sources: ["EmployeeJourney ONBOARDING / JourneyTask (induction)", "HrHireReview milestones 30, 60, 90 (not 7, 15, 180)"],
    fairness: "Items falling due in the month count as done if documented by the end of that month: the review is the manager's to write, HR's to make happen.",
  },
  {
    key: "attrition",
    number: 11,
    title: "Attrition control",
    group: "PEOPLE",
    measure: "(a) Monthly voluntary attrition; (b) exit interviews completed",
    parts: [
      { key: "a", label: "Voluntary attrition", kind: "LOWER_BETTER", unit: "PCT" },
      { key: "b", label: "Exit interviews for resignations", kind: "RATIO", unit: "PCT" },
    ],
    sources: ["Employee (status, dateOfExit)", "HrExitDetail (VOLUNTARY / INVOLUNTARY)", "ExitInterview"],
    fairness: "Attrition = resignations in the month ÷ average of opening and closing headcount. Involuntary exits are listed, not counted.",
  },
  {
    key: "grievance_discipline",
    number: 12,
    title: "Grievance and discipline closure",
    group: "PEOPLE",
    measure: "Grievances closed within 7 working days; disciplinary actions documented",
    parts: one("Closed in 7 working days / documented"),
    sources: ["HrGrievance (raisedAt, closedAt; type DISCIPLINE = disciplinary action)"],
    fairness: "POSH complaints belong to the Internal Committee and are never counted or shown here. Confirmed external dependencies are taken off the clock.",
  },
  {
    key: "reporting",
    number: 13,
    title: "Reporting discipline",
    group: "REPORTING",
    measure: "Weekly hiring tracker by Monday 10:00; monthly HR report by the 5th",
    parts: one("Every report on time", "PASS_FAIL"),
    sources: ["HrChecklistInstance for the seeded items 'weekly hiring tracker' and 'monthly HR report'"],
    fairness: "Pass or fail (charter). A week with no item due (the owner was on leave all week) has nothing to count; deadlines already move off days off (D39).",
  },
];

export const KPI_BY_KEY: Record<KpiKey, KpiSpec> = Object.fromEntries(KPI_REGISTRY.map((k) => [k.key, k])) as Record<KpiKey, KpiSpec>;

/** A definition that can't be scored fairly is refused before it is saved. */
export function checkDefinition(d: ScorecardDefinition): string | null {
  if (!Number.isInteger(d.version) || d.version < 1) return "Version must be a whole number from 1.";
  const keys = Object.keys(d.kpis);
  if (keys.length !== KPI_KEYS.length || KPI_KEYS.some((k) => !d.kpis[k])) return "Every one of the 13 KPIs needs a row.";
  let total = 0;
  for (const spec of KPI_REGISTRY) {
    const c = d.kpis[spec.key];
    if (!(c.points >= 0)) return `KPI ${spec.number}: points can't be negative.`;
    total += c.points;
    const pk = Object.keys(c.parts);
    if (pk.length !== spec.parts.length || spec.parts.some((p) => !c.parts[p.key])) return `KPI ${spec.number}: parts must be ${spec.parts.map((p) => p.key).join(", ")}.`;
    const shares = spec.parts.reduce((s, p) => s + c.parts[p.key].share, 0);
    if (Math.abs(shares - 1) > 1e-9) return `KPI ${spec.number}: part shares must add up to 1.`;
    for (const p of spec.parts) {
      const pc = c.parts[p.key];
      if (!(pc.share > 0)) return `KPI ${spec.number}${p.key === "all" ? "" : ` (${p.key})`}: share must be above 0.`;
      if (!Number.isInteger(pc.minSample) || pc.minSample < 1) return `KPI ${spec.number}: minimum sample is a whole number from 1.`;
      if (p.kind === "RATIO" && !(pc.target > 0 && pc.target <= 100)) return `KPI ${spec.number}: a % target is above 0 and at most 100.`;
      if (p.kind === "LOWER_BETTER") {
        if (!(pc.target >= 0)) return `KPI ${spec.number}: target can't be negative.`;
        if (pc.halfLimit != null && !(pc.halfLimit >= pc.target)) return `KPI ${spec.number}: the half-points limit must be at or above the target.`;
      }
    }
  }
  if (Math.abs(total - 100) > 1e-9) return `Points must add up to 100 (now ${total}).`;
  if (!(d.halfBandPp >= 0 && d.halfBandPp <= 100)) return "The half-points band is 0 to 100 percentage points.";
  if (!(d.minMeasurablePoints >= 0 && d.minMeasurablePoints <= 100)) return "Minimum measurable points is 0 to 100.";
  const b = d.ratingBands;
  if (!b.length || b[b.length - 1].min !== 0) return "The lowest rating band must start at 0.";
  for (let i = 1; i < b.length; i++) if (!(b[i].min < b[i - 1].min)) return "Rating bands must be listed highest first.";
  return null;
}

// ------------------------------------------------------------
// Results
// ------------------------------------------------------------

/** A named list of records behind a number (spec 10.5). */
export interface RecordGroup {
  key: string;
  label: string;
  refs: Ref[];
}

/** A record left out of a number, or time taken off its clock — always shown, with who confirmed it (spec 8.3). */
export interface ExcludedItem {
  item: Ref;
  kind: ExclusionKind | "NOT_YET_DUE" | "DISPUTE_UPHELD" | "AWAITING_REVIEW" | "RESTRICTED" | "LEFT" | "AWAITING_CONFIRMATION" | "INTEGRITY_CONFIRMED";
  reason: string;
  /** The records that justify it (clock, exclusion, leave request, dispute). */
  by: Ref[];
  confirmedBy: string[];
  /** Minutes taken off the clock, for time exclusions. */
  minutes: number | null;
  /** True when the record still counted (time was taken off but it stayed in the period). */
  stillCounted: boolean;
}

export type PartStatus = "MEASURED" | "NO_DATA" | "BELOW_MIN_SAMPLE" | "NO_SOURCE";
export type Band = "FULL" | "HALF" | "ZERO";

export interface PartResult {
  key: string;
  label: string;
  kind: PartKind;
  unit: PartUnit;
  status: PartStatus;
  /** % (PCT), a ratio (PER_OFFER) or a count, rounded for display; null when not measured. */
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  target: number;
  halfLimit: number | null;
  band: Band | null;
  /** Nominal points of this part (KPI points × share). */
  maxPoints: number;
  sample: number;
  groups: RecordGroup[];
  excluded: ExcludedItem[];
  /** The calculation in words, with its numbers. */
  formula: string;
}

export interface KpiResult {
  key: KpiKey;
  number: number;
  title: string;
  group: KpiGroup;
  status: "MEASURED" | "NOT_MEASURED";
  /** Configured points. */
  points: number;
  /** Points earned (a measured part carries the whole KPI when the other part has no data). */
  earned: number | null;
  /** Share of the final score after unmeasured KPIs' points were spread (spec 8.3), %. */
  effectiveWeight: number | null;
  parts: PartResult[];
  note: string | null;
}

/**
 * How scores may be used (spec 0.3, 8.4). Shown on every scorecard and in the
 * settings; the module produces scores and explanations only.
 */
export const SCORE_USE_POLICY =
  "Scores inform decisions. They never automatically trigger disciplinary action, an improvement plan, a pay change or termination.";

export interface ScorecardResult {
  definitionVersion: number;
  periodKey: string;
  asOf: string;
  /** Null = all companies covered. */
  companyId: string | null;
  status: "SCORED" | "INSUFFICIENT_DATA";
  measuredPoints: number;
  earnedPoints: number;
  /** earned ÷ measured × 100, one decimal; null when insufficient. */
  score: number | null;
  /** Null in a shadow month or with insufficient data. */
  rating: Rating | null;
  /** What the rating would be — shown to management in a shadow month only. */
  shadowRating: Rating | null;
  shadow: boolean;
  /** "Unacceptable" asks for a human management review — nothing more (spec 8.4). */
  needsManagementReview: boolean;
  kpis: KpiResult[];
  /** Confirmed integrity findings that changed a record's outcome (spec 9: only confirmed ones may). */
  integrityApplied: { flagId: string; recordId: string; kpiKey?: KpiKey }[];
  /** Upheld disputes that took a record out (spec 8.3). */
  disputesApplied: { disputeId: string; recordId: string; kpiKey?: KpiKey }[];
  usePolicy: string;
}

// ------------------------------------------------------------
// Judging records
// ------------------------------------------------------------

export interface IntegrityInput {
  id: string;
  status: "OPEN" | "EXPLAINED" | "CORRECTED" | "CONFIRMED";
  recordIds: string[];
  /** The flag kind decides which KPIs it may touch (FLAG_KPI_SCOPE, D118). Missing (old stored inputs) = every KPI. */
  kind?: string;
}

export interface DisputeInput {
  id: string;
  recordId: string;
  status: "OPEN" | "UPHELD" | "REJECTED";
  reason: string;
  decidedBy: string | null;
  /** The KPI the dispute was raised under: it takes the record out of that KPI only (D118). Missing (old stored inputs) = every KPI. */
  kpiKey?: string;
}

/**
 * Which KPIs a CONFIRMED integrity flag of each kind may change (D118). A
 * flag changes a record only where the finding says something about that
 * record's outcome:
 *  • BULK_UPDATE — the records changed in the burst may be faked completions: any KPI.
 *  • UNDECLARED_LINK — the acted records are hiring steps (stage events): offer conversion only.
 *  • the rest are conduct or process patterns (a refused edit changed nothing; a
 *    stalled requisition, a duplicate or re-opened task, an EOD mismatch are
 *    not falsified outcomes) and feed no KPI — they are reviewed, not scored.
 * Unknown kinds touch nothing.
 */
export const FLAG_KPI_SCOPE: Record<string, readonly KpiKey[] | "ALL"> = {
  BULK_UPDATE: "ALL",
  UNDECLARED_LINK: ["offer_conversion"],
  CLOSED_RECORD_EDIT_ATTEMPT: [],
  DUPLICATE_TASK: [],
  REPEATED_EXTENSIONS: [],
  REPEATED_REOPEN: [],
  RECRUITMENT_NO_PROGRESS: [],
  EOD_MISMATCH: [],
};

/** Does a flag of this kind apply to this KPI? (missing kind = legacy stored input: yes.) */
export function flagAppliesTo(kind: string | undefined, kpi: KpiKey): boolean {
  if (kind === undefined) return true;
  const scope = FLAG_KPI_SCOPE[kind];
  return scope === "ALL" || (!!scope && scope.includes(kpi));
}

/** Can a confirmed flag of this kind change any KPI at all? (Kinds scoped to none never revise a scorecard.) */
export function flagScoresAnything(kind: string | undefined): boolean {
  if (kind === undefined) return true;
  const scope = FLAG_KPI_SCOPE[kind];
  return scope === "ALL" || (!!scope && scope.length > 0);
}

/** "<rowId>@<what>" → rowId (same rule as server/scorecard-data.ts). */
const rowOf = (id: string) => id.split("@")[0];

export interface ScoreOptions {
  asOf: Date;
  /** First month(s) run in shadow: calculated, shown to management, no rating (spec 8.3). */
  shadow?: boolean;
  /** Only CONFIRMED flags change anything (spec 9). */
  integrityFlags?: IntegrityInput[];
  /** Only UPHELD disputes take a record out. */
  disputes?: DisputeInput[];
  companyId?: string | null;
}

interface Ctx {
  period: Period;
  asOf: Date;
  /** The KPI being scored (null for the discipline indicators). Disputes and flags match on KPI + record (D118). */
  kpi: KpiKey | null;
  flags: IntegrityInput[];
  disputes: DisputeInput[];
  integrityApplied: { flagId: string; recordId: string; kpiKey?: KpiKey }[];
  disputesApplied: { disputeId: string; recordId: string; kpiKey?: KpiKey }[];
}

const MIN = 60_000;

/**
 * Merge stretches of time, clip them to the window [`since`, `until`], and
 * return the total minutes (overlaps count once). Time before the deadline's
 * own clock started never counts (D117).
 */
export function excludedMinutes(ex: Pick<TimeExclusion, "start" | "end">[], until: Date, since?: Date | null): number {
  const lo = since ? since.getTime() : -Infinity;
  const spans = ex
    .map((e) => [Math.max(e.start.getTime(), lo), Math.min((e.end ?? until).getTime(), until.getTime())] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const s of spans) {
    if (cur && s[0] <= cur[1]) cur[1] = Math.max(cur[1], s[1]);
    else {
      if (cur) total += cur[1] - cur[0];
      cur = [s[0], s[1]];
    }
  }
  if (cur) total += cur[1] - cur[0];
  return Math.floor(total / MIN);
}

export type DeadlineVerdict = "MET" | "MISSED" | "NOT_YET_DUE";

export interface JudgedDeadline {
  verdict: DeadlineVerdict;
  /** The deadline after excluded time is added (only as much as was needed). */
  effectiveDueAt: Date;
  /** Minutes late that are the person's. */
  attributableLateMinutes: number;
  /** Minutes taken off the clock (merged). */
  excludedMinutes: number;
}

/**
 * One deadline, judged at `asOf`. Lateness is measured to when it was done (or
 * to `asOf` if not done); excluded time (merged, so an hour counts once) is
 * taken off it. The deadline moves only as far as excluded time was needed.
 * Not done and still inside the moved deadline → not yet due.
 */
export function judgeDeadline(f: Pick<DeadlineFact, "dueAt" | "doneAt" | "timeExclusions" | "windowStart">, asOf: Date): JudgedDeadline {
  const end = f.doneAt && f.doneAt <= asOf ? f.doneAt : asOf;
  const done = !!f.doneAt && f.doneAt <= asOf;
  const late = Math.max(0, Math.floor((end.getTime() - f.dueAt.getTime()) / MIN));
  const ex = excludedMinutes(f.timeExclusions ?? [], end, f.windowStart);
  const used = Math.min(ex, late);
  const attributable = late - used;
  const effectiveDueAt = new Date(f.dueAt.getTime() + used * MIN);
  if (done) return { verdict: attributable > 0 ? "MISSED" : "MET", effectiveDueAt, attributableLateMinutes: attributable, excludedMinutes: used };
  return { verdict: attributable > 0 ? "MISSED" : "NOT_YET_DUE", effectiveDueAt, attributableLateMinutes: attributable, excludedMinutes: used };
}

interface Tally {
  met: Ref[];
  missed: Ref[];
  pending: Ref[];
  excluded: ExcludedItem[];
}

const emptyTally = (): Tally => ({ met: [], missed: [], pending: [], excluded: [] });

/**
 * Left out by an upheld dispute? A dispute names one fact id under one KPI, so
 * it never moves another KPI's fact that comes from the same row (D118).
 */
function disputed(ref: Ref, ctx: Ctx, t: Tally): boolean {
  const d = ctx.disputes.find((x) => x.recordId === ref.id && (x.kpiKey === undefined || x.kpiKey === ctx.kpi));
  if (!d) return false;
  t.excluded.push({ item: ref, kind: "DISPUTE_UPHELD", reason: `Dispute upheld: ${d.reason}`, by: [{ type: "HrScoreDispute", id: d.id }], confirmedBy: d.decidedBy ? [d.decidedBy] : [], minutes: null, stillCounted: false });
  ctx.disputesApplied.push({ disputeId: d.id, recordId: ref.id, ...(ctx.kpi ? { kpiKey: ctx.kpi } : {}) });
  return true;
}

/**
 * The CONFIRMED flag (if any) that turns this met record into a miss: the flag
 * names the fact or its row, and its kind applies to this KPI (D118).
 */
function confirmFinding(ref: Ref, ctx: Ctx): string | null {
  if (!ctx.kpi) return null;
  const row = rowOf(ref.id);
  const fl = ctx.flags.find((x) => flagAppliesTo(x.kind, ctx.kpi!) && x.recordIds.some((r) => r === ref.id || r === row));
  if (!fl) return null;
  ctx.integrityApplied.push({ flagId: fl.id, recordId: ref.id, kpiKey: ctx.kpi });
  return fl.id;
}

function place(ref: Ref, met: boolean, ctx: Ctx, t: Tally) {
  const flagId = met ? confirmFinding(ref, ctx) : null;
  if (flagId) {
    t.missed.push({ ...ref, label: `${ref.label ?? ref.id} (confirmed integrity finding)` });
    // Linked to the flag so the person scored can open it (A3).
    t.excluded.push({ item: ref, kind: "INTEGRITY_CONFIRMED", reason: "Counted as not met: a confirmed integrity finding", by: [{ type: "HrIntegrityFlag", id: flagId, label: "Confirmed integrity finding" }], confirmedBy: [], minutes: null, stillCounted: true });
  } else (met ? t.met : t.missed).push(ref);
}

/** Left out by the loader (D116, D121)? Listed when it falls in the period, never counted. */
function omitted(f: DeadlineFact, ctx: Ctx, t: Tally): boolean {
  if (!f.omit) return false;
  if (inPeriod(f.dueAt, ctx.period)) t.excluded.push({ item: f.ref, kind: f.omit.kind, reason: f.omit.reason, by: [], confirmedBy: [], minutes: null, stillCounted: false });
  return true;
}

/**
 * Deadline records belonging to the period. "ON_TIME": done by the (moved)
 * deadline; a record belongs to the month its moved deadline falls in.
 * "BY_PERIOD_END": records due in the month count as done if done by the end
 * of that month (KPI 10).
 */
function tallyDeadlines(facts: DeadlineFact[], ctx: Ctx, mode: "ON_TIME" | "BY_PERIOD_END" = "ON_TIME", extra?: (f: DeadlineFact) => boolean): Tally {
  const t = emptyTally();
  for (const f of facts) {
    if (omitted(f, ctx, t)) continue;
    if (mode === "BY_PERIOD_END") {
      if (!inPeriod(f.dueAt, ctx.period)) continue;
      if (disputed(f.ref, ctx, t)) continue;
      const done = !!f.doneAt && f.doneAt < ctx.period.end && f.doneAt <= ctx.asOf;
      if (!done && ctx.asOf < ctx.period.end) {
        t.pending.push(f.ref);
        continue;
      }
      place(f.ref, done && (extra ? extra(f) : true), ctx, t);
      continue;
    }
    const j = judgeDeadline(f, ctx.asOf);
    const nominalIn = inPeriod(f.dueAt, ctx.period);
    if (j.verdict === "NOT_YET_DUE") {
      if (nominalIn) {
        t.pending.push(f.ref);
        if (j.excludedMinutes > 0) t.excluded.push(timeExclusionItem(f, j, false));
      }
      continue;
    }
    if (!inPeriod(j.effectiveDueAt, ctx.period)) {
      // Moved into a later month by excluded time: counted there, shown here.
      if (nominalIn && j.excludedMinutes > 0) t.excluded.push(timeExclusionItem(f, j, false));
      continue;
    }
    if (disputed(f.ref, ctx, t)) continue;
    if (j.excludedMinutes > 0) t.excluded.push(timeExclusionItem(f, j, true));
    place(f.ref, j.verdict === "MET" && (extra ? extra(f) : true), ctx, t);
  }
  return t;
}

function timeExclusionItem(f: DeadlineFact, j: JudgedDeadline, stillCounted: boolean): ExcludedItem {
  const ex = f.timeExclusions ?? [];
  const kinds = [...new Set(ex.map((e) => e.kind))];
  return {
    item: f.ref,
    kind: kinds.length === 1 ? kinds[0] : "MANAGEMENT_DELAY",
    reason: `${fmtMinutes(j.excludedMinutes)} taken off the clock: ${ex.map((e) => e.reason).join("; ")}`,
    by: ex.map((e) => e.ref),
    confirmedBy: [...new Set(ex.map((e) => e.confirmedBy ?? "system (measured clock)"))],
    minutes: j.excludedMinutes,
    stillCounted,
  };
}

function fmtMinutes(m: number): string {
  const d = Math.floor(m / (24 * 60));
  const h = Math.floor((m % (24 * 60)) / 60);
  const mm = m % 60;
  return [d ? `${d}d` : "", h ? `${h}h` : "", mm || (!d && !h) ? `${mm}m` : ""].filter(Boolean).join(" ");
}

// ------------------------------------------------------------
// Raw parts → scored parts
// ------------------------------------------------------------

interface RawPart {
  key: string;
  status: PartStatus;
  sample: number;
  /** RATIO / PASS_FAIL: met and total. LOWER_BETTER: num ÷ den. */
  num: number;
  den: number;
  /** PASS_FAIL: did everything pass? */
  pass?: boolean;
  groups: RecordGroup[];
  excluded: ExcludedItem[];
  formula: string;
  note?: string;
}

const g = (key: string, label: string, refs: Ref[]): RecordGroup => ({ key, label, refs });

function ratioPart(key: string, t: Tally, labels: { met: string; missed: string }, source: unknown, what: string): RawPart {
  const total = t.met.length + t.missed.length;
  const groups = [g("met", labels.met, t.met), g("missed", labels.missed, t.missed)];
  if (t.pending.length) groups.push(g("pending", "Not yet due (not counted)", t.pending));
  if (source === undefined) return { key, status: "NO_SOURCE", sample: 0, num: 0, den: 0, groups, excluded: t.excluded, formula: "No source record yet." };
  return {
    key,
    status: total ? "MEASURED" : "NO_DATA",
    sample: total,
    num: t.met.length,
    den: total,
    groups,
    excluded: t.excluded,
    formula: total ? `${t.met.length} of ${total} ${what}` : "Nothing fell due in the period.",
  };
}

function round(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(n * f + Number.EPSILON * f) / f;
}

const EPS = 1e-9;

function scorePart(spec: PartSpec, cfg: PartConfig, raw: RawPart, kpiPoints: number, def: ScorecardDefinition): PartResult & { fraction: number | null } {
  const base = {
    key: spec.key,
    label: spec.label,
    kind: spec.kind,
    unit: spec.unit,
    target: cfg.target,
    halfLimit: spec.kind === "LOWER_BETTER" ? (cfg.halfLimit ?? null) : null,
    maxPoints: kpiPoints * cfg.share,
    sample: raw.sample,
    groups: raw.groups,
    excluded: raw.excluded,
  };
  let status = raw.status;
  if (status === "MEASURED" && raw.sample < cfg.minSample) status = "BELOW_MIN_SAMPLE";
  if (status !== "MEASURED") {
    const why = status === "BELOW_MIN_SAMPLE" ? `Only ${raw.sample} record(s); at least ${cfg.minSample} needed — left out, not scored 0.` : raw.formula;
    return { ...base, status, value: null, numerator: raw.sample ? raw.num : null, denominator: raw.sample ? raw.den : null, band: null, formula: why, fraction: null };
  }
  let band: Band;
  let value: number;
  let targetText: string;
  if (spec.kind === "PASS_FAIL") {
    band = raw.pass ? "FULL" : "ZERO";
    value = raw.den ? round((raw.num / raw.den) * 100, 1) : 0;
    targetText = "pass or fail";
  } else if (spec.kind === "RATIO") {
    value = round((raw.num / raw.den) * 100, 1);
    // Exact comparison on the counts, so 85% is never 84.99999%.
    if (raw.num * 100 >= cfg.target * raw.den - EPS) band = "FULL";
    else if (raw.num * 100 >= (cfg.target - def.halfBandPp) * raw.den - EPS) band = "HALF";
    else band = "ZERO";
    targetText = `target ${cfg.target}%, half points from ${cfg.target - def.halfBandPp}%`;
  } else {
    const v = raw.num / raw.den;
    value = round(v, 2);
    if (raw.num <= cfg.target * raw.den + EPS) band = "FULL";
    else if (cfg.halfLimit != null && raw.num <= cfg.halfLimit * raw.den + EPS) band = "HALF";
    else band = "ZERO";
    const u = spec.unit === "PCT" ? "%" : "";
    targetText = `target ${cfg.target}${u} or less${cfg.halfLimit != null ? `, half points up to ${cfg.halfLimit}${u}` : ""}`;
  }
  const fraction = band === "FULL" ? 1 : band === "HALF" ? 0.5 : 0;
  const shown = spec.kind === "LOWER_BETTER" ? `${value}${spec.unit === "PCT" ? "%" : ""}` : `${value}%`;
  return {
    ...base,
    status,
    value,
    numerator: raw.num,
    denominator: raw.den,
    band,
    formula: `${raw.formula} = ${shown} (${targetText}) → ${band === "FULL" ? "full" : band === "HALF" ? "half" : "no"} points${raw.note ? `. ${raw.note}` : ""}`,
    fraction,
  };
}

function stripFraction(p: PartResult & { fraction: number | null }): PartResult {
  const out: PartResult & { fraction?: number | null } = { ...p };
  delete out.fraction;
  return out;
}

// ------------------------------------------------------------
// The 13 formulas
// ------------------------------------------------------------

type Formula = (f: ScorecardFacts, ctx: Ctx, cfg: KpiConfig) => RawPart[];

const countIn = (xs: CountFact[] | undefined, p: Period, asOf: Date) => (xs ?? []).filter((x) => inPeriod(x.at, p) && x.at <= asOf);

function outcomes(key: string, xs: OutcomeFact[] | undefined, ctx: Ctx, labels: { met: string; missed: string }, what: string): RawPart {
  const t = emptyTally();
  for (const x of xs ?? []) {
    if (!x.decidedAt || !inPeriod(x.decidedAt, ctx.period) || x.decidedAt > ctx.asOf) continue;
    if (disputed(x.ref, ctx, t)) continue;
    place(x.ref, x.success, ctx, t);
  }
  return ratioPart(key, t, labels, xs, what);
}

function deadlineRatio(key: string, xs: DeadlineFact[] | undefined, ctx: Ctx, labels: { met: string; missed: string }, what: string): RawPart {
  return ratioPart(key, tallyDeadlines(xs ?? [], ctx), labels, xs, what);
}

function passFail(key: string, t: Tally, source: unknown, what: string): RawPart {
  const r = ratioPart(key, t, { met: "Passed", missed: "Failed" }, source, what);
  return { ...r, pass: r.status === "MEASURED" && t.missed.length === 0 };
}

const FORMULAS: Record<KpiKey, Formula> = {
  positions_sla: (f, ctx) => [deadlineRatio("all", f.positions, ctx, { met: "Joined within deadline", missed: "Late or not joined" }, "positions joined within deadline")],

  quality_of_hire: (f, ctx, cfg) => {
    const minInMonth = cfg.params?.minInMonth ?? 3;
    const lookback = Math.max(1, cfg.params?.lookbackMonths ?? 3);
    const reached = (from: Date) => (f.hiresDay90 ?? []).filter((h) => h.day90At >= from && h.day90At < ctx.period.end && h.day90At <= ctx.asOf);
    let pool = reached(ctx.period.start);
    let note: string | undefined;
    if (pool.length < minInMonth) {
      let k = ctx.period.key;
      for (let i = 1; i < lookback; i++) k = previousMonthKey(k);
      const wider = reached(monthPeriod(k).start);
      note = `Fewer than ${minInMonth} hires reached day 90 in ${periodLabel(ctx.period.key)} (${pool.length}), so ${periodLabel(k)}–${periodLabel(ctx.period.key)} are used together (${wider.length})`;
      pool = wider;
    }
    const t = emptyTally();
    for (const h of pool) {
      if (disputed(h.ref, ctx, t)) continue;
      if (!h.left && h.rating == null) {
        t.excluded.push({ item: h.ref, kind: "AWAITING_REVIEW", reason: "Still employed; the day-90 review is not written yet (counted under KPI 10).", by: [], confirmedBy: [], minutes: null, stillCounted: false });
        continue;
      }
      place(h.ref, !h.left && (h.rating === "EXCEEDS" || h.rating === "MEETS"), ctx, t);
    }
    const r = ratioPart("all", t, { met: "Employed and meets expectations", missed: "Left, or rated below expectations" }, f.hiresDay90, "hires employed and meeting expectations at day 90");
    return [{ ...r, note, formula: note && r.status !== "MEASURED" ? `${note}. ${r.formula}` : r.formula }];
  },

  shortlist: (f, ctx) => {
    const a = deadlineRatio("a", f.firstShortlists, ctx, { met: "Shortlisted on time", missed: "Late or not shortlisted" }, "first shortlists on time");
    const interviews = countIn(f.interviewsHeld, ctx.period, ctx.asOf);
    const offers = countIn(f.offersReleased, ctx.period, ctx.asOf);
    const groups = [g("interviews", "Interviews held", interviews.map((x) => x.ref)), g("offers", "Offers released", offers.map((x) => x.ref))];
    let b: RawPart;
    if (f.interviewsHeld === undefined || f.offersReleased === undefined) b = { key: "b", status: "NO_SOURCE", sample: 0, num: 0, den: 0, groups, excluded: [], formula: "No source record yet." };
    else if (!offers.length) b = { key: "b", status: "NO_DATA", sample: 0, num: interviews.length, den: 0, groups, excluded: [], formula: `${interviews.length} interview(s) and no offer released in the period — interviews per offer can't be worked out.` };
    else b = { key: "b", status: "MEASURED", sample: offers.length, num: interviews.length, den: offers.length, groups, excluded: [], formula: `${interviews.length} interviews ÷ ${offers.length} offers` };
    return [a, b];
  },

  offer_conversion: (f, ctx) => [
    outcomes("a", f.offerDecisions, ctx, { met: "Accepted", missed: "Declined" }, "offers decided were accepted"),
    outcomes("b", f.joinOutcomes, ctx, { met: "Joined", missed: "Failed to join" }, "accepted offers resolved joined"),
  ],

  bench_launch: (f, ctx) => {
    const t = emptyTally();
    for (const r of f.benchRoles ?? []) {
      if (disputed(r.ref, ctx, t)) continue;
      place({ ...r.ref, label: `${r.ref.label ?? r.ref.id} (${r.activeEntries.length}/${r.target})` }, r.activeEntries.length >= r.target, ctx, t);
    }
    const a = ratioPart("a", t, { met: "Bench full", missed: "Bench short" }, f.benchRoles, "repeat roles hold a full bench");
    a.groups.push(g("entries", "Bench candidates counted", (f.benchRoles ?? []).flatMap((r) => r.activeEntries)));
    const b = deadlineRatio("b", f.launchJoins, ctx, { met: "Joined within 7 days of signing", missed: "Late or not joined" }, "launch RMs joined within 7 days");
    return [a, b];
  },

  statutory: (f, ctx) => {
    const t = tallyDeadlines((f.statutoryFilings ?? []).map((x) => ({ ...x, timeExclusions: [] })), ctx, "ON_TIME", (x) => (x as FilingFact).hasProof);
    const notices = countIn(f.statutoryNotices, ctx.period, ctx.asOf);
    for (const n of notices) t.missed.push({ ...n.ref, label: `${n.ref.label ?? n.ref.id} (notice or penalty)` });
    const source = f.statutoryFilings === undefined && f.statutoryNotices === undefined ? undefined : true;
    return [passFail("all", t, source, "filings on time with proof (notices count as failures)")];
  },

  payroll_inputs: (f, ctx) => {
    const a = deadlineRatio("a", f.payrollInputs, ctx, { met: "Submitted by cut-off", missed: "Late or not submitted" }, "payroll inputs submitted by cut-off");
    const runs = countIn(f.payrollRuns, ctx.period, ctx.asOf);
    const corrections = countIn(f.payrollCorrections, ctx.period, ctx.asOf);
    const groups = [g("runs", "Payroll runs", runs.map((x) => x.ref)), g("corrections", "Corrections after the run", corrections.map((x) => x.ref))];
    let b: RawPart;
    if (f.payrollRuns === undefined || f.payrollCorrections === undefined) b = { key: "b", status: "NO_SOURCE", sample: 0, num: 0, den: 0, groups, excluded: [], formula: "No source record yet." };
    else if (!runs.length) b = { key: "b", status: "NO_DATA", sample: 0, num: 0, den: 0, groups, excluded: [], formula: "No payroll run in the period." };
    else b = { key: "b", status: "MEASURED", sample: runs.length, num: corrections.length, den: 1, groups, excluded: [], formula: `${corrections.length} correction(s) after ${runs.length} run(s)` };
    return [a, b];
  },

  documentation: (f, ctx) => [deadlineRatio("all", f.joinerFiles, ctx, { met: "Complete within 7 days", missed: "Incomplete at day 7" }, "joiners' files complete within 7 days")],

  kra_closure: (f, ctx) => [deadlineRatio("all", f.kraClosures, ctx, { met: "Scored by the 5th", missed: "Late or not scored" }, "employees' KRAs scored by the 5th")],

  onboarding_reviews: (f, ctx) => {
    const facts = [...(f.inductions ?? []), ...(f.probationReviews ?? [])];
    const t = tallyDeadlines(facts, ctx, "BY_PERIOD_END");
    const source = f.inductions === undefined && f.probationReviews === undefined ? undefined : true;
    return [ratioPart("all", t, { met: "Documented", missed: "Not documented by month end" }, source, "inductions and day 30/60/90 reviews documented")];
  },

  attrition: (f, ctx) => {
    const exits = (f.exits ?? []).filter((x) => inPeriod(x.exitAt, ctx.period) && x.exitAt <= ctx.asOf);
    const voluntary: ExitFact[] = [];
    const disputedTally = emptyTally();
    for (const x of exits) if (x.voluntary && !disputed(x.ref, ctx, disputedTally)) voluntary.push(x);
    const opening = f.headcountOpening ?? [];
    const closing = f.headcountClosing ?? [];
    const avg = (opening.length + closing.length) / 2;
    const groups = [
      g("voluntary", "Resignations (counted)", voluntary.map((x) => x.ref)),
      g("involuntary", "Other exits (not counted)", exits.filter((x) => !x.voluntary).map((x) => x.ref)),
      g("opening", "Headcount at the start", opening.map((x) => x.ref)),
      g("closing", "Headcount at the end", closing.map((x) => x.ref)),
    ];
    let a: RawPart;
    if (f.exits === undefined || f.headcountOpening === undefined || f.headcountClosing === undefined) a = { key: "a", status: "NO_SOURCE", sample: 0, num: 0, den: 0, groups, excluded: disputedTally.excluded, formula: "No source record yet." };
    else if (!(avg > 0)) a = { key: "a", status: "NO_DATA", sample: 0, num: 0, den: 0, groups, excluded: disputedTally.excluded, formula: "No headcount in the period." };
    else a = { key: "a", status: "MEASURED", sample: Math.ceil(avg), num: voluntary.length * 100, den: avg, groups, excluded: disputedTally.excluded, formula: `${voluntary.length} resignation(s) ÷ average headcount ${avg} (${opening.length} at the start, ${closing.length} at the end) × 100` };
    const t = emptyTally();
    for (const x of voluntary) place(x.ref, !!x.exitInterview, ctx, t);
    const b = ratioPart("b", t, { met: "Exit interview held", missed: "No exit interview" }, f.exits, "resignations had an exit interview");
    b.groups.push(g("interviews", "Exit interviews", voluntary.flatMap((x) => (x.exitInterview ? [x.exitInterview] : []))));
    return [a, b];
  },

  grievance_discipline: (f, ctx) => {
    // POSH complaints (restricted) are neither counted nor named, not even as a count (spec 2.1).
    const t = tallyDeadlines((f.grievances ?? []).filter((x) => !x.restricted), ctx);
    for (const d of f.disciplinaryActions ?? []) {
      if (!inPeriod(d.at, ctx.period) || d.at > ctx.asOf) continue;
      if (disputed(d.ref, ctx, t)) continue;
      place(d.ref, d.documented, ctx, t);
    }
    const source = f.grievances === undefined && f.disciplinaryActions === undefined ? undefined : true;
    return [ratioPart("all", t, { met: "Closed in 7 working days / documented", missed: "Late, open or undocumented" }, source, "grievances closed in time and disciplinary actions documented")];
  },

  reporting: (f, ctx) => [passFail("all", tallyDeadlines(f.reportSubmissions ?? [], ctx), f.reportSubmissions, "reports on time")],
};

// ------------------------------------------------------------
// The scorecard
// ------------------------------------------------------------

export function ratingFor(score: number, def: ScorecardDefinition): Rating {
  for (const b of def.ratingBands) if (score >= b.min) return b.rating;
  return def.ratingBands[def.ratingBands.length - 1].rating;
}

/**
 * Score one month. Deterministic: the same facts, definition and options give
 * the same result, so a stored snapshot can be recalculated and compared (AC 12).
 */
export function scoreScorecard(facts: ScorecardFacts, periodKey: string, def: ScorecardDefinition, opts: ScoreOptions): ScorecardResult {
  const bad = checkDefinition(def);
  if (bad) throw new Error(`Scorecard definition v${def.version} is invalid: ${bad}`);
  // Sorted by id, so the same inputs in any order give the same result (D123).
  const flags = (opts.integrityFlags ?? []).filter((fl) => fl.status === "CONFIRMED").sort((a, b) => a.id.localeCompare(b.id));
  const disputes = (opts.disputes ?? []).filter((d) => d.status === "UPHELD").sort((a, b) => a.id.localeCompare(b.id));
  const ctx: Ctx = { period: monthPeriod(periodKey), asOf: opts.asOf, kpi: null, flags, disputes, integrityApplied: [], disputesApplied: [] };

  const kpis: KpiResult[] = KPI_REGISTRY.map((spec) => {
    const cfg = def.kpis[spec.key];
    ctx.kpi = spec.key;
    const raws = FORMULAS[spec.key](facts, ctx, cfg);
    const parts = spec.parts.map((ps) => scorePart(ps, cfg.parts[ps.key], raws.find((r) => r.key === ps.key)!, cfg.points, def));
    const measured = parts.filter((p) => p.fraction !== null);
    const shareMeasured = measured.reduce((s, p) => s + cfg.parts[p.key].share, 0);
    const earned = measured.length ? (cfg.points * measured.reduce((s, p) => s + p.fraction! * cfg.parts[p.key].share, 0)) / shareMeasured : null;
    const partial = measured.length > 0 && measured.length < parts.length;
    return {
      key: spec.key,
      number: spec.number,
      title: spec.title,
      group: spec.group,
      status: measured.length ? "MEASURED" : "NOT_MEASURED",
      points: cfg.points,
      earned,
      effectiveWeight: null,
      parts: parts.map(stripFraction),
      note: partial ? `Part ${parts.filter((p) => p.fraction === null).map((p) => p.key).join(", ")} has no data; the measured part carries all ${cfg.points} points.` : raws.find((r) => r.note)?.note ?? null,
    };
  });

  const measuredPoints = kpis.reduce((s, k) => s + (k.status === "MEASURED" ? k.points : 0), 0);
  const earnedPoints = kpis.reduce((s, k) => s + (k.earned ?? 0), 0);
  for (const k of kpis) if (k.status === "MEASURED" && measuredPoints > 0) k.effectiveWeight = round((k.points / measuredPoints) * 100, 2);
  const sufficient = measuredPoints > 0 && measuredPoints >= def.minMeasurablePoints;
  const score = sufficient ? round((earnedPoints / measuredPoints) * 100, 1) : null;
  const computed = score == null ? null : ratingFor(score, def);
  const shadow = !!opts.shadow;
  return {
    definitionVersion: def.version,
    periodKey,
    asOf: opts.asOf.toISOString(),
    companyId: opts.companyId ?? null,
    status: sufficient ? "SCORED" : "INSUFFICIENT_DATA",
    measuredPoints,
    earnedPoints: round(earnedPoints, 4),
    score,
    rating: shadow ? null : computed,
    shadowRating: shadow ? computed : null,
    shadow,
    needsManagementReview: !shadow && computed === "UNACCEPTABLE",
    kpis,
    integrityApplied: ctx.integrityApplied,
    disputesApplied: ctx.disputesApplied,
    usePolicy: SCORE_USE_POLICY,
  };
}

/** The overall scorecard and one per company covered (spec 8.1 breakdown). */
export function scoreWithBreakdown(facts: ScorecardFacts, periodKey: string, def: ScorecardDefinition, opts: Omit<ScoreOptions, "companyId">) {
  return {
    overall: scoreScorecard(facts, periodKey, def, { ...opts, companyId: null }),
    byCompany: companiesIn(facts).map((c) => scoreScorecard(factsForCompany(facts, c), periodKey, def, { ...opts, companyId: c })),
  };
}

/** Months before the first live month are shadow months (spec 8.3: the first full month runs in shadow). */
export function isShadowPeriod(periodKey: string, firstLivePeriodKey: string | null): boolean {
  return firstLivePeriodKey == null || periodKey < firstLivePeriodKey;
}

/**
 * AC 12: recalculate from the stored inputs and compare with the stored result.
 * Returns the differences (empty = it matches).
 */
export function recalculationDifferences(stored: ScorecardResult, recalculated: ScorecardResult): string[] {
  const out: string[] = [];
  const top: (keyof ScorecardResult)[] = ["definitionVersion", "status", "measuredPoints", "earnedPoints", "score", "rating", "shadowRating"];
  for (const k of top) if (JSON.stringify(stored[k]) !== JSON.stringify(recalculated[k])) out.push(`${k}: stored ${JSON.stringify(stored[k])}, recalculated ${JSON.stringify(recalculated[k])}`);
  for (const k of stored.kpis) {
    const r = recalculated.kpis.find((x) => x.key === k.key);
    if (!r) {
      out.push(`KPI ${k.number} missing`);
      continue;
    }
    if (k.earned !== r.earned) out.push(`KPI ${k.number} earned: stored ${k.earned}, recalculated ${r.earned}`);
    for (const p of k.parts) {
      const q = r.parts.find((x) => x.key === p.key);
      const ids = (x: PartResult | undefined) => JSON.stringify(x?.groups.map((gr) => [gr.key, gr.refs.map((ref) => ref.id).sort()]));
      if (ids(p) !== ids(q)) out.push(`KPI ${k.number}${p.key === "all" ? "" : p.key} records differ`);
    }
  }
  return out;
}

// ------------------------------------------------------------
// Operating-discipline indicators (spec 8.2): shown, never scored
// ------------------------------------------------------------

export type ChecklistStatus = "OPEN" | "DONE" | "AUTO_DONE" | "LATE_DONE" | "MISSED";

export interface DisciplineFacts {
  /** Completed HR tasks: dueAt = the current (approved-extension) deadline; doneAt = the submission the verifier accepted. */
  tasks?: DeadlineFact[];
  checklist?: { ref: Ref; companyId: string | null; periodEndsAt: Date; status: ChecklistStatus }[];
  /** Records the person keeps (open tasks, active requisitions): updated within the window or not. */
  crm?: { ref: Ref; companyId: string | null; fresh: boolean }[];
  /** End-of-day reports due (doneAt = submittedAt; null = missing). */
  eod?: DeadlineFact[];
  /** Tasks and their approved extensions. */
  extensions?: { task: Ref; companyId: string | null; extensions: Ref[]; lastAt: Date }[];
}

export interface IndicatorConfig {
  /** Attention when the % falls below this. */
  attentionBelow?: number;
  /** Attention when the count is above this. */
  attentionAbove?: number;
  /** Repeated extensions: how many make "repeated" (spec 9 default 2). */
  minExtensions?: number;
}

export type IndicatorKey = "on_time_tasks" | "checklist" | "crm" | "eod" | "repeated_extensions";

export const INDICATOR_DEFAULTS: Record<IndicatorKey, IndicatorConfig> = {
  on_time_tasks: { attentionBelow: 80 },
  checklist: { attentionBelow: 80 },
  crm: { attentionBelow: 90 },
  eod: { attentionBelow: 90 },
  repeated_extensions: { minExtensions: 2, attentionAbove: 0 },
};

export const INDICATOR_LABEL: Record<IndicatorKey, string> = {
  on_time_tasks: "On-time task completion",
  checklist: "Checklist completion",
  crm: "CRM compliance",
  eod: "End-of-day reports on time",
  repeated_extensions: "Repeatedly extended tasks",
};

export interface IndicatorResult {
  key: IndicatorKey;
  label: string;
  unit: "PCT" | "COUNT";
  value: number | null;
  numerator: number;
  denominator: number;
  /** Always 0 (spec 8.2) unless a later scorecard version adds them. */
  points: 0;
  needsAttention: boolean;
  groups: RecordGroup[];
  excluded: ExcludedItem[];
  formula: string;
}

function pctIndicator(key: IndicatorKey, met: Ref[], missed: Ref[], cfg: IndicatorConfig, labels: [string, string], extra: { groups?: RecordGroup[]; excluded?: ExcludedItem[] } = {}): IndicatorResult {
  const den = met.length + missed.length;
  const value = den ? round((met.length / den) * 100, 1) : null;
  return {
    key,
    label: INDICATOR_LABEL[key],
    unit: "PCT",
    value,
    numerator: met.length,
    denominator: den,
    points: 0,
    needsAttention: value != null && cfg.attentionBelow != null && value < cfg.attentionBelow,
    groups: [g("met", labels[0], met), g("missed", labels[1], missed), ...(extra.groups ?? [])],
    excluded: extra.excluded ?? [],
    formula: den ? `${met.length} of ${den} = ${value}%` : "Nothing in the period.",
  };
}

/** The five discipline indicators for a month. Zero points; they drive exceptions, not the score. */
export function disciplineIndicators(f: DisciplineFacts, periodKey: string, asOf: Date, cfg: Record<IndicatorKey, IndicatorConfig> = INDICATOR_DEFAULTS): IndicatorResult[] {
  const ctx: Ctx = { period: monthPeriod(periodKey), asOf, kpi: null, flags: [], disputes: [], integrityApplied: [], disputesApplied: [] };
  const tasks = tallyDeadlines(f.tasks ?? [], ctx);
  const eod = tallyDeadlines(f.eod ?? [], ctx);
  const checklistIn = (f.checklist ?? []).filter((c) => c.periodEndsAt > ctx.period.start && c.periodEndsAt <= ctx.period.end && c.periodEndsAt <= asOf);
  const onTime = checklistIn.filter((c) => c.status === "DONE" || c.status === "AUTO_DONE");
  const notOnTime = checklistIn.filter((c) => !(c.status === "DONE" || c.status === "AUTO_DONE"));
  const crm = f.crm ?? [];
  const min = cfg.repeated_extensions.minExtensions ?? 2;
  const repeated = (f.extensions ?? []).filter((x) => x.extensions.length >= min && inPeriod(x.lastAt, ctx.period));
  const count = repeated.length;
  return [
    pctIndicator("on_time_tasks", tasks.met, tasks.missed, cfg.on_time_tasks, ["On time", "Late"], { excluded: tasks.excluded }),
    pctIndicator("checklist", onTime.map((c) => c.ref), notOnTime.map((c) => c.ref), cfg.checklist, ["Done on time", "Late or missed"]),
    pctIndicator("crm", crm.filter((c) => c.fresh).map((c) => c.ref), crm.filter((c) => !c.fresh).map((c) => c.ref), cfg.crm, ["Updated in time", "Not updated"]),
    pctIndicator("eod", eod.met, eod.missed, cfg.eod, ["On time", "Late or missing"]),
    {
      key: "repeated_extensions",
      label: INDICATOR_LABEL.repeated_extensions,
      unit: "COUNT",
      value: count,
      numerator: count,
      denominator: (f.extensions ?? []).filter((x) => inPeriod(x.lastAt, ctx.period)).length,
      points: 0,
      needsAttention: cfg.repeated_extensions.attentionAbove != null && count > cfg.repeated_extensions.attentionAbove,
      groups: [g("tasks", `Tasks extended ${min} or more times`, repeated.map((x) => x.task)), g("extensions", "Their extensions", repeated.flatMap((x) => x.extensions))],
      excluded: [],
      formula: `${count} task(s) extended ${min} or more times`,
    },
  ];
}

export type Trend = "UP" | "DOWN" | "FLAT" | "NEW";

/** Direction against the previous month with a value. A change under `flatWithin` is flat. */
export function trendOf(current: number | null, previous: (number | null)[], flatWithin = 1): { trend: Trend; delta: number | null } {
  const prev = [...previous].reverse().find((v) => v != null) ?? null;
  if (current == null || prev == null) return { trend: "NEW", delta: null };
  const delta = round(current - prev, 1);
  return { trend: Math.abs(delta) < flatWithin ? "FLAT" : delta > 0 ? "UP" : "DOWN", delta };
}

/** Day key helper for loaders and tests: the 5th of the month after `periodKey` (KPI 9's due day). */
export function kraDueDayKey(periodKey: string): string {
  return shiftDayKey(`${nextMonthKey(periodKey)}-01`, 4);
}

// ------------------------------------------------------------
// Exit type (KPI 11 and the attrition report share this one rule, 10.5, D177)
// ------------------------------------------------------------
export interface ExitJourneyRow {
  id: string;
  employeeId: string;
  createdAt: Date;
  exitInterview: { id: string } | null;
}

export interface ExitDetailRow {
  journeyId: string;
  exitType: string;
  needsConfirmation: boolean;
  confirmedAt: Date | null;
}

/**
 * A leaver's exit, from their latest offboarding journey and its exit detail:
 * voluntary unless recorded INVOLUNTARY (D92: no recorded type counts as a
 * resignation), and an "involuntary" the HR Head recorded counts only once
 * management confirms it (D121).
 */
export function classifyExit(
  employeeId: string,
  journeys: ExitJourneyRow[],
  details: ExitDetailRow[],
): { voluntary: boolean; unconfirmedInvoluntary: boolean; exitInterview: Ref | null } {
  const latest = journeys.filter((j) => j.employeeId === employeeId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const d = latest ? details.find((x) => x.journeyId === latest.id) : undefined;
  const unconfirmedInvoluntary = d?.exitType === "INVOLUNTARY" && d.needsConfirmation && !d.confirmedAt;
  return {
    voluntary: d?.exitType !== "INVOLUNTARY" || unconfirmedInvoluntary,
    unconfirmedInvoluntary: !!unconfirmedInvoluntary,
    exitInterview: latest?.exitInterview ? { type: "ExitInterview", id: latest.exitInterview.id } : null,
  };
}

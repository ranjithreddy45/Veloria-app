// ============================================================
// HR-ops reports (spec 11) — pure. The eleven reports, what each covers, who
// may read it and who receives it by default; a builder that turns metrics
// into a report model whose tables reconcile with the metrics' record ids
// (AC 13); CSV (Excel-compatible) with formula-injection escaping; and the
// schedule calculator (IST, working-day aware).
//
//  • Every number comes from dashboards.ts computeMetric (one definition per
//    metric, spec 10.5) or, for scorecard KPIs, from scorecard.ts
//    scoreScorecard — never from a second formula here.
//  • A report is built for ONE viewer: metrics the viewer may not see are
//    left out and named in `omitted`; exports therefore respect permissions.
//  • A scheduled delivery carries a title and a link only (spec 2.4); the
//    link opens the report built for the person who opens it.
//
// No database access: stage 2 loads the facts and stores the run log.
// ============================================================

import { HR_DEFAULT_CALENDAR, isWorkingDay, istDayKey, istTime, shiftDayKey, weekdayOf, type WorkCalendar } from "./calendar";
import type { HrOpsRole, Viewer } from "./access";
import {
  ATTENTION_DEFAULTS,
  HR_READ_ROLES,
  PERFORMANCE_ROLES,
  RECRUIT_READ,
  attentionPanel,
  canSeeFact,
  computeMetric,
  dayRange,
  describeMetric,
  drillHref,
  eodRef,
  isVoluntaryExit,
  monthRange,
  openPositionRows,
  previousRange,
  recruitmentBySource,
  traceErrors,
  weekRange,
  employedAt,
  type AttentionSettings,
  type CalendarFor,
  type DashboardFacts,
  type DashboardFilter,
  type DashboardSettings,
  type DateRange,
  type MetricKey,
  type MetricValue,
  type TaskFact,
} from "./dashboards";
import { DEFAULT_SCORECARD, KPI_BY_KEY, RATING_LABEL, SCORE_USE_POLICY, judgeDeadline, scoreScorecard, type KpiKey, type Ref, type ScorecardDefinition, type ScorecardFacts } from "./scorecard";
import { analyseQualityOfHire, qualityMeasures, type Dimension } from "./quality-of-hire";
import { STAGE_LABEL } from "./recruitment";

// ------------------------------------------------------------
// Schedules
// ------------------------------------------------------------

export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY";

export interface ScheduleRule {
  frequency: Frequency;
  /** "HH:MM" IST. */
  time: string;
  /** WEEKLY: 0 = Sunday … 6 = Saturday. */
  weekday?: number;
  /** MONTHLY: 1–28. */
  monthDay?: number;
  /**
   * Skip (daily) or move to the next working day (weekly, monthly) when the
   * day is a weekly off or holiday on the calendar. A weekly or monthly run
   * never moves earlier: the period it reports must be over.
   */
  workingDaysOnly: boolean;
}

export function checkSchedule(r: ScheduleRule): string | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)) return "The time is HH:MM (IST).";
  if (r.frequency === "WEEKLY" && !(Number.isInteger(r.weekday) && r.weekday! >= 0 && r.weekday! <= 6)) return "Pick a weekday.";
  if (r.frequency === "MONTHLY" && !(Number.isInteger(r.monthDay) && r.monthDay! >= 1 && r.monthDay! <= 28)) return "Pick a day of the month from 1 to 28.";
  if (r.frequency !== "WEEKLY" && r.weekday != null) return "Only a weekly schedule has a weekday.";
  if (r.frequency !== "MONTHLY" && r.monthDay != null) return "Only a monthly schedule has a day of the month.";
  return null;
}

/** The day the run actually happens for a nominal day: the same day, or the next working day (at most 6 days later); null = skip. */
function runDayFor(r: ScheduleRule, nominal: string, cal: WorkCalendar): string | null {
  if (!r.workingDaysOnly || isWorkingDay(cal, nominal)) return nominal;
  if (r.frequency === "DAILY") return null;
  for (let i = 1; i <= 6; i++) {
    const d = shiftDayKey(nominal, i);
    if (isWorkingDay(cal, d)) return d;
  }
  return null;
}

/** Nominal days (IST day keys) of the rule from `startDay` onward, in order. */
function* nominalDays(r: ScheduleRule, startDay: string): Generator<string> {
  if (r.frequency === "DAILY") {
    for (let d = startDay; ; d = shiftDayKey(d, 1)) yield d;
  } else if (r.frequency === "WEEKLY") {
    let d = shiftDayKey(startDay, (r.weekday! - weekdayOf(startDay) + 7) % 7);
    for (;; d = shiftDayKey(d, 7)) yield d;
  } else {
    let y = Number(startDay.slice(0, 4));
    let m = Number(startDay.slice(5, 7));
    for (;;) {
      yield `${y}-${String(m).padStart(2, "0")}-${String(r.monthDay!).padStart(2, "0")}`;
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  }
}

/** A run time and the scheduled ("nominal") day it stands for — the day the period is counted from (D174). */
export interface ScheduledRun {
  at: Date;
  nominalDay: string;
}

/**
 * The next `count` runs strictly after `after`, in IST, working-day aware on
 * `cal` (default the HR calendar, spec 2.2; pass holidays in it), each with
 * the nominal day it stands for.
 */
export function nextScheduledRuns(r: ScheduleRule, after: Date, count = 1, cal: WorkCalendar = HR_DEFAULT_CALENDAR): ScheduledRun[] {
  const bad = checkSchedule(r);
  if (bad) throw new Error(bad);
  const out: ScheduledRun[] = [];
  // Start a week back so a weekly/monthly nominal day just before `after` that moved past it is found.
  const start = shiftDayKey(istDayKey(after), r.frequency === "MONTHLY" ? -31 : -7);
  let guard = 0;
  for (const nominal of nominalDays(r, r.frequency === "MONTHLY" ? `${start.slice(0, 7)}-01` : start)) {
    if (++guard > 2000) break;
    const day = runDayFor(r, nominal, cal);
    if (!day) continue;
    const at = istTime(day, r.time);
    if (at > after && !out.some((x) => x.at.getTime() === at.getTime())) out.push({ at, nominalDay: nominal });
    if (out.length >= count) break;
  }
  return out;
}

/** The next `count` run times strictly after `after` (see nextScheduledRuns). */
export function nextRuns(r: ScheduleRule, after: Date, count = 1, cal: WorkCalendar = HR_DEFAULT_CALENDAR): Date[] {
  return nextScheduledRuns(r, after, count, cal).map((x) => x.at);
}

/** The latest run at or before `at`, with its nominal day (the run log's unique key stops a second send). */
export function lastScheduledRun(r: ScheduleRule, at: Date, cal: WorkCalendar = HR_DEFAULT_CALENDAR): ScheduledRun | null {
  const from = new Date(at.getTime() - 40 * 86_400_000);
  const runs = nextScheduledRuns(r, from, 60, cal).filter((x) => x.at <= at);
  return runs.length ? runs[runs.length - 1] : null;
}

/** Is a run due now? The time of the latest run at or before `at`. */
export function lastRunAtOrBefore(r: ScheduleRule, at: Date, cal: WorkCalendar = HR_DEFAULT_CALENDAR): Date | null {
  return lastScheduledRun(r, at, cal)?.at ?? null;
}

// ------------------------------------------------------------
// The eleven reports (spec 11)
// ------------------------------------------------------------

export type ReportKey =
  | "daily_activity"
  | "daily_pending_overdue"
  | "weekly_hr_performance"
  | "weekly_recruitment"
  | "monthly_hr_management"
  | "recruitment_quality"
  | "attrition"
  | "department_manpower"
  | "hr_compliance"
  | "task_delay_accountability"
  | "repeated_process_exceptions";

export type TableKey =
  | "tasks_by_person"
  | "overdue_tasks"
  | "missed_checklist"
  | "missed_by_person"
  | "approvals_overdue"
  | "open_positions"
  | "by_source"
  | "delay_reasons"
  | "stuck_by_stage"
  | "attention"
  | "scorecards"
  | "quality_measures"
  | "quality_by_source"
  | "quality_by_recruiter"
  | "exits"
  | "headcount_by_department"
  | "late_tasks"
  | "repeated_extensions"
  | "reopened_repeatedly"
  | "integrity_flags";

export interface SectionDef {
  title: string;
  metrics?: MetricKey[];
  tables?: TableKey[];
  /** Scorecard KPIs shown part by part, from scoreScorecard (monthly reports). */
  kpis?: KpiKey[];
}

export type PeriodKind = "DAY" | "WEEK" | "MONTH";

export interface ReportDef {
  key: ReportKey;
  title: string;
  purpose: string;
  period: PeriodKind;
  /** Who may open or download it (server-checked; plus metric-level checks inside). */
  audience: HrOpsRole[];
  /** Default delivery (management edits it in /hr-ops/reports). */
  schedule: ScheduleRule;
  recipients: HrOpsRole[];
  /** Seeded as on (the core four) or off (on demand until switched on). */
  activeByDefault: boolean;
  sections: SectionDef[];
}

const MGMT: HrOpsRole[] = ["CEO", "MANAGEMENT"];
const DAILY = (time: string): ScheduleRule => ({ frequency: "DAILY", time, workingDaysOnly: true });
const MONDAY = (time: string): ScheduleRule => ({ frequency: "WEEKLY", weekday: 1, time, workingDaysOnly: true });
const MONTHLY = (day: number, time: string): ScheduleRule => ({ frequency: "MONTHLY", monthDay: day, time, workingDaysOnly: true });

export const REPORTS: ReportDef[] = [
  {
    key: "daily_activity",
    title: "Daily HR activity",
    purpose: "What HR did today: tasks, checklists, recruitment and end-of-day reports.",
    period: "DAY",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"],
    schedule: DAILY("19:45"),
    recipients: MGMT,
    activeByDefault: true,
    sections: [
      { title: "Tasks", metrics: ["tasks_assigned", "tasks_completed", "tasks_completed_on_time", "tasks_on_time_rate", "tasks_due_today"], tables: ["tasks_by_person"] },
      { title: "Checklists and reports", metrics: ["checklist_daily_completion", "checklist_missed", "eod_on_time"] },
      { title: "Recruitment", metrics: ["recruitment_activity_today", "rec_candidates_sourced", "rec_interviews_conducted", "rec_offers_released", "rec_joined"] },
    ],
  },
  {
    key: "daily_pending_overdue",
    title: "Daily pending and overdue",
    purpose: "What is open, late or waiting on a decision this morning.",
    period: "DAY",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"],
    schedule: DAILY("10:15"),
    recipients: ["HR_HEAD", "MANAGEMENT"],
    activeByDefault: true,
    sections: [
      { title: "Tasks", metrics: ["tasks_pending", "tasks_overdue", "tasks_high_priority_pending", "tasks_awaiting_approval", "tasks_without_updates", "tasks_blocked"], tables: ["overdue_tasks"] },
      { title: "Checklists", metrics: ["checklist_missed"], tables: ["missed_checklist"] },
      { title: "Decisions waiting", metrics: ["approvals_overdue"], tables: ["approvals_overdue"] },
    ],
  },
  {
    key: "weekly_hr_performance",
    title: "Weekly HR performance",
    purpose: "The week's task, checklist, CRM and reporting discipline, by person.",
    period: "WEEK",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"],
    schedule: MONDAY("11:00"),
    recipients: ["CEO", "MANAGEMENT", "HR_HEAD"],
    activeByDefault: true,
    sections: [
      { title: "Tasks", metrics: ["tasks_assigned", "tasks_completed", "tasks_completed_on_time", "tasks_on_time_rate", "tasks_rejected_reopened", "tasks_overdue"], tables: ["tasks_by_person", "overdue_tasks"] },
      { title: "Discipline", metrics: ["checklist_daily_completion", "checklist_missed", "crm_compliance", "eod_on_time"], tables: ["missed_by_person"] },
    ],
  },
  {
    key: "weekly_recruitment",
    title: "Weekly recruitment",
    purpose: "Open positions, the funnel, delays and where candidates get stuck.",
    period: "WEEK",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE", "RECRUITER", "AUDITOR"],
    schedule: MONDAY("11:00"),
    recipients: ["HR_HEAD", "RECRUITER", "MANAGEMENT"],
    activeByDefault: true,
    sections: [
      { title: "Positions", metrics: ["rec_open_positions", "rec_days_open", "rec_overdue_positions"], tables: ["open_positions"] },
      {
        title: "Funnel",
        metrics: ["rec_candidates_sourced", "rec_shortlisted", "rec_interviews_scheduled", "rec_interviews_conducted", "rec_no_shows", "rec_offers_released", "rec_offers_accepted", "rec_joined", "rec_failed_to_join", "rec_time_to_hire", "rec_cost_per_hire"],
        tables: ["by_source"],
      },
      { title: "Delays", metrics: ["rec_delay_reasons", "rec_stuck"], tables: ["delay_reasons", "stuck_by_stage"] },
    ],
  },
  {
    key: "monthly_hr_management",
    title: "Monthly HR management",
    purpose: "The month for management: discipline, recruitment, people, the scorecard and what needs attention.",
    period: "MONTH",
    audience: ["CEO", "MANAGEMENT", "AUDITOR"],
    schedule: MONTHLY(3, "11:00"),
    recipients: MGMT,
    activeByDefault: true,
    sections: [
      { title: "Tasks and discipline", metrics: ["tasks_assigned", "tasks_completed", "tasks_on_time_rate", "tasks_overdue", "tasks_rejected_reopened", "checklist_daily_completion", "crm_compliance", "eod_on_time", "approvals_overdue"], tables: ["tasks_by_person"] },
      { title: "Recruitment", metrics: ["rec_open_positions", "rec_overdue_positions", "rec_offers_released", "rec_offers_accepted", "rec_joined", "rec_time_to_hire", "rec_cost_per_hire"] },
      { title: "People", metrics: ["people_headcount_start", "people_joiners", "people_exits", "people_headcount_end"] },
      { title: "Scorecard", tables: ["scorecards"] },
      { title: "Needs attention", tables: ["attention"] },
    ],
  },
  {
    key: "recruitment_quality",
    title: "Recruitment quality",
    purpose: "Quality of hire (day 90, retention, probation, the new employees' own view) by source and recruiter, with sample sizes.",
    period: "MONTH",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"],
    schedule: MONTHLY(3, "11:00"),
    recipients: ["CEO", "MANAGEMENT", "HR_HEAD"],
    activeByDefault: false,
    sections: [
      { title: "Quality of hire", tables: ["quality_measures", "quality_by_source", "quality_by_recruiter"], kpis: ["quality_of_hire", "shortlist", "offer_conversion"] },
      { title: "Speed and cost", metrics: ["rec_time_to_hire", "rec_cost_per_hire", "rec_offers_released", "rec_offers_accepted", "rec_joined", "rec_failed_to_join"] },
    ],
  },
  {
    key: "attrition",
    title: "Attrition",
    purpose: "Who left, resignations against headcount, and exit interviews.",
    period: "MONTH",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"],
    schedule: MONTHLY(3, "11:00"),
    recipients: ["CEO", "MANAGEMENT", "HR_HEAD"],
    activeByDefault: false,
    sections: [{ title: "Attrition", metrics: ["people_headcount_start", "people_headcount_end", "people_exits", "people_exit_interviews"], kpis: ["attrition"], tables: ["exits"] }],
  },
  {
    key: "department_manpower",
    title: "Department-wise manpower",
    purpose: "Headcount, joiners, exits and open positions by department.",
    period: "MONTH",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR", "DEPARTMENT_HEAD"],
    schedule: MONTHLY(3, "11:00"),
    recipients: ["CEO", "MANAGEMENT", "HR_HEAD"],
    activeByDefault: false,
    sections: [{ title: "Manpower", metrics: ["people_headcount_start", "people_joiners", "people_exits", "people_headcount_end", "rec_open_positions"], tables: ["headcount_by_department"] }],
  },
  {
    key: "hr_compliance",
    title: "HR compliance",
    purpose: "Statutory filings, payroll inputs, joiner files, KRA closure and grievance closure, record by record.",
    period: "MONTH",
    audience: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"],
    schedule: MONTHLY(3, "11:00"),
    recipients: ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"],
    activeByDefault: false,
    sections: [{ title: "Compliance", kpis: ["statutory", "payroll_inputs", "documentation", "kra_closure", "grievance_discipline"] }],
  },
  {
    key: "task_delay_accountability",
    title: "Task delay and accountability",
    purpose: "Late and overdue tasks with the explanation, time excluded and who confirmed it; decisions that held work up.",
    period: "MONTH",
    audience: ["CEO", "MANAGEMENT", "AUDITOR"],
    schedule: MONTHLY(3, "11:00"),
    recipients: MGMT,
    activeByDefault: false,
    sections: [
      { title: "Tasks", metrics: ["tasks_completed", "tasks_on_time_rate", "tasks_overdue", "tasks_repeatedly_extended"], tables: ["late_tasks"] },
      { title: "Management decisions", metrics: ["approvals_overdue"], tables: ["approvals_overdue"] },
    ],
  },
  {
    // Spec 11 calls it "repeated process violations"; flags are worded neutrally (spec 9), so the title is too.
    key: "repeated_process_exceptions",
    title: "Repeated process exceptions",
    purpose: "Records that keep needing attention: repeated extensions, repeated reopens, missed checklist days and items flagged for review. Each is a request to look, not a finding.",
    period: "MONTH",
    audience: ["CEO", "MANAGEMENT", "AUDITOR"],
    schedule: MONTHLY(3, "11:00"),
    recipients: MGMT,
    activeByDefault: false,
    sections: [
      { title: "Tasks", metrics: ["tasks_repeatedly_extended", "tasks_reopened_repeatedly"], tables: ["repeated_extensions", "reopened_repeatedly"] },
      { title: "Checklists", metrics: ["checklist_missed"], tables: ["missed_by_person"] },
      { title: "Flagged for review", metrics: ["integrity_flags_raised"], tables: ["integrity_flags"] },
    ],
  },
];

export const REPORT_BY_KEY = Object.fromEntries(REPORTS.map((r) => [r.key, r])) as Record<ReportKey, ReportDef>;

export function canViewReport(v: Viewer, key: ReportKey): boolean {
  const def = REPORT_BY_KEY[key];
  return isReportKey(key) && !!def && v.grants.some((g) => def.audience.includes(g.role));
}

/** Every report key, for z.enum (A7: a crafted key like "constructor" is refused, not looked up). */
export const REPORT_KEYS = REPORTS.map((r) => r.key) as [ReportKey, ...ReportKey[]];

/** Is this one of the eleven reports? (Own keys only — never the object's prototype.) */
export function isReportKey(k: unknown): k is ReportKey {
  return typeof k === "string" && Object.hasOwn(REPORT_BY_KEY, k);
}

/** A9 (D186): a schedule may send a report only to roles that can open it. */
export function checkRecipientRoles(key: ReportKey, roles: readonly HrOpsRole[]): string | null {
  const def = REPORT_BY_KEY[key];
  const bad = roles.filter((r) => !def.audience.includes(r));
  return bad.length ? `These roles can't open "${def.title}", so it can't be sent to them: ${bad.join(", ")}.` : null;
}

/** A8 (D185): the earliest date a recruitment cost may carry. */
export const COST_EARLIEST_DAY = "2020-01-01";

/** The reports this viewer may open, in catalogue order. */
export function reportsFor(v: Viewer): ReportDef[] {
  return REPORTS.filter((r) => canViewReport(v, r.key));
}

/**
 * The period a run reports: daily reports cover their day; weekly and monthly
 * the last complete week or month before it. Counted from the scheduled
 * (nominal) day when given, so a run moved past a weekly off or holiday still
 * reports its own period and none is skipped (D174).
 */
export function rangeForRun(key: ReportKey, runAt: Date, nominalDay?: string): DateRange {
  const def = REPORT_BY_KEY[key];
  const day = nominalDay ?? istDayKey(runAt);
  if (def.period === "DAY") return dayRange(day);
  if (def.period === "WEEK") return previousRange(weekRange(day));
  return previousRange(monthRange(day.slice(0, 7)));
}

/**
 * The "as of" a report is built at (D176): now for a current period; the
 * period's last moment for a past one, so "today" figures (due today, activity
 * today) describe the period's last day rather than the day it is read.
 */
export function reportAsOf(range: DateRange, now: Date): Date {
  return range.to.getTime() <= now.getTime() ? new Date(range.to.getTime() - 1) : now;
}

/** The default period on the reports page for a viewer opening it now. */
export function defaultRange(key: ReportKey, now: Date): DateRange {
  const def = REPORT_BY_KEY[key];
  const day = istDayKey(now);
  if (def.period === "DAY") return dayRange(day);
  if (def.period === "WEEK") return weekRange(day);
  return monthRange(day.slice(0, 7));
}

/** Spec 2.4: a title and a link, never the figures. */
export function deliveryMessage(key: ReportKey, range: DateRange): { title: string; link: string } {
  const def = REPORT_BY_KEY[key];
  return { title: `${def.title}: ${range.label}`, link: `/hr-ops/reports/${key}?range=${encodeURIComponent(`${range.kind}:${range.key}`)}` };
}

/** The outbox key (spec 2.4: record + rule + occurrence + recipient + channel), so a job run twice sends once. */
export function deliveryKey(p: { scheduleId: string; reportKey: ReportKey; range: DateRange; recipientUserId: string; channel: "IN_APP" | "EMAIL" }): string {
  return ["report", p.scheduleId, p.reportKey, `${p.range.kind}:${p.range.key}`, p.recipientUserId, p.channel].join("|");
}

/** R6 (D175): does a grant for `grantCompany` (null = all) receive a schedule for `scheduleCompany` (null = all)? */
export const recipientGrantMatches = (scheduleCompany: string | null, grantCompany: string | null): boolean =>
  scheduleCompany == null || grantCompany == null || grantCompany === scheduleCompany;

/** Recipients by role: holders of any listed role (company scope respected by the caller), each user once. */
export function resolveRecipients(roles: HrOpsRole[], holders: { userId: string; role: HrOpsRole; active?: boolean }[], extraUserIds: string[] = []): string[] {
  const ids = [...holders.filter((h) => roles.includes(h.role) && h.active !== false).map((h) => h.userId), ...extraUserIds];
  return [...new Set(ids)].sort();
}

// ------------------------------------------------------------
// The report model
// ------------------------------------------------------------

export type Cell = string | number | null;

export interface MetricRow {
  key: MetricKey;
  label: string;
  unit: MetricValue["unit"];
  value: number | null;
  previous: number | null;
  delta: number | null;
  /** Point-in-time: no previous figure. */
  snapshot: boolean;
  /** How many records the number opens. */
  records: number;
  formula: string;
  definition: string;
  /** Null when the viewer may see the number but not open the records. */
  href: string | null;
}

export interface TableModel {
  key: TableKey | `kpi_${string}`;
  title: string;
  columns: string[];
  rows: { ref: Ref | null; cells: Cell[] }[];
  total: Cell[] | null;
  /** How the table must agree with metrics: row count, or a column's sum. */
  reconcile: { metric: MetricKey; column: number | "rows" }[];
  note?: string;
}

export interface ReportSection {
  title: string;
  metrics: MetricRow[];
  tables: TableModel[];
}

export interface ReportModel {
  key: ReportKey;
  title: string;
  purpose: string;
  range: DateRange;
  previousRange: DateRange;
  generatedAt: string;
  viewerUserId: string;
  sections: ReportSection[];
  /** Parts left out because this viewer may not see them (named, never shown). */
  omitted: string[];
  /** Every metric computed, with its ids — what reconcileReport and the run log use. */
  metrics: Partial<Record<MetricKey, MetricValue>>;
  footer: string[];
}

export interface ReportFacts extends DashboardFacts {
  /** Phase 5 facts for the scorecard KPIs (monthly reports). */
  scorecardFacts?: ScorecardFacts;
}

export interface BuildOptions {
  settings?: DashboardSettings;
  attention?: AttentionSettings;
  calendarFor?: CalendarFor;
  scorecardDefinition?: ScorecardDefinition;
  /** Department labels for the manpower table. */
  departmentLabel?: (id: string | null) => string;
}

const fmtDate = (d: Date | null | undefined) => (d ? `${istDayKey(d)} ${new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16)}` : "");
const labelOf = (r: Ref) => r.label ?? r.id;
const sumCol = (rows: { cells: Cell[] }[], i: number) => rows.reduce((s, r) => s + (typeof r.cells[i] === "number" ? (r.cells[i] as number) : 0), 0);

function metricRow(m: MetricValue, filter: DashboardFilter): MetricRow {
  const d = describeMetric(m.key);
  return {
    key: m.key,
    label: m.label,
    unit: m.unit,
    value: m.value,
    previous: m.previous?.value ?? null,
    delta: m.delta,
    snapshot: m.snapshot,
    records: m.refs.length,
    formula: m.formula,
    definition: d.definition,
    href: m.drillable ? drillHref({ metric: m.key, filter: { range: filter.range, companyIds: filter.companyIds, departmentIds: filter.departmentIds, locations: filter.locations, people: filter.people, priorities: filter.priorities } }) : null,
  };
}

/** Scorecard facts limited to the companies a viewer covers (null company = all). */
function restrictScorecardFacts(f: ScorecardFacts, allowed: "all" | Set<string>): ScorecardFacts {
  if (allowed === "all") return f;
  const out: Record<string, unknown> = {};
  for (const [k, list] of Object.entries(f)) out[k] = (list as { companyId: string | null }[] | undefined)?.filter((x) => x.companyId == null || allowed.has(x.companyId));
  return out as ScorecardFacts;
}

function companiesFor(v: Viewer, roles: HrOpsRole[]): "all" | Set<string> {
  const g = v.grants.filter((x) => roles.includes(x.role) && x.departmentId == null && x.location == null);
  if (g.some((x) => x.legalEntityId == null)) return "all";
  return new Set(g.map((x) => x.legalEntityId!));
}

/** Grievance figures (KPI 12) only for those who may see grievances; POSH is never in them (D93). */
const GRIEVANCE_READERS: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD"];

interface TableCtx {
  v: Viewer;
  facts: ReportFacts;
  filter: DashboardFilter;
  get: (k: MetricKey) => MetricValue | null;
  opts: BuildOptions;
  omitted: string[];
}

function tasksById(facts: ReportFacts): Map<string, TaskFact> {
  return new Map((facts.tasks ?? []).map((t) => [t.ref.id, t]));
}

/** Each table is built from a metric's refs (so its rows are exactly the counted records) or reconciles with metric totals. */
function buildTable(key: TableKey, c: TableCtx): TableModel | null {
  const { facts, filter } = c;
  const tasks = tasksById(facts);
  switch (key) {
    case "tasks_by_person": {
      const assigned = c.get("tasks_assigned");
      const completed = c.get("tasks_completed");
      const onTime = c.get("tasks_completed_on_time");
      const overdue = c.get("tasks_overdue");
      if (!assigned || !completed || !onTime || !overdue) return null;
      const people = new Map<string, { label: string; cells: number[] }>();
      const add = (m: MetricValue, i: number) => {
        for (const r of m.refs) {
          const t = tasks.get(r.id);
          const k = t?.employeeId ?? "?";
          const row = people.get(k) ?? { label: t?.label ?? k, cells: [0, 0, 0, 0] };
          row.cells[i]++;
          people.set(k, row);
        }
      };
      [assigned, completed, onTime, overdue].forEach(add);
      const rows = [...people.values()].sort((a, b) => a.label.localeCompare(b.label)).map((p) => ({ ref: null, cells: [p.label, ...p.cells] as Cell[] }));
      return {
        key,
        title: "By person",
        columns: ["Person", "Assigned", "Completed", "On time", "Overdue now"],
        rows,
        total: ["Total", sumCol(rows, 1), sumCol(rows, 2), sumCol(rows, 3), sumCol(rows, 4)],
        reconcile: [
          { metric: "tasks_assigned", column: 1 },
          { metric: "tasks_completed", column: 2 },
          { metric: "tasks_completed_on_time", column: 3 },
          { metric: "tasks_overdue", column: 4 },
        ],
      };
    }
    case "overdue_tasks": {
      const m = c.get("tasks_overdue");
      if (!m) return null;
      const rows = m.refs.map((r) => {
        const t = tasks.get(r.id);
        return { ref: r, cells: [labelOf(r), t?.label ?? "", t?.priority ?? "", fmtDate(t?.currentDueAt), t?.latestExplanation?.text ?? "No explanation yet"] as Cell[] };
      });
      return { key, title: "Overdue tasks", columns: ["Task", "Assignee", "Priority", "Due (IST)", "Latest explanation"], rows, total: [`${rows.length} task(s)`, null, null, null, null], reconcile: [{ metric: "tasks_overdue", column: "rows" }] };
    }
    case "missed_checklist": {
      const m = c.get("checklist_missed");
      if (!m) return null;
      const byId = new Map((facts.checklist ?? []).map((x) => [x.ref.id, x]));
      const rows = m.refs.map((r) => {
        const x = byId.get(r.id);
        return { ref: r, cells: [x?.title ?? labelOf(r), x?.label ?? "", x?.periodKey ?? "", x?.missedReason?.text ?? "No reason yet"] as Cell[] };
      });
      return { key, title: "Missed checklist items", columns: ["Item", "Owner", "Period", "Reason"], rows, total: [`${rows.length} item(s)`, null, null, null], reconcile: [{ metric: "checklist_missed", column: "rows" }] };
    }
    case "missed_by_person": {
      const m = c.get("checklist_missed");
      if (!m) return null;
      const byId = new Map((facts.checklist ?? []).map((x) => [x.ref.id, x]));
      const per = new Map<string, number>();
      for (const r of m.refs) {
        const x = byId.get(r.id);
        const k = x?.label ?? x?.employeeId ?? "?";
        per.set(k, (per.get(k) ?? 0) + 1);
      }
      const rows = [...per.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => ({ ref: null, cells: [k, n] as Cell[] }));
      return { key, title: "Missed checklist items by person", columns: ["Person", "Missed"], rows, total: ["Total", sumCol(rows, 1)], reconcile: [{ metric: "checklist_missed", column: 1 }] };
    }
    case "approvals_overdue": {
      const m = c.get("approvals_overdue");
      if (!m) return null;
      const byId = new Map((facts.approvals ?? []).map((x) => [x.ref.id, x]));
      const rows = m.refs.map((r) => {
        const a = byId.get(r.id);
        return { ref: r, cells: [a?.title ?? labelOf(r), a?.approverUserIds.length ? (a.approverLabel ?? "") : "Nobody can decide it", fmtDate(a?.requestedAt), fmtDate(a?.dueAt)] as Cell[] };
      });
      return { key, title: "Decisions overdue", columns: ["Item", "Waiting on", "Waiting since", "Due"], rows, total: [`${rows.length} item(s)`, null, null, null], reconcile: [{ metric: "approvals_overdue", column: "rows" }] };
    }
    case "open_positions": {
      const m = c.get("rec_open_positions");
      if (!m) return null;
      const rows = openPositionRows(c.v, facts, filter).map((p) => ({
        ref: p.ref,
        cells: [p.title, p.band, p.owner, p.positions, p.daysOpen, p.nextDeadline ? `${p.nextDeadline.label} ${istDayKey(p.nextDeadline.dueAt)}` : "All met", p.overdue.length ? "Yes" : "No"] as Cell[],
      }));
      return { key, title: "Open positions", columns: ["Position", "Band", "Owner", "Positions", "Days open", "Next deadline", "Overdue"], rows, total: [`${rows.length} requisition(s)`, null, null, sumCol(rows, 3), null, null, null], reconcile: [{ metric: "rec_open_positions", column: "rows" }] };
    }
    case "by_source": {
      const sourced = c.get("rec_candidates_sourced");
      const joined = c.get("rec_joined");
      if (!sourced || !joined) return null;
      const rows = recruitmentBySource(c.v, facts, filter).map((s) => ({ ref: null, cells: [s.source, s.sourced.length, s.shortlisted.length, s.offersAccepted.length, s.joined.length, s.conversion] as Cell[] }));
      return {
        key,
        title: "Performance by source",
        columns: ["Source", "Sourced", "Shortlisted", "Offers accepted", "Joined", "Joined ÷ sourced %"],
        rows,
        total: ["Total", sumCol(rows, 1), sumCol(rows, 2), sumCol(rows, 3), sumCol(rows, 4), null],
        reconcile: [
          { metric: "rec_candidates_sourced", column: 1 },
          { metric: "rec_shortlisted", column: 2 },
          { metric: "rec_offers_accepted", column: 3 },
          { metric: "rec_joined", column: 4 },
        ],
      };
    }
    case "delay_reasons": {
      const m = c.get("rec_delay_reasons");
      if (!m) return null;
      const byId = new Map((facts.delayFlags ?? []).map((x) => [x.ref.id, x]));
      const rows = m.refs.map((r) => {
        const x = byId.get(r.id);
        return { ref: r, cells: [x ? labelOf(x.requisition) : "", x?.kind ?? "", fmtDate(x?.raisedAt), x?.reason?.text ?? "No reason yet", x?.resolvedAt ? "Resolved" : "Open"] as Cell[] };
      });
      return { key, title: "Reasons for delay", columns: ["Requisition", "Delay", "Raised", "Reason", "State"], rows, total: [`${rows.length} flag(s)`, null, null, null, null], reconcile: [{ metric: "rec_delay_reasons", column: "rows" }] };
    }
    case "stuck_by_stage": {
      const m = c.get("rec_stuck");
      if (!m) return null;
      const rows = m.groups.map((g) => ({ ref: null, cells: [g.label, g.refs.length] as Cell[] }));
      return { key, title: "Where candidates get stuck", columns: ["Stage", "Applications"], rows, total: ["Total", sumCol(rows, 1)], reconcile: [{ metric: "rec_stuck", column: 1 }] };
    }
    case "attention": {
      const panel = attentionPanel(c.v, facts, filter.asOf, { settings: c.opts.attention ?? ATTENTION_DEFAULTS, calendarFor: c.opts.calendarFor, filter });
      if (!panel.allowed) {
        c.omitted.push("Needs attention");
        return null;
      }
      const rows = panel.items.map((i) => ({ ref: i.refs[0] ?? null, cells: [i.impact, i.title, i.responsible.label, i.ageLabel, i.latestExplanation?.text ?? "", i.recommendation] as Cell[] }));
      return { key, title: "Needs attention", columns: ["Impact", "Item", "Responsible", "Open for", "Latest explanation", "Recommended next step"], rows, total: null, reconcile: [], note: panel.message ?? undefined };
    }
    case "scorecards": {
      const aud = { roles: PERFORMANCE_ROLES, self: true, managers: true };
      const list = (facts.scorecards ?? []).filter((p) => canSeeFact(c.v, aud, p));
      if (!list.length && !c.v.grants.some((g) => PERFORMANCE_ROLES.includes(g.role))) {
        c.omitted.push("Scorecard");
        return null;
      }
      const rows = list.map((p) => {
        const cur = p.current;
        const rating = cur ? (cur.status === "INSUFFICIENT_DATA" ? "Insufficient data" : cur.shadow ? `Shadow month (${cur.shadowRating ? RATING_LABEL[cur.shadowRating] : "—"})` : cur.rating ? RATING_LABEL[cur.rating] : "") : "Not scored";
        return { ref: cur?.ref ?? null, cells: [p.label ?? p.employeeId, cur?.score ?? null, rating, p.previous?.score ?? null, p.indicators.filter((i) => i.needsAttention).map((i) => i.label).join("; ")] as Cell[] };
      });
      return { key, title: "Scorecards", columns: ["Person", "Score", "Rating", "Previous month", "Indicators needing attention"], rows, total: null, reconcile: [], note: SCORE_USE_POLICY };
    }
    case "quality_measures": {
      const aud = { roles: HR_READ_ROLES.filter((r) => r !== "VERIFIER") };
      const hires = (facts.hires ?? []).filter((h) => canSeeFact(c.v, aud, { companyId: h.companyId, departmentId: h.departmentId }));
      const ms = qualityMeasures(hires, filter.asOf);
      const rows = ms.map((m) => ({ ref: null, cells: [m.label, m.value, m.numerator, m.denominator] as Cell[] }));
      return { key, title: "Quality of hire", columns: ["Measure", "Value", "Counted", "Out of"], rows, total: null, reconcile: [] };
    }
    case "quality_by_source":
    case "quality_by_recruiter": {
      const dim: Dimension = key === "quality_by_source" ? "source" : "recruiter";
      const aud = { roles: HR_READ_ROLES.filter((r) => r !== "VERIFIER") };
      const hires = (facts.hires ?? []).filter((h) => canSeeFact(c.v, aud, { companyId: h.companyId, departmentId: h.departmentId }));
      const a = analyseQualityOfHire(hires, dim, filter.asOf);
      const rows = a.groups.map((g) => ({ ref: null, cells: [g.label, g.sample, g.measures.find((m) => m.key === "meets90")?.value ?? null, g.rank, g.note ?? ""] as Cell[] }));
      return { key, title: dim === "source" ? "By source" : "By recruiter", columns: [dim === "source" ? "Source" : "Recruiter", "Hires at day 90", "Meets at day 90 %", "Rank", "Note"], rows, total: null, reconcile: [], note: `Groups with fewer than ${a.minSample} hires at day 90 are shown and not ranked.` };
    }
    case "exits": {
      const m = c.get("people_exits");
      if (!m) return null;
      const byId = new Map((facts.people ?? []).map((p) => [p.ref.id, p]));
      const rows = m.refs.map((r) => {
        const p = byId.get(r.id);
        return { ref: r, cells: [labelOf(r), p?.departmentLabel ?? "", p?.exitAt ? istDayKey(p.exitAt) : "", p && isVoluntaryExit(p) ? (p.voluntaryExit == null ? "Resignation (type not recorded)" : "Resignation") : "Other", p?.exitInterview ? "Done" : "Not done"] as Cell[] };
      });
      return { key, title: "Exits", columns: ["Employee", "Department", "Exit date", "Type", "Exit interview"], rows, total: [`${rows.length} exit(s)`, null, null, null, null], reconcile: [{ metric: "people_exits", column: "rows" }] };
    }
    case "headcount_by_department": {
      const start = c.get("people_headcount_start");
      const joiners = c.get("people_joiners");
      const exits = c.get("people_exits");
      const end = c.get("people_headcount_end");
      if (!start || !joiners || !exits || !end) return null;
      const byId = new Map((facts.people ?? []).map((p) => [p.ref.id, p]));
      const dept = (id: string) => byId.get(id)?.departmentId ?? null;
      const label = (d: string | null) => c.opts.departmentLabel?.(d) ?? (d ? (facts.people ?? []).find((p) => p.departmentId === d)?.departmentLabel ?? d : "No department");
      const open = c.get("rec_open_positions");
      const reqDept = new Map((facts.requisitions ?? []).map((r) => [r.ref.id, r.departmentId ?? null]));
      const keys = new Set<string | null>();
      const count = (m: MetricValue | null, of: (id: string) => string | null) => {
        const map = new Map<string | null, number>();
        for (const r of m?.refs ?? []) {
          const d = of(r.id);
          keys.add(d);
          map.set(d, (map.get(d) ?? 0) + 1);
        }
        return map;
      };
      const [s, j, x, e] = [start, joiners, exits, end].map((m) => count(m, dept));
      const o = count(open, (id) => reqDept.get(id) ?? null);
      const rows = [...keys]
        .map((d) => ({ d, l: label(d) }))
        .sort((a, b) => a.l.localeCompare(b.l))
        .map(({ d, l }) => ({ ref: null, cells: [l, s.get(d) ?? 0, j.get(d) ?? 0, x.get(d) ?? 0, e.get(d) ?? 0, open ? (o.get(d) ?? 0) : null] as Cell[] }));
      return {
        key,
        title: "By department",
        columns: ["Department", "At the start", "Joined", "Left", "At the end", "Open positions"],
        rows,
        total: ["Total", sumCol(rows, 1), sumCol(rows, 2), sumCol(rows, 3), sumCol(rows, 4), open ? sumCol(rows, 5) : null],
        reconcile: [
          { metric: "people_headcount_start", column: 1 },
          { metric: "people_joiners", column: 2 },
          { metric: "people_exits", column: 3 },
          { metric: "people_headcount_end", column: 4 },
          ...(open ? [{ metric: "rec_open_positions" as MetricKey, column: 5 }] : []),
        ],
      };
    }
    case "late_tasks": {
      const od = c.get("tasks_overdue");
      const done = c.get("tasks_completed");
      const onTime = c.get("tasks_completed_on_time");
      if (!od || !done || !onTime) return null;
      const onTimeIds = new Set(onTime.refs.map((r) => r.id));
      const lateDone = done.refs.filter((r) => !onTimeIds.has(r.id));
      const rows = [...od.refs.map((r) => ({ r, state: "Overdue" })), ...lateDone.map((r) => ({ r, state: "Completed late" }))].map(({ r, state }) => {
        const t = tasks.get(r.id);
        const j = t ? judgeDeadline({ dueAt: t.currentDueAt, doneAt: t.acceptedSubmissionAt ?? t.completedAt, timeExclusions: t.timeExclusions }, filter.asOf) : null;
        const confirmers = [...new Set((t?.timeExclusions ?? []).map((x) => x.confirmedBy).filter((x): x is string => !!x))].join(", ");
        return { ref: r, cells: [labelOf(r), t?.label ?? "", state, fmtDate(t?.currentDueAt), j ? Math.round((j.attributableLateMinutes / 60) * 10) / 10 : null, j ? Math.round((j.excludedMinutes / 60) * 10) / 10 : null, confirmers, t?.approvedExtensions ?? null, t?.latestExplanation?.text ?? ""] as Cell[] };
      });
      return {
        key,
        title: "Late and overdue tasks",
        columns: ["Task", "Assignee", "State", "Deadline (IST)", "Hours late (theirs)", "Hours excluded", "Exclusion confirmed by", "Extensions", "Latest explanation"],
        rows,
        total: [`${rows.length} task(s)`, null, null, null, null, null, null, null, null],
        reconcile: [],
        note: `${od.refs.length} overdue now + ${lateDone.length} completed late (= completed ${done.refs.length} − on time ${onTime.refs.length}).`,
      };
    }
    case "repeated_extensions": {
      const m = c.get("tasks_repeatedly_extended");
      if (!m) return null;
      const rows = m.refs.map((r) => {
        const t = tasks.get(r.id);
        return { ref: r, cells: [labelOf(r), t?.label ?? "", t?.approvedExtensions ?? null, t?.status ?? ""] as Cell[] };
      });
      return { key, title: "Repeatedly extended tasks", columns: ["Task", "Assignee", "Approved extensions", "Status"], rows, total: [`${rows.length} task(s)`, null, null, null], reconcile: [{ metric: "tasks_repeatedly_extended", column: "rows" }] };
    }
    case "reopened_repeatedly": {
      const m = c.get("tasks_reopened_repeatedly");
      if (!m) return null;
      const rows = m.refs.map((r) => {
        const t = tasks.get(r.id);
        return { ref: r, cells: [labelOf(r), t?.label ?? "", t?.reopenedAt.length ?? null, t?.status ?? ""] as Cell[] };
      });
      return { key, title: "Tasks sent back more than once", columns: ["Task", "Assignee", "Times sent back", "Status"], rows, total: [`${rows.length} task(s)`, null, null, null], reconcile: [{ metric: "tasks_reopened_repeatedly", column: "rows" }] };
    }
    case "integrity_flags": {
      const m = c.get("integrity_flags_raised");
      if (!m) return null;
      const byId = new Map((facts.integrityFlags ?? []).map((x) => [x.ref.id, x]));
      const rows = m.refs.map((r) => {
        const x = byId.get(r.id);
        return { ref: r, cells: [x?.kindLabel ?? x?.kind ?? "", x?.severity ?? "", x?.title ?? labelOf(r), fmtDate(x?.raisedAt), x?.status ?? ""] as Cell[] };
      });
      return { key, title: "Flagged for review", columns: ["Kind", "Severity", "What was seen", "Raised", "Outcome"], rows, total: [`${rows.length} item(s)`, null, null, null, null], reconcile: [{ metric: "integrity_flags_raised", column: "rows" }], note: "A flag asks someone to look; only a confirmed one may affect a score." };
    }
  }
}

/** KPI parts as tables: one row per part with its counts and records, straight from the scorecard engine. */
function kpiTables(kpis: KpiKey[], c: TableCtx): TableModel[] {
  const f = c.facts.scorecardFacts;
  if (!f || c.filter.range.kind !== "MONTH") {
    c.omitted.push("Scorecard KPIs (monthly reports only, once their records exist)");
    return [];
  }
  const allowed = companiesFor(c.v, ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"]);
  const scoped = restrictScorecardFacts(f, allowed);
  const res = scoreScorecard(scoped, c.filter.range.key, c.opts.scorecardDefinition ?? DEFAULT_SCORECARD, { asOf: c.filter.asOf, shadow: true });
  const out: TableModel[] = [];
  for (const k of kpis) {
    if (k === "grievance_discipline" && !c.v.grants.some((g) => GRIEVANCE_READERS.includes(g.role))) {
      c.omitted.push(`KPI ${KPI_BY_KEY[k].number} ${KPI_BY_KEY[k].title}`);
      continue;
    }
    const kr = res.kpis.find((x) => x.key === k)!;
    const rows = kr.parts.map((p) => ({
      ref: null,
      cells: [p.label, p.status === "MEASURED" ? p.value : null, p.numerator, p.denominator, p.groups.map((g) => `${g.label}: ${g.refs.length}`).join("; "), p.formula] as Cell[],
    }));
    out.push({ key: `kpi_${k}`, title: `KPI ${kr.number}: ${kr.title}`, columns: ["Part", "Value", "Counted", "Out of", "Records", "How"], rows, total: null, reconcile: [], note: kr.note ?? undefined });
  }
  return out;
}

/**
 * Build a report for one viewer and period. Returns null when the viewer may
 * not open the report at all.
 */
export function buildReport(key: ReportKey, v: Viewer, facts: ReportFacts, filter: DashboardFilter, opts: BuildOptions = {}): ReportModel | null {
  const def = REPORT_BY_KEY[key];
  if (!def || !canViewReport(v, key)) return null;
  const computeOpts = { settings: opts.settings, calendarFor: opts.calendarFor };
  const cache = new Map<MetricKey, MetricValue | null>();
  const get = (k: MetricKey) => {
    if (!cache.has(k)) cache.set(k, computeMetric(k, v, facts, filter, computeOpts));
    return cache.get(k)!;
  };
  const omitted: string[] = [];
  const ctx: TableCtx = { v, facts, filter, get, opts, omitted };
  const sections: ReportSection[] = def.sections.map((s) => {
    const metrics: MetricRow[] = [];
    for (const k of s.metrics ?? []) {
      const m = get(k);
      if (m) metrics.push(metricRow(m, filter));
      else omitted.push(describeMetric(k).label);
    }
    const tables = [...(s.tables ?? []).map((t) => buildTable(t, ctx)).filter((t): t is TableModel => !!t), ...kpiTables(s.kpis ?? [], ctx)];
    return { title: s.title, metrics, tables };
  });
  const metrics: Partial<Record<MetricKey, MetricValue>> = {};
  for (const [k, m] of cache) if (m) metrics[k] = m;
  const kpiSections = def.sections.some((s) => s.kpis?.length);
  return {
    key,
    title: def.title,
    purpose: def.purpose,
    range: filter.range,
    previousRange: previousRange(filter.range),
    generatedAt: filter.asOf.toISOString(),
    viewerUserId: v.userId,
    sections: sections.filter((s) => s.metrics.length || s.tables.length),
    omitted: [...new Set(omitted)],
    metrics,
    footer: [
      "Generated from CRM records only. Every number opens the records it counts.",
      "Figures marked point-in-time describe the records when the report was made; they have no previous-period figure.",
      ...(kpiSections || def.sections.some((s) => s.tables?.includes("scorecards")) ? [SCORE_USE_POLICY] : []),
    ],
  };
}

/**
 * AC 13: does the report agree with its records? Every metric must trace to
 * its ids (traceErrors), and every table must agree with the metrics it
 * names (row count or column total). Returns the problems (empty = it does).
 */
export function reconcileReport(r: ReportModel): string[] {
  const out: string[] = [];
  for (const m of Object.values(r.metrics)) if (m) out.push(...traceErrors(m));
  for (const s of r.sections) {
    for (const row of s.metrics) {
      const m = r.metrics[row.key];
      if (!m) out.push(`${row.key}: shown but not computed`);
      else if (row.value !== m.value || row.records !== m.refs.length) out.push(`${row.key}: the row says ${row.value} (${row.records} records), the metric ${m.value} (${m.refs.length})`);
    }
    for (const t of s.tables) {
      for (const rc of t.reconcile) {
        const m = r.metrics[rc.metric];
        if (!m) continue;
        const have = rc.column === "rows" ? t.rows.length : sumCol(t.rows, rc.column);
        const want = m.unit === "COUNT" ? m.value : m.refs.length;
        if (have !== want) out.push(`${t.title}: ${rc.column === "rows" ? "rows" : t.columns[rc.column]} total ${have}, ${m.label} is ${want}`);
        if (rc.column === "rows") {
          const ids = new Set(m.refs.map((x) => `${x.type}:${x.id}`));
          if (t.rows.some((row) => !row.ref || !ids.has(`${row.ref.type}:${row.ref.id}`))) out.push(`${t.title}: a row is not one of the counted records`);
        }
      }
      if (t.total) {
        t.total.forEach((cell, i) => {
          if (typeof cell === "number" && i > 0 && cell !== sumCol(t.rows, i)) out.push(`${t.title}: total of ${t.columns[i]} is ${cell}, the rows add up to ${sumCol(t.rows, i)}`);
        });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------
// CSV (Excel opens it: UTF-8 with BOM, CRLF line ends)
// ------------------------------------------------------------

/**
 * One CSV cell. Text that a spreadsheet would run as a formula — starting
 * with = + - @, or a tab or carriage return — gets a leading apostrophe
 * (OWASP CSV injection). Numbers stay numbers, so -3 is still a number.
 * Quotes, commas and line breaks are quoted.
 */
export function csvCell(v: Cell | boolean | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_BOM = "\uFEFF";

export function toCsv(headers: string[], rows: (Cell | boolean | undefined)[][], opts: { bom?: boolean } = {}): string {
  const lines = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  return (opts.bom === false ? "" : CSV_BOM) + lines.join("\r\n") + "\r\n";
}

/** The whole report as one CSV: a heading block, then each section's figures and tables. Records are listed by id, never by detail. */
export function reportToCsv(r: ReportModel): string {
  const rows: Cell[][] = [];
  rows.push([r.title], ["Period", r.range.label], ["Compared with", r.previousRange.label], ["Generated (UTC)", r.generatedAt]);
  if (r.omitted.length) rows.push(["Not included for you", r.omitted.join("; ")]);
  for (const s of r.sections) {
    rows.push([], [s.title]);
    if (s.metrics.length) {
      rows.push(["Figure", "Value", "Previous period", "Change", "Records", "How"]);
      for (const m of s.metrics) rows.push([m.label, m.value, m.snapshot ? "Point in time" : m.previous, m.snapshot ? null : m.delta, m.records, m.formula]);
    }
    for (const t of s.tables) {
      rows.push([], [t.title], ["Record id", ...t.columns]);
      for (const row of t.rows) rows.push([row.ref ? `${row.ref.type}:${row.ref.id}` : "", ...row.cells]);
      if (t.total) rows.push(["", ...t.total]);
      if (t.note) rows.push(["", t.note]);
    }
  }
  rows.push([]);
  for (const f of r.footer) rows.push([f]);
  const width = Math.max(...rows.map((x) => x.length), 1);
  const [head, ...rest] = rows.map((x) => [...x, ...Array(width - x.length).fill(null)]);
  return toCsv(head.map((x) => (x == null ? "" : String(x))), rest);
}

/** A drill-down list as CSV (the same records the number opened). */
export function recordsToCsv(m: MetricValue): string {
  return toCsv(["Record type", "Record id", "Label", ...(m.samples.length ? ["Value"] : [])], m.refs.map((r) => [r.type, r.id, r.label ?? "", ...(m.samples.length ? [m.samples.find((s) => s.ref.id === r.id && s.ref.type === r.type)?.value ?? null] : [])]));
}

/** For the run log: each metric's value and its sorted ids, so a later check can show the report matched its records (AC 13). */
/** The records a report's tables list (what a reader sees by name), for the view log (A3). */
export function reportRowRefs(r: ReportModel): Ref[] {
  return r.sections.flatMap((s) => s.tables.flatMap((t) => t.rows.map((row) => row.ref).filter((x): x is Ref => !!x)));
}

export function runDigest(r: ReportModel): Record<string, { value: number | null; ids: string[] }> {
  const out: Record<string, { value: number | null; ids: string[] }> = {};
  for (const [k, m] of Object.entries(r.metrics)) if (m) out[k] = { value: m.value, ids: m.refs.map((x) => `${x.type}:${x.id}`).sort() };
  return out;
}

// ------------------------------------------------------------
// Recruitment costs (cost per hire, spec 10.2; D157). Never a salary or offer figure.
// ------------------------------------------------------------
export const COST_KINDS = ["AGENCY", "JOB_BOARD", "REFERRAL_BONUS", "ASSESSMENT", "ADVERTISING", "OTHER"] as const;
export type CostKind = (typeof COST_KINDS)[number];
export const COST_KIND_LABEL: Record<CostKind, string> = {
  AGENCY: "Agency fee",
  JOB_BOARD: "Job board",
  REFERRAL_BONUS: "Referral bonus",
  ASSESSMENT: "Assessment",
  ADVERTISING: "Advertising",
  OTHER: "Other",
};

/** Labels for the stuck-stage and recruitment readers (re-exported for screens). */
export { STAGE_LABEL, RECRUIT_READ, eodRef, employedAt };

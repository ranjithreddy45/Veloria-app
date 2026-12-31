// ============================================================
// HR-ops dashboards (spec 10) — pure. One metric registry for the HR
// management dashboard (10.1), the recruitment dashboard (10.2), the CEO's
// "Management Attention Required" panel (10.3) and the individual view (10.4).
//
//  • ONE definition per metric (10.5). Dashboards, reports (reports.ts) and
//    drill-down pages all call computeMetric(); the scorecard's own numbers
//    stay in scorecard.ts and are shown from there, never re-derived.
//  • Every number carries the records it counted. A count is refs.length; a
//    percentage is (met group) ÷ refs; an average is the mean of `samples`,
//    one per ref. traceErrors() checks this for any metric (AC 17).
//  • Access is decided here from the server-built Viewer (access.ts): each
//    fact is kept only if the viewer may see it, BEFORE anything is counted,
//    so a number never includes records its drill-down would hide (spec 2.1).
//    POSH complaints are only ever seen by the POSH committee; a grievance
//    about a person is never shown to that person; no metric shows a salary.
//  • Snapshot metrics ("pending now") describe the facts as loaded — they
//    have no previous-period figure. Flow metrics (things that happened in
//    the range) are compared with the previous range of the same kind.
//
// No database access: the stage-2 loaders gather the facts (server/dashboard-data.ts; DECISIONS D136–D172).
// ============================================================

import { HR_DEFAULT_CALENDAR, addWorkingDays, istDayKey, istTime, shiftDayKey, workingDaysBetween, weekdayOf, type WorkCalendar } from "./calendar";
import { grantCovers, holdsAnywhere, type Grant, type HrOpsRole, type Viewer } from "./access";
import { isoWeekKey } from "./checklist";
import { OPEN_STATUSES, isOverdue, type HrTaskStatus } from "./task-machine";
import { ACTIVE_REQ, DELAY_LABEL, STAGE_LABEL, deadlineStates, isExitStage, stageRank, type AnyStage, type Band, type DeadlineKind, type ReqStatus, type SpecStage } from "./recruitment";
import { judgeDeadline, monthPeriod, periodLabel, previousMonthKey, type IndicatorResult, type Rating, type RecordGroup, type Ref, type TimeExclusion } from "./scorecard";
import { qualityMeasures, type HireOutcome } from "./quality-of-hire";

// ------------------------------------------------------------
// Periods
// ------------------------------------------------------------

export type RangeKind = "DAY" | "WEEK" | "MONTH" | "CUSTOM";

export interface DateRange {
  kind: RangeKind;
  /** "2026-12-21", "2026-W52", "2026-12", or "2026-12-01..2026-12-15". */
  key: string;
  /** 00:00 IST of the first day. */
  from: Date;
  /** 00:00 IST of the day after the last day (exclusive). */
  to: Date;
  label: string;
}

const DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayText = (k: string) => `${Number(k.slice(8, 10))} ${MON[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;

/** A real calendar day as YYYY-MM-DD (not 2026-02-30). */
export function isDayKey(k: unknown): k is string {
  return typeof k === "string" && DAY_RE.test(k) && shiftDayKey(k, 0) === k;
}

function checkDay(k: string): void {
  if (!isDayKey(k)) throw new Error(`Bad day "${k}" — expected YYYY-MM-DD`);
}

export function dayRange(dayKey: string): DateRange {
  checkDay(dayKey);
  return { kind: "DAY", key: dayKey, from: istTime(dayKey, "00:00"), to: istTime(shiftDayKey(dayKey, 1), "00:00"), label: dayText(dayKey) };
}

/** The Monday-to-Sunday week containing the day (ISO weeks, as checklists). */
export function weekRange(dayKey: string): DateRange {
  checkDay(dayKey);
  const monday = shiftDayKey(dayKey, 1 - (weekdayOf(dayKey) || 7));
  const sunday = shiftDayKey(monday, 6);
  return { kind: "WEEK", key: isoWeekKey(dayKey), from: istTime(monday, "00:00"), to: istTime(shiftDayKey(sunday, 1), "00:00"), label: `Week of ${dayText(monday)}` };
}

export function monthRange(periodKey: string): DateRange {
  const p = monthPeriod(periodKey);
  return { kind: "MONTH", key: periodKey, from: p.start, to: p.end, label: periodLabel(periodKey) };
}

/** First and last IST day, both included. At most 400 days. */
export function customRange(firstDay: string, lastDay: string): DateRange {
  checkDay(firstDay);
  checkDay(lastDay);
  if (lastDay < firstDay) throw new Error("The range ends before it starts.");
  const from = istTime(firstDay, "00:00");
  const to = istTime(shiftDayKey(lastDay, 1), "00:00");
  if (to.getTime() - from.getTime() > 400 * 86_400_000) throw new Error("A range is at most 400 days.");
  return { kind: "CUSTOM", key: `${firstDay}..${lastDay}`, from, to, label: `${dayText(firstDay)} – ${dayText(lastDay)}` };
}

/** The range of the same kind just before (spec 11: comparison with the previous period). A custom range → the same number of days before it. */
export function previousRange(r: DateRange): DateRange {
  if (r.kind === "DAY") return dayRange(shiftDayKey(r.key, -1));
  if (r.kind === "WEEK") return weekRange(shiftDayKey(istDayKey(r.from), -7));
  if (r.kind === "MONTH") return monthRange(previousMonthKey(r.key));
  const days = Math.round((r.to.getTime() - r.from.getTime()) / 86_400_000);
  const first = istDayKey(r.from);
  return customRange(shiftDayKey(first, -days), shiftDayKey(first, -1));
}

/** Parse "2026-12-21" / "2026-W52"-style input from a drill-down link back into a range. */
export function parseRange(kind: string, key: string): DateRange {
  if (kind === "DAY") return dayRange(key);
  if (kind === "MONTH") return monthRange(key);
  if (kind === "WEEK") {
    const m = /^(\d{4})-W(\d{2})$/.exec(key);
    if (!m) throw new Error(`Bad week "${key}"`);
    // The Thursday of ISO week 1 is in the first week of January; walk from 4 Jan.
    const jan4 = `${m[1]}-01-04`;
    const day = shiftDayKey(jan4, (Number(m[2]) - 1) * 7);
    const r = weekRange(day);
    if (r.key !== key) throw new Error(`Bad week "${key}"`);
    return r;
  }
  if (kind === "CUSTOM") {
    const [a, b] = key.split("..");
    return customRange(a ?? "", b ?? "");
  }
  throw new Error(`Bad range kind "${kind}"`);
}

const inRange = (at: Date | null | undefined, r: { from: Date; to: Date }) => !!at && at >= r.from && at < r.to;

// ------------------------------------------------------------
// Facts: what the loaders hand in. Every fact is one record with its Ref and
// the dimensions the filters and the access check use.
// ------------------------------------------------------------

export interface Dims {
  /** LegalEntity id; null = applies to every company (e.g. a bench role for all). */
  companyId: string | null;
  departmentId?: string | null;
  location?: string | null;
  /** The person accountable (assignee, owner) — Employee id. */
  employeeId?: string | null;
  /** The person accountable — User id (requisition owners, approvers). */
  userId?: string | null;
}

export type TaskPriority = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export const PRIORITIES: readonly TaskPriority[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

/** The latest written explanation for a delay: a task's delay explanation, a requisition's delay reason, a missed-day reason. */
export interface Explanation {
  text: string;
  at: Date;
  ref: Ref;
}

export interface TaskFact extends Dims {
  ref: Ref;
  employeeId: string;
  label?: string;
  priority: TaskPriority;
  status: HrTaskStatus;
  assignedAt: Date;
  /** The current (approved) deadline. */
  currentDueAt: Date;
  /** The submission the verifier accepted (or auto-verified); null until completed. */
  acceptedSubmissionAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  /** The last update by a person (status, progress, evidence, extension request); assignedAt if none. */
  lastUpdateAt: Date;
  /** Each time a verifier sent it back or management reopened it. */
  reopenedAt: Date[];
  approvedExtensions: number;
  pendingExtension: boolean;
  /** Confirmed external dependencies and approved leave (as the scorecard). */
  timeExclusions?: TimeExclusion[];
  latestExplanation?: Explanation | null;
  /** The delay form's "management intervention required" was answered yes and is not yet dealt with. */
  managementHelpRequested?: boolean;
}

export type ChecklistStatus = "OPEN" | "DONE" | "AUTO_DONE" | "LATE_DONE" | "MISSED";

export interface ChecklistFact extends Dims {
  ref: Ref;
  employeeId: string;
  label?: string;
  title: string;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  periodKey: string;
  dueAt: Date;
  periodEndsAt: Date;
  status: ChecklistStatus;
  /** One of the scorecard-dependent seed items (spec 5.2). */
  scorecardItem?: boolean;
  /** The owner's missed-day reason (D42), if written. */
  missedReason?: Explanation | null;
}

export interface RequisitionFact extends Dims {
  ref: Ref;
  /** Owner (User id). */
  userId: string;
  ownerLabel?: string;
  title: string;
  band: Band;
  status: ReqStatus;
  positions: number;
  approvedAt: Date | null;
  clockStartAt: Date | null;
  shortlistDueAt: Date | null;
  offerDueAt: Date | null;
  joinDueAt: Date | null;
  firstShortlistAt: Date | null;
  offersAcceptedAt: Date | null;
  joinedAt: Date | null;
  heldAt: Date | null;
  closedAt: Date | null;
  /** The last meaningful activity (D52), or approval / resume if later. */
  lastActivityAt: Date;
  latestDelayReason?: Explanation | null;
}

export type RecEventKind = "ADDED" | "STAGE" | "EXIT" | "INTERVIEW_HELD" | "OFFER" | "POOL_STAGE";

export interface RecEventFact extends Dims {
  /** RecStageEvent. */
  ref: Ref;
  candidate: Ref;
  application: Ref | null;
  requisitionId: string | null;
  kind: RecEventKind;
  toStage: AnyStage | null;
  exitKind: AnyStage | null;
  at: Date;
  /** The candidate's source (performance by source). */
  source: string | null;
  meaningful: boolean;
}

export interface InterviewFact extends Dims {
  /** RecInterview. */
  ref: Ref;
  candidate: Ref;
  createdAt: Date;
  scheduledAt: Date;
  status: "SCHEDULED" | "COMPLETED" | "CANCELLED" | "NO_SHOW";
}

export interface ApplicationFact extends Dims {
  /** RecApplication. */
  ref: Ref;
  candidate: Ref;
  stage: AnyStage;
  /** When it reached its current stage (the last stage event). */
  stageSince: Date;
  source: string | null;
}

export interface DelayFlagFact extends Dims {
  /** RecDelayFlag. */
  ref: Ref;
  requisition: Ref;
  kind: DeadlineKind | "INACTIVE";
  raisedAt: Date;
  resolvedAt: Date | null;
  reason: Explanation | null;
}

/** A recruitment cost (minimum record, DATA_MODEL Phase 6: HrRecruitmentCost, D143). Never a salary. */
export interface CostFact extends Dims {
  ref: Ref;
  at: Date;
  amount: number;
  requisitionId: string | null;
  kind: string;
}

/** One end-of-day report that was due (D44). A missing report has no row, so its ref is the key `EodDue:<employeeId>|<dayKey>`. */
export interface EodDueFact extends Dims {
  employeeId: string;
  label?: string;
  dayKey: string;
  dueAt: Date;
  submittedAt: Date | null;
  report: Ref | null;
}

export type ApprovalKind = "VERIFICATION" | "EXTENSION" | "REQUISITION" | "OFFER" | "SKIP_STAGE" | "CONFLICT_REVIEW" | "CORRECTION" | "CHECKLIST_VERIFICATION";

export interface ApprovalFact extends Dims {
  ref: Ref;
  kind: ApprovalKind;
  title: string;
  /** Who may decide it now; empty = nobody (e.g. "No verifier assigned", D11). */
  approverUserIds: string[];
  approverLabel?: string;
  /** A task verification decided by management because no Verifier is named (D189). */
  verifierFallback?: boolean;
  requestedAt: Date;
  dueAt: Date;
  subject: Ref;
}

export interface GrievanceFact extends Dims {
  ref: Ref;
  code: string;
  type: "GENERAL" | "DISCIPLINE" | "POSH";
  /** POSH and anything marked restricted: Internal Committee only. */
  restricted: boolean;
  /** The person complained about — never shown the grievance (spec 2.1). */
  aboutEmployeeId: string | null;
  handlerUserId: string | null;
  handlerLabel?: string;
  raisedAt: Date;
  dueAt: Date;
  closedAt: Date | null;
}

export interface AttendanceIssueFact extends Dims {
  /** Regularization (or another attendance-correction request). */
  ref: Ref;
  employeeId: string;
  raisedAt: Date;
  resolvedAt: Date | null;
}

export interface JoinerFileFact extends Dims {
  /** Employee. */
  ref: Ref;
  employeeId: string;
  /** Joining day + 7 days, 23:59 IST (KPI 8). */
  dueAt: Date;
  completeAt: Date | null;
  missingDocs: number;
}

export interface ConflictFact extends Dims {
  /** RecConflict (open hard match) or HrIntegrityFlag (UNDECLARED_LINK). */
  ref: Ref;
  candidate: Ref;
  /** The matched staff login — never shown the item (D61, D78). */
  matchedUserId: string | null;
  raisedAt: Date;
  /** The matched person already evaluated, approved or decided for the candidate. */
  acted: boolean;
}

export interface ScoreSnapshot {
  /** HrScorecardSnapshot. */
  ref: Ref;
  periodKey: string;
  score: number | null;
  rating: Rating | null;
  shadowRating: Rating | null;
  shadow: boolean;
  status: "SCORED" | "INSUFFICIENT_DATA";
}

/** One scored person (an HR Head, D95). */
export interface ScoreFact extends Dims {
  employeeId: string;
  userId: string;
  label?: string;
  current: ScoreSnapshot | null;
  previous: ScoreSnapshot | null;
  indicators: IndicatorResult[];
}

export interface PersonFact extends Dims {
  /** Employee. */
  ref: Ref;
  employeeId: string;
  userId: string | null;
  label?: string;
  departmentLabel?: string | null;
  joinedAt: Date | null;
  exitAt: Date | null;
  /** Resignation (null while employed; no recorded type counts as voluntary, D92). */
  voluntaryExit: boolean | null;
  exitInterview: Ref | null;
  reportingManagerId: string | null;
}

/** An integrity flag (Phase 5, HrIntegrityFlag). Neutral title only. */
export interface IntegrityFlagFact extends Dims {
  ref: Ref;
  kind: string;
  kindLabel?: string;
  severity: "LOW" | "MEDIUM" | "HIGH";
  status: "OPEN" | "EXPLAINED" | "CORRECTED" | "CONFIRMED";
  raisedAt: Date;
  title: string;
}

export interface DashboardFacts {
  tasks?: TaskFact[];
  checklist?: ChecklistFact[];
  requisitions?: RequisitionFact[];
  recEvents?: RecEventFact[];
  interviews?: InterviewFact[];
  applications?: ApplicationFact[];
  delayFlags?: DelayFlagFact[];
  costs?: CostFact[];
  eod?: EodDueFact[];
  approvals?: ApprovalFact[];
  grievances?: GrievanceFact[];
  attendanceIssues?: AttendanceIssueFact[];
  joinerFiles?: JoinerFileFact[];
  conflicts?: ConflictFact[];
  hires?: HireOutcome[];
  scorecards?: ScoreFact[];
  people?: PersonFact[];
  integrityFlags?: IntegrityFlagFact[];
}

// ------------------------------------------------------------
// Filters (spec 10.1) and settings
// ------------------------------------------------------------

export interface DashboardFilter {
  range: DateRange;
  /** "Now" for snapshot metrics; the loaders' clock. */
  asOf: Date;
  companyIds?: string[];
  departmentIds?: string[];
  locations?: string[];
  /** Employee or User ids of the people accountable. */
  people?: string[];
  priorities?: TaskPriority[];
}

export interface DashboardSettings {
  /** A record counts as up to date if a person touched it within this many working days (D104). */
  freshWorkingDays: number;
  /** An application sitting in one pre-joining stage this many calendar days is "stuck" (10.2). */
  stuckAfterDays: number;
  /** "Repeatedly extended": this many approved extensions or more (spec 9 default 2). */
  repeatedExtensions: number;
}

export const DASHBOARD_DEFAULTS: DashboardSettings = { freshWorkingDays: 3, stuckAfterDays: 7, repeatedExtensions: 2 };

export function checkDashboardSettings(s: DashboardSettings): string | null {
  if (!Number.isInteger(s.freshWorkingDays) || s.freshWorkingDays < 1 || s.freshWorkingDays > 30) return "Up to date within: 1 to 30 working days.";
  if (!Number.isInteger(s.stuckAfterDays) || s.stuckAfterDays < 1 || s.stuckAfterDays > 120) return "Stuck after: 1 to 120 days.";
  if (!Number.isInteger(s.repeatedExtensions) || s.repeatedExtensions < 1 || s.repeatedExtensions > 20) return "Repeated extensions: 1 to 20.";
  return null;
}

/** The calendar of the person accountable; the HR calendar when unknown. */
export type CalendarFor = (employeeId: string | null | undefined) => WorkCalendar;
const defaultCalendar: CalendarFor = () => HR_DEFAULT_CALENDAR;

type DimFilter = Pick<DashboardFilter, "companyIds" | "departmentIds" | "locations" | "people" | "priorities">;

function matchesFilter(f: DimFilter, d: Dims & { priority?: TaskPriority }): boolean {
  if (f.companyIds?.length && d.companyId != null && !f.companyIds.includes(d.companyId)) return false;
  if (f.departmentIds?.length && !(d.departmentId && f.departmentIds.includes(d.departmentId))) return false;
  if (f.locations?.length && !(d.location && f.locations.includes(d.location))) return false;
  if (f.people?.length && !((d.employeeId && f.people.includes(d.employeeId)) || (d.userId && f.people.includes(d.userId)))) return false;
  if (f.priorities?.length && d.priority && !f.priorities.includes(d.priority)) return false;
  return true;
}

// ------------------------------------------------------------
// Who may see what (spec 2.1)
// ------------------------------------------------------------

export type Sensitivity = "NONE" | "CANDIDATE" | "COST" | "PERFORMANCE" | "GRIEVANCE";

export interface Audience {
  roles: HrOpsRole[];
  /** The person accountable sees their own records. */
  self?: boolean;
  /** Their reporting managers (direct or indirect) see them. */
  managers?: boolean;
}

/** Read-all roles for HR work (as access.ts ownedAccess / taskAccess). */
export const HR_READ_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "VERIFIER", "AUDITOR"];
/** Recruitment readers (access.ts RECRUIT_READ_ROLES). */
export const RECRUIT_READ: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE", "RECRUITER", "AUDITOR", "VERIFIER", "DEPARTMENT_HEAD"];
/** Company-wide readers allowed to open candidate records (D75). */
const CANDIDATE_OPENERS: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE", "RECRUITER", "AUDITOR", "VERIFIER"];
/** Recruitment cost: management, the HR head and auditors. */
export const COST_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"];
/** Scorecards (performance records): management and auditors, plus the person and their managers (D101-style; owner question 41). */
export const PERFORMANCE_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "AUDITOR"];
/** The attention panel (10.3): management; auditors read it without actions. */
export const ATTENTION_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "AUDITOR"];
/** Headcount, joiners and exits: HR management, auditors, and department heads for their department. */
export const PEOPLE_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR", "DEPARTMENT_HEAD"];
/** Integrity flags: management review them, auditors read; the person concerned sees flags about them (D101). */
export const INTEGRITY_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "AUDITOR"];
/** Grievance items (never POSH): management and the HR head, except about themselves. */
const GRIEVANCE_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD"];

function grantSees(g: Grant, d: Dims): boolean {
  if (d.companyId == null) return g.departmentId == null && g.location == null;
  return grantCovers(g, { legalEntityId: d.companyId, departmentId: d.departmentId ?? null, location: d.location ?? null });
}

/** May the viewer see this one record under this audience? */
export function canSeeFact(v: Viewer, a: Audience, d: Dims): boolean {
  if (a.self && ((d.employeeId != null && d.employeeId === v.employeeId) || (d.userId != null && d.userId === v.userId))) return true;
  if (a.managers && d.employeeId != null && v.managedEmployeeIds.has(d.employeeId)) return true;
  return v.grants.some((g) => a.roles.includes(g.role) && grantSees(g, d));
}

/** Holds a role of the audience anywhere, or is self/manager-capable — i.e. the metric may be shown at all. */
export function mayShowMetric(v: Viewer, a: Audience): boolean {
  return v.grants.some((g) => a.roles.includes(g.role)) || !!a.self || (!!a.managers && v.managedEmployeeIds.size > 0);
}

/** Only an auditor (no acting role): read-only, no in-place actions. */
export function isReadOnlyViewer(v: Viewer): boolean {
  return v.grants.length > 0 && v.grants.every((g) => g.role === "AUDITOR");
}

// ------------------------------------------------------------
// Metric values
// ------------------------------------------------------------

export type MetricUnit = "COUNT" | "PCT" | "AVG_DAYS" | "PER_HIRE";

/** How the number is derived from the ids — checked by traceErrors (AC 17). */
export type Trace =
  | { kind: "COUNT" }
  | { kind: "PCT"; metGroup: string }
  | { kind: "MEAN" }
  | { kind: "SUM_PER"; sumGroup: string; perGroup: string };

export interface Sample {
  ref: Ref;
  value: number;
}

export interface MetricValue {
  key: MetricKey;
  label: string;
  unit: MetricUnit;
  /** Null when there is nothing to divide by. */
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  /** Exactly the records the number counts (the drill-down list). */
  refs: Ref[];
  /** Breakdowns (subsets of refs, or supporting records named in the trace). */
  groups: RecordGroup[];
  /** One value per ref for averages and sums. */
  samples: Sample[];
  trace: Trace;
  formula: string;
  /** Flow metrics only. */
  previous: { range: DateRange; value: number | null; refs: Ref[] } | null;
  delta: number | null;
  /** Point-in-time: no previous figure. */
  snapshot: boolean;
  /** Can the viewer open the records? False when they may see the count but not the records (candidate data for a department head). */
  drillable: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number, d: number) => (d ? round1((n / d) * 100) : null);

function uniqRefs(refs: Ref[]): Ref[] {
  const seen = new Set<string>();
  const out: Ref[] = [];
  for (const r of refs) {
    const k = `${r.type}:${r.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

const grp = (key: string, label: string, refs: Ref[]): RecordGroup => ({ key, label, refs: uniqRefs(refs) });

type Raw = Pick<MetricValue, "value" | "numerator" | "denominator" | "refs" | "groups" | "samples" | "trace" | "formula">;

function countRaw(refs: Ref[], groups: RecordGroup[], what: string): Raw {
  const r = uniqRefs(refs);
  return { value: r.length, numerator: null, denominator: null, refs: r, groups, samples: [], trace: { kind: "COUNT" }, formula: `${r.length} ${what}` };
}

function pctRaw(met: Ref[], notMet: Ref[], labels: [string, string], extra: RecordGroup[] = []): Raw {
  const m = uniqRefs(met);
  const n = uniqRefs(notMet);
  const all = [...m, ...n];
  const value = pct(m.length, all.length);
  return {
    value,
    numerator: m.length,
    denominator: all.length,
    refs: all,
    groups: [grp("met", labels[0], m), grp("missed", labels[1], n), ...extra],
    samples: [],
    trace: { kind: "PCT", metGroup: "met" },
    formula: all.length ? `${m.length} of ${all.length} = ${value}%` : "Nothing to count in the period.",
  };
}

function meanRaw(samples: Sample[], what: string, extra: RecordGroup[] = []): Raw {
  const value = samples.length ? round1(samples.reduce((s, x) => s + x.value, 0) / samples.length) : null;
  return {
    value,
    numerator: samples.length ? round1(samples.reduce((s, x) => s + x.value, 0)) : null,
    denominator: samples.length,
    refs: samples.map((s) => s.ref),
    groups: extra,
    samples,
    trace: { kind: "MEAN" },
    formula: samples.length ? `Average of ${samples.length} ${what} = ${value} days` : `No ${what} in the period.`,
  };
}

/**
 * AC 17: does the number trace to its records? Returns the problems (empty = it does).
 *  • COUNT: value = number of distinct refs; every group is a subset of refs.
 *  • PCT: denominator = refs; numerator = the met group; value = numerator ÷ denominator.
 *  • MEAN: one sample per ref; value = their mean.
 *  • SUM_PER: value = Σ samples of the sum group ÷ size of the per group.
 */
export function traceErrors(m: Pick<MetricValue, "key" | "value" | "numerator" | "denominator" | "refs" | "groups" | "samples" | "trace">): string[] {
  const out: string[] = [];
  const ids = new Set(m.refs.map((r) => `${r.type}:${r.id}`));
  if (ids.size !== m.refs.length) out.push(`${m.key}: duplicate records in the list`);
  const group = (k: string) => m.groups.find((x) => x.key === k);
  const subset = (gr: RecordGroup) => gr.refs.every((r) => ids.has(`${r.type}:${r.id}`));
  switch (m.trace.kind) {
    case "COUNT":
      if (m.value !== m.refs.length) out.push(`${m.key}: shows ${m.value} but lists ${m.refs.length} records`);
      for (const gr of m.groups) if (!subset(gr)) out.push(`${m.key}: group "${gr.key}" has records outside the list`);
      break;
    case "PCT": {
      const met = group(m.trace.metGroup);
      if (!met) {
        out.push(`${m.key}: no "${m.trace.metGroup}" group`);
        break;
      }
      if (!subset(met)) out.push(`${m.key}: counted records outside the list`);
      if (m.denominator !== m.refs.length) out.push(`${m.key}: out of ${m.denominator} but lists ${m.refs.length}`);
      if (m.numerator !== met.refs.length) out.push(`${m.key}: counts ${m.numerator} but the group has ${met.refs.length}`);
      if (m.value !== pct(met.refs.length, m.refs.length)) out.push(`${m.key}: ${m.value}% does not match ${met.refs.length} of ${m.refs.length}`);
      break;
    }
    case "MEAN": {
      if (m.samples.length !== m.refs.length) out.push(`${m.key}: ${m.samples.length} values for ${m.refs.length} records`);
      const sampleIds = new Set(m.samples.map((s) => `${s.ref.type}:${s.ref.id}`));
      if ([...ids].some((k) => !sampleIds.has(k))) out.push(`${m.key}: a record has no value`);
      const mean = m.samples.length ? round1(m.samples.reduce((s, x) => s + x.value, 0) / m.samples.length) : null;
      if (m.value !== mean) out.push(`${m.key}: shows ${m.value}, the values average ${mean}`);
      break;
    }
    case "SUM_PER": {
      const sumG = group(m.trace.sumGroup);
      const perG = group(m.trace.perGroup);
      if (!sumG || !perG) {
        out.push(`${m.key}: missing groups`);
        break;
      }
      if (!subset(sumG) || !subset(perG)) out.push(`${m.key}: group records outside the list`);
      const sumIds = new Set(sumG.refs.map((r) => `${r.type}:${r.id}`));
      const sum = m.samples.filter((s) => sumIds.has(`${s.ref.type}:${s.ref.id}`)).reduce((s, x) => s + x.value, 0);
      if (m.samples.length !== sumG.refs.length) out.push(`${m.key}: ${m.samples.length} amounts for ${sumG.refs.length} records`);
      const v = perG.refs.length ? round2(sum / perG.refs.length) : null;
      if (m.value !== v) out.push(`${m.key}: shows ${m.value}, the records give ${v}`);
      if (m.numerator !== round2(sum) || m.denominator !== perG.refs.length) out.push(`${m.key}: numerator or denominator do not match the records`);
      break;
    }
  }
  return out;
}

// ------------------------------------------------------------
// Shared definitions — used by the metrics below AND by the stage-2 loaders
// (e.g. the Phase 5 `crm` indicator facts), so there is one definition each.
// ------------------------------------------------------------

/** Updated within N working days of the person's calendar (D104). */
export function isFresh(lastUpdateAt: Date, asOf: Date, cal: WorkCalendar, days: number): boolean {
  return addWorkingDays(cal, lastUpdateAt, days) >= asOf;
}

/** Open and with the assignee (not submitted, completed or cancelled). */
const withAssignee = (t: TaskFact) => isOpenStatus(t.status) && t.status !== "SUBMITTED";
const isOpenStatus = (s: HrTaskStatus) => OPEN_STATUSES.includes(s);

/** Completed on time: the accepted submission by the current deadline, after confirmed exclusions (as the scorecard's on-time indicator). */
export function completedOnTime(t: TaskFact, asOf: Date): boolean {
  if (t.status !== "COMPLETED") return false;
  return judgeDeadline({ dueAt: t.currentDueAt, doneAt: t.acceptedSubmissionAt ?? t.completedAt, timeExclusions: t.timeExclusions }, asOf).verdict === "MET";
}

/** Open, past its deadline (task-machine isOverdue). */
export const taskOverdue = (t: TaskFact, asOf: Date) => isOverdue({ status: t.status, currentDueAt: t.currentDueAt }, asOf);

/** A running requisition (approved, not on hold, filled or cancelled). */
export const isRunningReq = (r: RequisitionFact) => (ACTIVE_REQ as string[]).includes(r.status);
/** Open position: approved and not filled or cancelled (on hold included). */
export const isOpenReq = (r: RequisitionFact) => !!r.approvedAt && (isRunningReq(r) || r.status === "ON_HOLD");

/** The hiring deadlines a running requisition has missed and not yet met. */
export function missedDeadlines(r: RequisitionFact, asOf: Date): DeadlineKind[] {
  if (!isRunningReq(r)) return [];
  return deadlineStates(r, asOf)
    .filter((s) => s.breached && !s.metAt)
    .map((s) => s.kind);
}

const PRE_JOIN_LAST = stageRank("JOINING_CONFIRMED");
/** Still moving towards joining: not exited and before Joined. */
export const isPreJoin = (s: AnyStage) => !isExitStage(s) && stageRank(s as SpecStage) <= PRE_JOIN_LAST;

const DAY_MS = 86_400_000;
const daysBetween = (a: Date, b: Date) => round1((b.getTime() - a.getTime()) / DAY_MS);

/** Employed at an instant: joined on or before it (or no joining date) and not yet exited. */
export const employedAt = (p: PersonFact, at: Date) => (!p.joinedAt || p.joinedAt <= at) && (!p.exitAt || p.exitAt > at);
/** A resignation; an exit with no recorded type counts as voluntary until HR records it (D92). */
export const isVoluntaryExit = (p: PersonFact) => !!p.exitAt && p.voluntaryExit !== false;

/** The ref of an end-of-day report that was due: the report itself, or the synthetic key of a missing one. */
export function eodRef(e: EodDueFact): Ref {
  return e.report ?? { type: "EodDue", id: `${e.employeeId}|${e.dayKey}`, label: `${e.label ?? e.employeeId} · ${e.dayKey}` };
}

// ------------------------------------------------------------
// The registry
// ------------------------------------------------------------

export type Dashboard = "HR" | "RECRUITMENT" | "INDIVIDUAL";
/** The fact lists metrics read (the attention panel reads the rest). */
type FactKey = "tasks" | "checklist" | "requisitions" | "recEvents" | "interviews" | "applications" | "delayFlags" | "costs" | "eod" | "approvals" | "people" | "integrityFlags";

export interface MetricContext {
  range: DateRange;
  asOf: Date;
  settings: DashboardSettings;
  calendarFor: CalendarFor;
  /** Requisitions by id (time to hire), from the same facts. */
  reqById: Map<string, RequisitionFact>;
}

/** What a high number means: bad (overdue, missed), good (done on time), or neither. Display only. */
export type MetricTone = "good-when-high" | "bad-when-high" | "neutral";

interface MetricSpec {
  key: string;
  label: string;
  dashboards: readonly Dashboard[];
  /** The one definition, in words (shown beside the number). Its first sentence is the tile's one-line meaning. */
  definition: string;
  /** What a high number means (proposal 4.5): picks the tile colour. Display only. */
  tone: MetricTone;
  /** Source tables. */
  sources: readonly string[];
  /** Which fact lists it reads. */
  inputs: readonly (keyof DashboardFacts)[];
  unit: MetricUnit;
  /** Point-in-time (no comparison) or things that happened in the range (compared). */
  snapshot: boolean;
  audience: Audience;
  sensitivity: Sensitivity;
  compute: (f: Required<Pick<DashboardFacts, FactKey>>, ctx: MetricContext) => Raw;
}

const TASK_AUD: Audience = { roles: HR_READ_ROLES, self: true, managers: true };
const REC_AUD: Audience = { roles: RECRUIT_READ, self: true };

const TASK_SRC = ["HrTask", "HrTaskEvent", "HrTaskExtension", "HrTaskExclusion"];
const REC_SRC = ["RecStageEvent", "RecApplication", "RecCandidate (source)"];

const firstPerSubject = (events: RecEventFact[]) => {
  const seen = new Map<string, RecEventFact>();
  for (const e of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const s = e.application ?? e.candidate;
    if (!seen.has(s.id)) seen.set(s.id, e);
  }
  return [...seen.values()];
};
const subjectOf = (e: RecEventFact): Ref => e.application ?? e.candidate;

const stageReached = (stage: AnyStage) => (f: { recEvents: RecEventFact[] }, ctx: MetricContext) =>
  firstPerSubject(f.recEvents.filter((e) => e.kind === "STAGE" && e.toStage === stage && inRange(e.at, ctx.range))).map(subjectOf);
const exitsOf = (exit: AnyStage) => (f: { recEvents: RecEventFact[] }, ctx: MetricContext) =>
  firstPerSubject(f.recEvents.filter((e) => e.kind === "EXIT" && e.exitKind === exit && inRange(e.at, ctx.range))).map(subjectOf);

const METRIC_SPECS = [
  // ---------------- 10.1 HR management: tasks ----------------
  {
    key: "tasks_assigned",
    label: "Tasks assigned",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Tasks given out in the period, whatever their status now (cancelled ones included).",
    tone: "neutral",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.tasks.filter((t) => inRange(t.assignedAt, ctx.range)).map((t) => t.ref), [], "task(s) assigned"),
  },
  {
    key: "tasks_due_today",
    label: "Due today",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Tasks whose deadline is today (IST), not cancelled.",
    tone: "neutral",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const today = dayRange(istDayKey(ctx.asOf));
      const due = f.tasks.filter((t) => t.status !== "CANCELLED" && inRange(t.currentDueAt, today));
      return countRaw(due.map((t) => t.ref), [grp("done", "Already completed", due.filter((t) => t.status === "COMPLETED").map((t) => t.ref)), grp("open", "Still open", due.filter((t) => isOpenStatus(t.status)).map((t) => t.ref))], "task(s) due today");
    },
  },
  {
    key: "tasks_completed",
    label: "Tasks done",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Tasks checked and done (or done automatically) in the period, counted on the day they were done.",
    tone: "good-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.tasks.filter((t) => t.status === "COMPLETED" && inRange(t.completedAt, ctx.range)).map((t) => t.ref), [], "task(s) completed"),
  },
  {
    key: "tasks_completed_on_time",
    label: "Tasks done on time",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Tasks done in the period whose accepted work came in by the deadline. Time spent waiting on a confirmed outside party, and approved leave, are taken off the clock. Work that was sent back never counts as on time.",
    tone: "good-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.tasks.filter((t) => t.status === "COMPLETED" && inRange(t.completedAt, ctx.range) && completedOnTime(t, ctx.asOf)).map((t) => t.ref), [], "task(s) completed on time"),
  },
  {
    key: "tasks_on_time_rate",
    label: "Done on time %",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Share of tasks done in the period that were done by the deadline (tasks done on time ÷ tasks done).",
    tone: "good-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "PCT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const done = f.tasks.filter((t) => t.status === "COMPLETED" && inRange(t.completedAt, ctx.range));
      return pctRaw(done.filter((t) => completedOnTime(t, ctx.asOf)).map((t) => t.ref), done.filter((t) => !completedOnTime(t, ctx.asOf)).map((t) => t.ref), ["On time", "Late"]);
    },
  },
  {
    key: "tasks_pending",
    label: "Still open",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Tasks not done or cancelled yet, right now (tasks waiting to be checked included).",
    tone: "neutral",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f) => {
      const open = f.tasks.filter((t) => isOpenStatus(t.status));
      return countRaw(open.map((t) => t.ref), [grp("with_assignee", "With the assignee", open.filter(withAssignee).map((t) => t.ref)), grp("submitted", "Waiting for verification", open.filter((t) => t.status === "SUBMITTED").map((t) => t.ref))], "open task(s)");
    },
  },
  {
    key: "tasks_overdue",
    label: "Overdue",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Past the deadline and not done. Open, not yet sent for checking, and past the current deadline.",
    tone: "bad-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const od = f.tasks.filter((t) => taskOverdue(t, ctx.asOf));
      return countRaw(od.map((t) => t.ref), [grp("explained", "Delay explained", od.filter((t) => t.latestExplanation).map((t) => t.ref)), grp("unexplained", "No explanation yet", od.filter((t) => !t.latestExplanation).map((t) => t.ref))], "overdue task(s)");
    },
  },
  {
    key: "tasks_high_priority_pending",
    label: "High priority, still open",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Open tasks marked Critical or High priority, right now.",
    tone: "bad-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f) => {
      const hp = f.tasks.filter((t) => isOpenStatus(t.status) && (t.priority === "CRITICAL" || t.priority === "HIGH"));
      return countRaw(hp.map((t) => t.ref), [grp("critical", "Critical", hp.filter((t) => t.priority === "CRITICAL").map((t) => t.ref)), grp("high", "High", hp.filter((t) => t.priority === "HIGH").map((t) => t.ref))], "high-priority open task(s)");
    },
  },
  {
    key: "tasks_awaiting_approval",
    label: "Waiting to be checked or decided",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Tasks sent for checking, or waiting on an answer to a request for more time, right now.",
    tone: "neutral",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f) => {
      const ver = f.tasks.filter((t) => t.status === "SUBMITTED");
      const ext = f.tasks.filter((t) => isOpenStatus(t.status) && t.pendingExtension);
      return countRaw([...ver, ...ext].map((t) => t.ref), [grp("verification", "Verification", ver.map((t) => t.ref)), grp("extension", "Deadline request", ext.map((t) => t.ref))], "task(s) awaiting a decision");
    },
  },
  {
    key: "tasks_rejected_reopened",
    label: "Sent back or reopened",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Tasks the checker sent back with a note, or management reopened, in the period (each task once).",
    tone: "bad-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const hit = f.tasks.filter((t) => t.reopenedAt.some((at) => inRange(at, ctx.range)));
      return countRaw(hit.map((t) => t.ref), [grp("repeat", "Sent back more than once (ever)", hit.filter((t) => t.reopenedAt.length > 1).map((t) => t.ref))], "task(s) rejected or reopened");
    },
  },
  {
    key: "tasks_without_updates",
    label: "Not updated lately",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Open tasks nobody has updated recently: not within the freshness window (default 3 working days of the assignee's calendar).",
    tone: "bad-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.tasks.filter((t) => withAssignee(t) && !isFresh(t.lastUpdateAt, ctx.asOf, ctx.calendarFor(t.employeeId), ctx.settings.freshWorkingDays)).map((t) => t.ref), [], "task(s) without a recent update"),
  },
  {
    key: "tasks_blocked",
    label: "Stuck: waiting on someone",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Open tasks marked Blocked or Waiting for information.",
    tone: "bad-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f) => {
      const b = f.tasks.filter((t) => t.status === "BLOCKED" || t.status === "AWAITING_INFO");
      return countRaw(b.map((t) => t.ref), [grp("blocked", "Blocked", b.filter((t) => t.status === "BLOCKED").map((t) => t.ref)), grp("awaiting", "Awaiting information", b.filter((t) => t.status === "AWAITING_INFO").map((t) => t.ref))], "blocked task(s)");
    },
  },
  // ---------------- 10.1: checklists, CRM, recruitment today ----------------
  {
    key: "checklist_daily_completion",
    label: "Daily checks done on time",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Share of daily checks done on time, by hand or automatically. Counts the checks due in the period whose deadline has passed; checks not yet due are listed and not counted.",
    tone: "good-when-high",
    sources: ["HrChecklistInstance"],
    inputs: ["checklist"],
    unit: "PCT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const items = f.checklist.filter((c) => c.frequency === "DAILY" && inRange(c.dueAt, ctx.range));
      const notYet = items.filter((c) => c.status === "OPEN" && c.dueAt > ctx.asOf);
      const onTime = items.filter((c) => c.status === "DONE" || c.status === "AUTO_DONE");
      const counted = items.filter((c) => !notYet.includes(c));
      return pctRaw(
        onTime.map((c) => c.ref),
        counted.filter((c) => !onTime.includes(c)).map((c) => c.ref),
        ["Done on time", "Late, missed or open past due"],
        [grp("pending", "Not yet due (not counted)", notYet.map((c) => c.ref))],
      );
    },
  },
  {
    key: "checklist_missed",
    label: "Checks missed",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Daily, weekly or monthly checks whose period ended in the range and that are still missed.",
    tone: "bad-when-high",
    sources: ["HrChecklistInstance", "HrMissedDayReason"],
    inputs: ["checklist"],
    unit: "COUNT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const m = f.checklist.filter((c) => c.status === "MISSED" && c.periodEndsAt > ctx.range.from && c.periodEndsAt <= ctx.range.to);
      return countRaw(m.map((c) => c.ref), [grp("explained", "Reason given", m.filter((c) => c.missedReason).map((c) => c.ref))], "missed item(s)");
    },
  },
  {
    key: "crm_compliance",
    label: "Updates on time",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Share of records kept up to date: open tasks with the assignee and running hiring requests updated within the freshness window (default 3 working days). The monthly score uses the same rule.",
    tone: "good-when-high",
    sources: ["HrTask", "HrTaskEvent", "RecRequisition", "RecStageEvent"],
    inputs: ["tasks", "requisitions"],
    unit: "PCT",
    snapshot: true,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const tasks = f.tasks.filter(withAssignee);
      const reqs = f.requisitions.filter(isRunningReq);
      const fresh = [
        ...tasks.filter((t) => isFresh(t.lastUpdateAt, ctx.asOf, ctx.calendarFor(t.employeeId), ctx.settings.freshWorkingDays)).map((t) => t.ref),
        ...reqs.filter((r) => isFresh(r.lastActivityAt, ctx.asOf, ctx.calendarFor(r.employeeId), ctx.settings.freshWorkingDays)).map((r) => r.ref),
      ];
      const ids = new Set(fresh.map((r) => `${r.type}:${r.id}`));
      const stale = [...tasks.map((t) => t.ref), ...reqs.map((r) => r.ref)].filter((r) => !ids.has(`${r.type}:${r.id}`));
      return pctRaw(fresh, stale, ["Updated in time", "Not updated"]);
    },
  },
  {
    key: "recruitment_activity_today",
    label: "Hiring activity today",
    dashboards: ["HR"],
    definition: "Hiring steps taken today (IST): candidates added, stage moves and exits, interviews held, offers. Notes do not count.",
    tone: "good-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: true,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => {
      const today = dayRange(istDayKey(ctx.asOf));
      const ev = f.recEvents.filter((e) => e.meaningful && inRange(e.at, today));
      const by = (k: RecEventKind, label: string) => grp(k.toLowerCase(), label, ev.filter((e) => e.kind === k).map((e) => e.ref));
      return countRaw(ev.map((e) => e.ref), [by("ADDED", "Candidates added"), by("STAGE", "Stage moves"), by("EXIT", "Exits"), by("INTERVIEW_HELD", "Interviews held"), by("OFFER", "Offers")], "recruitment event(s) today");
    },
  },
  // ---------------- 10.2 Recruitment ----------------
  {
    key: "rec_open_positions",
    label: "Open positions",
    dashboards: ["RECRUITMENT"],
    definition: "Approved hiring requests not yet filled or cancelled (on hold included), one per hiring request.",
    tone: "neutral",
    sources: ["RecRequisition"],
    inputs: ["requisitions"],
    unit: "COUNT",
    snapshot: true,
    audience: REC_AUD,
    sensitivity: "NONE",
    compute: (f) => {
      const open = f.requisitions.filter(isOpenReq);
      return countRaw(open.map((r) => r.ref), [grp("running", "Running", open.filter(isRunningReq).map((r) => r.ref)), grp("on_hold", "On hold", open.filter((r) => r.status === "ON_HOLD").map((r) => r.ref))], "open position(s)");
    },
  },
  {
    key: "rec_days_open",
    label: "Average days open",
    dashboards: ["RECRUITMENT"],
    definition: "How long open positions have been open, on average: calendar days since each one's hiring clock started (approval, or signing for a venue launch).",
    tone: "bad-when-high",
    sources: ["RecRequisition"],
    inputs: ["requisitions"],
    unit: "AVG_DAYS",
    snapshot: true,
    audience: REC_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => meanRaw(f.requisitions.filter(isOpenReq).map((r) => ({ ref: r.ref, value: daysBetween(r.clockStartAt ?? r.approvedAt!, ctx.asOf) })), "open position(s)"),
  },
  {
    key: "rec_overdue_positions",
    label: "Positions past a deadline",
    dashboards: ["RECRUITMENT"],
    definition: "Running hiring requests that have missed a hiring deadline (first shortlist, offer accepted, joined). Time on hold has already moved the deadlines.",
    tone: "bad-when-high",
    sources: ["RecRequisition"],
    inputs: ["requisitions"],
    unit: "COUNT",
    snapshot: true,
    audience: REC_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const od = f.requisitions.filter((r) => missedDeadlines(r, ctx.asOf).length > 0);
      const by = (k: DeadlineKind) => grp(k.toLowerCase(), `${DELAY_LABEL[k]} deadline passed`, od.filter((r) => missedDeadlines(r, ctx.asOf).includes(k)).map((r) => r.ref));
      return countRaw(od.map((r) => r.ref), [by("SHORTLIST_DUE"), by("OFFER_DUE"), by("JOIN_DUE")], "overdue position(s)");
    },
  },
  {
    key: "rec_candidates_sourced",
    label: "Candidates added",
    dashboards: ["RECRUITMENT"],
    definition: "Different candidates added to a hiring pipeline in the period.",
    tone: "good-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(f.recEvents.filter((e) => e.kind === "ADDED" && inRange(e.at, ctx.range)).map((e) => e.candidate), [], "candidate(s) sourced"),
  },
  {
    key: "rec_shortlisted",
    label: "Shortlisted",
    dashboards: ["RECRUITMENT"],
    definition: "Applications that reached Shortlisted in the period (each once).",
    tone: "good-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(stageReached("SHORTLISTED")(f, ctx), [], "application(s) shortlisted"),
  },
  {
    key: "rec_interviews_scheduled",
    label: "Interviews booked",
    dashboards: ["RECRUITMENT"],
    definition: "Interviews booked in the period (by booking date), any round.",
    tone: "good-when-high",
    sources: ["RecInterview"],
    inputs: ["interviews"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => {
      const i = f.interviews.filter((x) => inRange(x.createdAt, ctx.range));
      return countRaw(i.map((x) => x.ref), [grp("cancelled", "Since cancelled", i.filter((x) => x.status === "CANCELLED").map((x) => x.ref))], "interview(s) scheduled");
    },
  },
  {
    key: "rec_interviews_conducted",
    label: "Interviews held",
    dashboards: ["RECRUITMENT"],
    definition: "Interviews marked held in the period (the same ones the monthly score's interviews-per-offer counts).",
    tone: "good-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(f.recEvents.filter((e) => e.kind === "INTERVIEW_HELD" && inRange(e.at, ctx.range)).map((e) => e.ref), [], "interview(s) held"),
  },
  {
    key: "rec_no_shows",
    label: "No-shows",
    dashboards: ["RECRUITMENT"],
    definition: "Applications that ended as an interview no-show in the period.",
    tone: "bad-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(exitsOf("NO_SHOW")(f, ctx), [], "no-show(s)"),
  },
  {
    key: "rec_offers_released",
    label: "Offers made",
    dashboards: ["RECRUITMENT"],
    definition: "Applications that reached Offer released in the period.",
    tone: "good-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(stageReached("OFFER_RELEASED")(f, ctx), [], "offer(s) released"),
  },
  {
    key: "rec_offers_accepted",
    label: "Offers accepted",
    dashboards: ["RECRUITMENT"],
    definition: "Applications that reached Offer accepted in the period.",
    tone: "good-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(stageReached("OFFER_ACCEPTED")(f, ctx), [], "offer(s) accepted"),
  },
  {
    key: "rec_joined",
    label: "Joined",
    dashboards: ["RECRUITMENT"],
    definition: "Applications that reached Joined in the period.",
    tone: "good-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(stageReached("JOINED")(f, ctx), [], "joiner(s)"),
  },
  {
    key: "rec_failed_to_join",
    label: "Didn't join",
    dashboards: ["RECRUITMENT"],
    definition: "Applications that ended as Failed to join in the period.",
    tone: "bad-when-high",
    sources: REC_SRC,
    inputs: ["recEvents"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => countRaw(exitsOf("FAILED_TO_JOIN")(f, ctx), [], "failed to join"),
  },
  {
    key: "rec_time_to_hire",
    label: "Average days to hire",
    dashboards: ["RECRUITMENT"],
    definition: "How long hiring took, on average: calendar days from the hiring request's clock start to joining, for each person who joined in the period. Joiners with no hiring request are listed and not counted.",
    tone: "bad-when-high",
    sources: ["RecStageEvent", "RecRequisition"],
    inputs: ["recEvents", "requisitions"],
    unit: "AVG_DAYS",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => {
      const joins = firstPerSubject(f.recEvents.filter((e) => e.kind === "STAGE" && e.toStage === "JOINED" && inRange(e.at, ctx.range)));
      const samples: Sample[] = [];
      const none: Ref[] = [];
      for (const e of joins) {
        const r = e.requisitionId ? ctx.reqById.get(e.requisitionId) : undefined;
        const start = r?.clockStartAt ?? r?.approvedAt ?? null;
        if (start) samples.push({ ref: subjectOf(e), value: daysBetween(start, e.at) });
        else none.push(subjectOf(e));
      }
      // The "no requisition" group is supporting detail, outside the averaged list.
      return meanRaw(samples, "joiner(s)", none.length ? [grp("no_requisition", "Joined with no requisition (not counted)", none)] : []);
    },
  },
  {
    key: "rec_cost_per_hire",
    label: "Cost per hire",
    dashboards: ["RECRUITMENT"],
    definition: "Hiring costs recorded in the period ÷ people who joined in the period. Costs are agency fees, job boards, referral bonuses and similar, never salaries.",
    tone: "bad-when-high",
    sources: ["HrRecruitmentCost", "RecStageEvent"],
    inputs: ["costs", "recEvents"],
    unit: "PER_HIRE",
    snapshot: false,
    audience: { roles: COST_ROLES },
    sensitivity: "COST",
    compute: (f, ctx) => {
      const costs = f.costs.filter((c) => inRange(c.at, ctx.range));
      const hires = stageReached("JOINED")(f, ctx);
      const sum = round2(costs.reduce((s, c) => s + c.amount, 0));
      const value = hires.length ? round2(sum / hires.length) : null;
      return {
        value,
        numerator: sum,
        denominator: hires.length,
        refs: uniqRefs([...costs.map((c) => c.ref), ...hires]),
        groups: [grp("costs", "Costs", costs.map((c) => c.ref)), grp("hires", "Joiners", hires)],
        samples: costs.map((c) => ({ ref: c.ref, value: c.amount })),
        trace: { kind: "SUM_PER", sumGroup: "costs", perGroup: "hires" },
        formula: hires.length ? `${sum} ÷ ${hires.length} joiner(s) = ${value}` : `${sum} spent and no joiner in the period.`,
      };
    },
  },
  {
    key: "rec_delay_reasons",
    label: "Hiring delays",
    dashboards: ["RECRUITMENT"],
    definition: "Hiring delays flagged in the period (a missed hiring deadline, or no activity), with the owner's reason when given.",
    tone: "bad-when-high",
    sources: ["RecDelayFlag"],
    inputs: ["delayFlags"],
    unit: "COUNT",
    snapshot: false,
    audience: REC_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const fl = f.delayFlags.filter((x) => inRange(x.raisedAt, ctx.range));
      const kinds: (DeadlineKind | "INACTIVE")[] = ["SHORTLIST_DUE", "OFFER_DUE", "JOIN_DUE", "INACTIVE"];
      return countRaw(
        fl.map((x) => x.ref),
        [
          grp("explained", "Reason given", fl.filter((x) => x.reason).map((x) => x.ref)),
          grp("unexplained", "No reason yet", fl.filter((x) => !x.reason).map((x) => x.ref)),
          ...kinds.map((k) => grp(k.toLowerCase(), DELAY_LABEL[k], fl.filter((x) => x.kind === k).map((x) => x.ref))),
        ],
        "delay flag(s)",
      );
    },
  },
  {
    key: "rec_stuck",
    label: "Stuck candidates",
    dashboards: ["RECRUITMENT"],
    definition: "Applications not yet joined (and not closed) that have sat in the same stage for the stuck limit (default 7 calendar days) or longer, grouped by stage.",
    tone: "bad-when-high",
    sources: ["RecApplication", "RecStageEvent"],
    inputs: ["applications"],
    unit: "COUNT",
    snapshot: true,
    audience: REC_AUD,
    sensitivity: "CANDIDATE",
    compute: (f, ctx) => {
      const limit = ctx.settings.stuckAfterDays * DAY_MS;
      const stuck = f.applications.filter((a) => isPreJoin(a.stage) && ctx.asOf.getTime() - a.stageSince.getTime() >= limit);
      const stages = [...new Set(stuck.map((a) => a.stage))].sort((a, b) => stageRank(a as SpecStage) - stageRank(b as SpecStage));
      return countRaw(stuck.map((a) => a.ref), stages.map((s) => grp(s.toLowerCase(), STAGE_LABEL[s], stuck.filter((a) => a.stage === s).map((a) => a.ref))), "stuck application(s)");
    },
  },
  // ---------------- also on the HR dashboard ----------------
  {
    key: "eod_on_time",
    label: "Daily reports on time",
    dashboards: ["HR", "INDIVIDUAL"],
    definition: "Share of daily reports sent by the deadline, of those due in the period whose deadline has passed. None is due on a weekly off, a holiday or approved leave.",
    tone: "good-when-high",
    sources: ["HrEodReport", "HrWorkCalendar", "LeaveRequest"],
    inputs: ["eod"],
    unit: "PCT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const due = f.eod.filter((e) => inRange(e.dueAt, ctx.range) && e.dueAt <= ctx.asOf);
      const onTime = due.filter((e) => e.submittedAt && e.submittedAt <= e.dueAt);
      return pctRaw(onTime.map(eodRef), due.filter((e) => !onTime.includes(e)).map(eodRef), ["On time", "Late or missing"], [grp("missing", "Not submitted", due.filter((e) => !e.submittedAt).map(eodRef))]);
    },
  },
  {
    key: "approvals_overdue",
    label: "Decisions overdue",
    dashboards: ["HR"],
    definition: "Things waiting for a decision past their due time, or with nobody able to decide them: checks, requests for more time, hiring requests, offers, stage skips, conflict reviews and corrections. Time lost here is the decider's, not HR's.",
    tone: "bad-when-high",
    sources: ["HrTaskExtension", "HrTask", "RecApproval", "RecRequisition", "RecConflict", "HrChecklistInstance"],
    inputs: ["approvals"],
    unit: "COUNT",
    snapshot: true,
    audience: { roles: HR_READ_ROLES },
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const late = f.approvals.filter((a) => a.approverUserIds.length === 0 || a.dueAt <= ctx.asOf);
      return countRaw(late.map((a) => a.ref), [grp("nobody", "Nobody can decide it", late.filter((a) => a.approverUserIds.length === 0).map((a) => a.ref))], "decision(s) overdue");
    },
  },
  // ---------------- report-only: people ----------------
  {
    key: "people_headcount_start",
    label: "Headcount at the start",
    dashboards: [],
    definition: "Employees on the books at 00:00 IST on the first day of the period (joined by then, not yet left).",
    tone: "neutral",
    sources: ["Employee (dateOfJoining, dateOfExit)"],
    inputs: ["people"],
    unit: "COUNT",
    snapshot: false,
    audience: { roles: PEOPLE_ROLES },
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.people.filter((p) => employedAt(p, ctx.range.from)).map((p) => p.ref), [], "employee(s)"),
  },
  {
    key: "people_headcount_end",
    label: "Headcount at the end",
    dashboards: [],
    definition: "Employees on the books at the end of the period (00:00 IST the day after its last day).",
    tone: "neutral",
    sources: ["Employee (dateOfJoining, dateOfExit)"],
    inputs: ["people"],
    unit: "COUNT",
    snapshot: false,
    audience: { roles: PEOPLE_ROLES },
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.people.filter((p) => employedAt(p, ctx.range.to)).map((p) => p.ref), [], "employee(s)"),
  },
  {
    key: "people_joiners",
    label: "Joiners",
    dashboards: [],
    definition: "Employees whose joining date falls in the period.",
    tone: "good-when-high",
    sources: ["Employee (dateOfJoining)"],
    inputs: ["people"],
    unit: "COUNT",
    snapshot: false,
    audience: { roles: PEOPLE_ROLES },
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.people.filter((p) => inRange(p.joinedAt, ctx.range)).map((p) => p.ref), [], "joiner(s)"),
  },
  {
    key: "people_exits",
    label: "Exits",
    dashboards: [],
    definition: "Employees whose leaving date falls in the period. A leaving with no recorded type counts as a resignation until HR records it.",
    tone: "bad-when-high",
    sources: ["Employee (dateOfExit)", "HrExitDetail (exit type)"],
    inputs: ["people"],
    unit: "COUNT",
    snapshot: false,
    audience: { roles: PEOPLE_ROLES },
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const ex = f.people.filter((p) => inRange(p.exitAt, ctx.range));
      return countRaw(ex.map((p) => p.ref), [grp("voluntary", "Resignations", ex.filter(isVoluntaryExit).map((p) => p.ref)), grp("other", "Other exits", ex.filter((p) => !isVoluntaryExit(p)).map((p) => p.ref))], "exit(s)");
    },
  },
  {
    key: "people_exit_interviews",
    label: "Exit interviews done",
    dashboards: [],
    definition: "Share of resignations in the period that have an exit interview recorded.",
    tone: "good-when-high",
    sources: ["Employee", "HrExitDetail", "ExitInterview"],
    inputs: ["people"],
    unit: "PCT",
    snapshot: false,
    audience: { roles: PEOPLE_ROLES },
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const res = f.people.filter((p) => inRange(p.exitAt, ctx.range) && isVoluntaryExit(p));
      return pctRaw(res.filter((p) => p.exitInterview).map((p) => p.ref), res.filter((p) => !p.exitInterview).map((p) => p.ref), ["Exit interview done", "No exit interview"]);
    },
  },
  // ---------------- report-only: repeated exceptions ----------------
  {
    key: "tasks_repeatedly_extended",
    label: "Given more time again and again",
    dashboards: [],
    definition: "Tasks given more time the set number of times or more (default 2) that are still open, or were done in the period.",
    tone: "bad-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.tasks.filter((t) => t.approvedExtensions >= ctx.settings.repeatedExtensions && (isOpenStatus(t.status) || (t.status === "COMPLETED" && inRange(t.completedAt, ctx.range)))).map((t) => t.ref), [], "task(s) extended repeatedly"),
  },
  {
    key: "tasks_reopened_repeatedly",
    label: "Sent back more than once",
    dashboards: [],
    definition: "Tasks sent back or reopened more than once in all, at least once in the period.",
    tone: "bad-when-high",
    sources: TASK_SRC,
    inputs: ["tasks"],
    unit: "COUNT",
    snapshot: false,
    audience: TASK_AUD,
    sensitivity: "NONE",
    compute: (f, ctx) => countRaw(f.tasks.filter((t) => t.reopenedAt.length > 1 && t.reopenedAt.some((at) => inRange(at, ctx.range))).map((t) => t.ref), [], "task(s) sent back more than once"),
  },
  {
    key: "integrity_flags_raised",
    label: "Things to double-check",
    dashboards: [],
    definition: "Things flagged to double-check in the period, by outcome. A flag is a request to look, never a finding; only a confirmed one may affect a score.",
    tone: "bad-when-high",
    sources: ["HrIntegrityFlag"],
    inputs: ["integrityFlags"],
    unit: "COUNT",
    snapshot: false,
    audience: { roles: INTEGRITY_ROLES, self: true },
    sensitivity: "NONE",
    compute: (f, ctx) => {
      const fl = f.integrityFlags.filter((x) => inRange(x.raisedAt, ctx.range));
      const st = (k: IntegrityFlagFact["status"], label: string) => grp(k.toLowerCase(), label, fl.filter((x) => x.status === k).map((x) => x.ref));
      return countRaw(fl.map((x) => x.ref), [st("OPEN", "Awaiting review"), st("EXPLAINED", "Explained"), st("CORRECTED", "Corrected"), st("CONFIRMED", "Confirmed")], "item(s) flagged");
    },
  },
] as const satisfies readonly MetricSpec[];

export type MetricKey = (typeof METRIC_SPECS)[number]["key"];
export const METRICS: readonly MetricSpec[] = METRIC_SPECS;
export const METRIC_BY_KEY = Object.fromEntries(METRICS.map((m) => [m.key, m])) as Record<MetricKey, MetricSpec>;
export const METRIC_KEYS = METRICS.map((m) => m.key) as MetricKey[];

/** What a high number means for this metric (display only; neutral for an unknown key). */
export function metricTone(key: string): MetricTone {
  return (METRIC_BY_KEY as Record<string, MetricSpec | undefined>)[key]?.tone ?? "neutral";
}

/** The definition's first sentence: the one-line meaning under a tile. */
export function metricMeaning(key: string): string {
  const d = (METRIC_BY_KEY as Record<string, MetricSpec | undefined>)[key]?.definition ?? "";
  const cut = d.search(/[.:](\s|$)/);
  return cut === -1 ? d : d.slice(0, cut) + ".";
}

/** What a drill-down page or a report needs to describe a metric. */
export function describeMetric(key: MetricKey) {
  const m = METRIC_BY_KEY[key];
  return { key: m.key, label: m.label, definition: m.definition, sources: m.sources, unit: m.unit, snapshot: m.snapshot, sensitivity: m.sensitivity, audienceRoles: m.audience.roles };
}

// ------------------------------------------------------------
// Computing
// ------------------------------------------------------------

export interface ComputeOptions {
  settings?: DashboardSettings;
  calendarFor?: CalendarFor;
  /** Compare a flow metric with the previous range (default true). */
  comparePrevious?: boolean;
}

const FACT_KEYS = ["tasks", "checklist", "requisitions", "recEvents", "interviews", "applications", "delayFlags", "costs", "eod", "approvals", "people", "integrityFlags"] as const;

/** Keep the facts this viewer may see under the audience, then apply the filter. */
function scopeFacts(v: Viewer, a: Audience, facts: DashboardFacts, filter: DashboardFilter) {
  const out = {} as Record<FactKey, Dims[]>;
  for (const k of FACT_KEYS) {
    const list = (facts[k] ?? []) as (Dims & { priority?: TaskPriority })[];
    out[k] = list.filter((d) => canSeeFact(v, a, d) && matchesFilter(filter, d));
  }
  return out as unknown as Required<Pick<DashboardFacts, FactKey>>;
}

/** May this viewer open the records of this metric (not only see the count)? Candidate records need a company-wide hiring grant (D75). */
function drillableFor(v: Viewer, spec: MetricSpec): boolean {
  if (spec.sensitivity !== "CANDIDATE") return true;
  return canOpenCandidates(v);
}

/**
 * The one way to get a metric's number (spec 10.5). Returns null when the
 * viewer may not see the metric at all. The same function backs the tile,
 * the drill-down list and the report, with the same filters.
 */
export function computeMetric(key: MetricKey, v: Viewer, facts: DashboardFacts, filter: DashboardFilter, opts: ComputeOptions = {}): MetricValue | null {
  const spec = METRIC_BY_KEY[key];
  if (!spec) throw new Error(`Unknown metric "${key}"`);
  if (!mayShowMetric(v, spec.audience)) return null;
  const settings = opts.settings ?? DASHBOARD_DEFAULTS;
  const calendarFor = opts.calendarFor ?? defaultCalendar;
  const scoped = scopeFacts(v, spec.audience, facts, filter);
  const reqById = new Map(scoped.requisitions.map((r) => [r.ref.id, r]));
  // Time to hire looks up requisitions the viewer can see, even if a filter on people left them out.
  for (const r of facts.requisitions ?? []) if (!reqById.has(r.ref.id) && canSeeFact(v, spec.audience, r)) reqById.set(r.ref.id, r);
  const run = (range: DateRange) => spec.compute(scoped, { range, asOf: filter.asOf, settings, calendarFor, reqById });
  const raw = run(filter.range);
  let previous: MetricValue["previous"] = null;
  let delta: number | null = null;
  if (!spec.snapshot && opts.comparePrevious !== false) {
    const pr = previousRange(filter.range);
    const p = run(pr);
    previous = { range: pr, value: p.value, refs: p.refs };
    delta = raw.value != null && p.value != null ? round2(raw.value - p.value) : null;
  }
  return { key, label: spec.label, unit: spec.unit, ...raw, previous, delta, snapshot: spec.snapshot, drillable: drillableFor(v, spec) };
}

/** Every metric of a dashboard this viewer may see. */
export function computeDashboardMetrics(dashboard: Dashboard, v: Viewer, facts: DashboardFacts, filter: DashboardFilter, opts: ComputeOptions = {}): MetricValue[] {
  return METRICS.filter((m) => m.dashboards.includes(dashboard))
    .map((m) => computeMetric(m.key as MetricKey, v, facts, filter, opts))
    .filter((m): m is MetricValue => m != null);
}

// ------------------------------------------------------------
// Drill-down links (spec 10.5: "opens exactly the records it counts, with
// the same filters applied"). Ids only — no personal data in the URL.
// ------------------------------------------------------------

export interface DrillQuery {
  metric: MetricKey;
  group?: string;
  /** Open the previous period's list instead (comparison column). */
  previous?: boolean;
  filter: Omit<DashboardFilter, "asOf">;
}

export function drillHref(q: DrillQuery): string {
  const p = new URLSearchParams();
  p.set("metric", q.metric);
  if (q.group) p.set("group", q.group);
  if (q.previous) p.set("previous", "1");
  p.set("range", `${q.filter.range.kind}:${q.filter.range.key}`);
  for (const [k, list] of [
    ["company", q.filter.companyIds],
    ["department", q.filter.departmentIds],
    ["location", q.filter.locations],
    ["person", q.filter.people],
    ["priority", q.filter.priorities],
  ] as const)
    for (const x of list ?? []) p.append(k, x);
  return `/hr-ops/metrics?${p.toString()}`;
}

/** Ids in a filter (company, department, person). */
export const FILTER_ID_RE = /^[\w.-]{1,64}$/;
/** A work location as typed on the employee record (letters, digits, spaces and simple punctuation). */
export const FILTER_LOCATION_RE = /^[\w .,'-]{1,64}$/;

/**
 * R8 (D179): the one reading of the filter dimensions in an address, used by
 * the dashboards (parseFilterQuery) and the drill-down (parseDrillQuery), so
 * both keep and drop the same values. Trimmed, de-duplicated, at most 50 each.
 */
export function parseFilterDims(p: URLSearchParams): Pick<DashboardFilter, "companyIds" | "departmentIds" | "locations" | "people" | "priorities"> {
  const list = (k: string, re: RegExp) => {
    const xs = Array.from(new Set(p.getAll(k).map((x) => x.trim()).filter((x) => x && re.test(x)))).slice(0, 50);
    return xs.length ? xs : undefined;
  };
  const priorities = Array.from(new Set(p.getAll("priority"))).filter((x): x is TaskPriority => (PRIORITIES as readonly string[]).includes(x));
  return {
    companyIds: list("company", FILTER_ID_RE),
    departmentIds: list("department", FILTER_ID_RE),
    locations: list("location", FILTER_LOCATION_RE),
    people: list("person", FILTER_ID_RE),
    priorities: priorities.length ? priorities : undefined,
  };
}

export function parseDrillQuery(search: string | URLSearchParams): DrillQuery {
  const p = typeof search === "string" ? new URLSearchParams(search.replace(/^.*\?/, "")) : search;
  const metric = p.get("metric") ?? "";
  if (!(METRIC_KEYS as string[]).includes(metric)) throw new Error("Unknown metric.");
  const [kind, ...rest] = (p.get("range") ?? "").split(":");
  const range = parseRange(kind, rest.join(":"));
  return {
    metric: metric as MetricKey,
    group: p.get("group") ?? undefined,
    previous: p.get("previous") === "1" || undefined,
    filter: { range, ...parseFilterDims(p) },
  };
}

/** The records a drill-down page lists: the metric's refs, one group's, or the previous period's. */
export function drillRecords(m: MetricValue, q: Pick<DrillQuery, "group" | "previous">): Ref[] | null {
  if (!m.drillable) return null;
  if (q.previous) return m.previous?.refs ?? [];
  if (q.group) return m.groups.find((g) => g.key === q.group)?.refs ?? [];
  return m.refs;
}

// ------------------------------------------------------------
// Recruitment: performance by source (10.2) — every cell is a ref list
// ------------------------------------------------------------

export interface SourceRow {
  source: string;
  sourced: Ref[];
  shortlisted: Ref[];
  offersAccepted: Ref[];
  joined: Ref[];
  /** Joined ÷ sourced candidates, %. */
  conversion: number | null;
}

export function recruitmentBySource(v: Viewer, facts: DashboardFacts, filter: DashboardFilter): SourceRow[] {
  if (!mayShowMetric(v, REC_AUD)) return [];
  const ev = (facts.recEvents ?? []).filter((e) => canSeeFact(v, REC_AUD, e) && matchesFilter(filter, e) && inRange(e.at, filter.range));
  const key = (s: string | null) => (s?.trim() ? s.trim() : "Not recorded");
  const sources = [...new Set(ev.map((e) => key(e.source)))].sort();
  return sources.map((s) => {
    const mine = ev.filter((e) => key(e.source) === s);
    const reach = (stage: AnyStage) => firstPerSubject(mine.filter((e) => e.kind === "STAGE" && e.toStage === stage)).map(subjectOf);
    const sourced = uniqRefs(mine.filter((e) => e.kind === "ADDED").map((e) => e.candidate));
    const joined = reach("JOINED");
    return { source: s, sourced, shortlisted: reach("SHORTLISTED"), offersAccepted: reach("OFFER_ACCEPTED"), joined, conversion: pct(joined.length, sourced.length) };
  });
}

// ------------------------------------------------------------
// Loader helpers kept pure for tests (R4, A1)
// ------------------------------------------------------------
/**
 * Where a recruitment approval sits (R4): its requisition's company and
 * department; for an offer approval without one, the requisition or the
 * company code of the offer's opening (as offerContext). The requisition's own
 * department (`departmentId`) wins; the opening's free-text department is the
 * fallback for rows that don't have one yet. Pure, for tests (used by server/dashboard-data.ts).
 */
export function approvalPlace(
  a: { requisitionId: string | null; offerId: string | null },
  d: {
    reqs: { id: string; legalEntityId: string; departmentId?: string | null; jobOpening: { department: string | null } }[];
    reqsByOpening: { id: string; jobOpeningId: string; legalEntityId: string; departmentId?: string | null }[];
    openings: { id: string; entityId: string; department: string | null }[];
    offers: { id: string; jobOpeningId: string | null }[];
    /** A company short code or id → the company id (legalEntityForCode, from loaded rows). */
    companyOfCode: (code: string) => string | null;
    resolveDept: (text: string | null | undefined) => string | null;
  },
): { companyId: string | null; departmentId: string | null; requisitionId: string | null } {
  const req = a.requisitionId ? d.reqs.find((r) => r.id === a.requisitionId) : undefined;
  if (req) return { companyId: req.legalEntityId, departmentId: req.departmentId ?? d.resolveDept(req.jobOpening.department), requisitionId: req.id };
  const openingId = a.offerId ? d.offers.find((o) => o.id === a.offerId)?.jobOpeningId ?? null : null;
  if (!openingId) return { companyId: null, departmentId: null, requisitionId: null };
  const byOpening = d.reqsByOpening.find((r) => r.jobOpeningId === openingId);
  const opening = d.openings.find((o) => o.id === openingId);
  return {
    companyId: byOpening?.legalEntityId ?? (opening ? d.companyOfCode(opening.entityId) : null),
    departmentId: byOpening?.departmentId ?? (opening ? d.resolveDept(opening.department) : null),
    requisitionId: byOpening?.id ?? null,
  };
}

/** A1 (D178): put the owner's Employee id on facts known only by User id (server/dashboard-data.ts fillOwnerEmployees reads the map). */
export function applyOwnerEmployees(lists: Dims[][], byUser: Map<string, string>): void {
  for (const list of lists) for (const f of list) if (!f.employeeId && f.userId && byUser.has(f.userId)) f.employeeId = byUser.get(f.userId)!;
}

// ------------------------------------------------------------
// View logging (spec 2.1; A3, D181): confidential records by kind, each kind
// logged under its own type.
// ------------------------------------------------------------
export const CONFIDENTIAL_REF_TYPES: ReadonlySet<string> = new Set([
  "HrGrievance", "HrScorecardSnapshot", "RecConflict", "RecCandidate", "RecApplication", "RecInterview", "RecStageEvent", "RecApproval", "HrRecruitmentCost", "HrIntegrityFlag", "HrExitDetail", "ExitInterview",
]);

/** Ref ids grouped by record type, each id once, in first-seen order (only the listed types when `only` is given). */
export function refIdsByType(refs: readonly Ref[], only?: ReadonlySet<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of refs) {
    if (r.type === "Hidden" || (only && !only.has(r.type))) continue;
    const list = out.get(r.type) ?? [];
    if (!list.includes(r.id)) list.push(r.id);
    out.set(r.type, list);
  }
  return out;
}

// ------------------------------------------------------------
// Counts only (A6, D180): what leaves the server for a viewer who may see a
// number but not open its records (candidate data for a department head).
// ------------------------------------------------------------

/** The same number of records, with nothing that identifies them. */
export function opaqueRefs(refs: Ref[], tag = "r"): Ref[] {
  return refs.map((_, i) => ({ type: "Hidden", id: `${tag}${i}` }));
}

/** A metric the viewer may not open: its counts stay, its records, groups and samples are reduced to placeholders. */
export function countsOnly(m: MetricValue): MetricValue {
  if (m.drillable) return m;
  return {
    ...m,
    refs: opaqueRefs(m.refs),
    groups: m.groups.map((g, gi) => ({ ...g, refs: opaqueRefs(g.refs, `g${gi}-`) })),
    samples: m.samples.map((x, i) => ({ ref: { type: "Hidden", id: `s${i}` }, value: x.value })),
    previous: m.previous ? { ...m.previous, refs: opaqueRefs(m.previous.refs, "p") } : null,
  };
}

/** May this viewer open candidate records (a company-wide hiring grant, D75)? */
export function canOpenCandidates(v: Viewer): boolean {
  return v.grants.some((g) => CANDIDATE_OPENERS.includes(g.role) && g.departmentId == null && g.location == null);
}

/** The recruitment dashboard as sent to the browser: counts only where the viewer may not open candidates. */
export function recruitmentForViewer<T extends { headline: MetricValue[]; detail: MetricValue[]; bySource: SourceRow[] }>(v: Viewer, model: T): T {
  const open = canOpenCandidates(v);
  return {
    ...model,
    headline: model.headline.map(countsOnly),
    detail: model.detail.map(countsOnly),
    bySource: open ? model.bySource : model.bySource.map((r, i) => ({ ...r, sourced: opaqueRefs(r.sourced, `${i}a`), shortlisted: opaqueRefs(r.shortlisted, `${i}b`), offersAccepted: opaqueRefs(r.offersAccepted, `${i}c`), joined: opaqueRefs(r.joined, `${i}d`) })),
  };
}

/** Open positions as a table: one row per requisition, with days open and the next unmet deadline. */
export function openPositionRows(v: Viewer, facts: DashboardFacts, filter: DashboardFilter) {
  if (!mayShowMetric(v, REC_AUD)) return [];
  return (facts.requisitions ?? [])
    .filter((r) => canSeeFact(v, REC_AUD, r) && matchesFilter(filter, r) && isOpenReq(r))
    .map((r) => {
      const states = deadlineStates(r, filter.asOf);
      const next = states.find((s) => !s.metAt) ?? null;
      return {
        ref: r.ref,
        title: r.title,
        band: r.band,
        owner: r.ownerLabel ?? r.userId,
        status: r.status,
        positions: r.positions,
        daysOpen: daysBetween(r.clockStartAt ?? r.approvedAt!, filter.asOf),
        nextDeadline: next ? { kind: next.kind, label: DELAY_LABEL[next.kind], dueAt: next.dueAt, daysLeft: next.daysLeft } : null,
        overdue: missedDeadlines(r, filter.asOf),
      };
    })
    .sort((a, b) => b.overdue.length - a.overdue.length || (a.nextDeadline?.dueAt.getTime() ?? Infinity) - (b.nextDeadline?.dueAt.getTime() ?? Infinity));
}

// ------------------------------------------------------------
// 10.3 Management Attention Required
// ------------------------------------------------------------

export type AttentionKind =
  | "CRITICAL_OVERDUE"
  | "HIGH_PRIORITY_NO_UPDATE"
  | "RECRUITMENT_PAST_DEADLINE"
  | "REPEATEDLY_POSTPONED"
  | "MISSING_EOD"
  | "INCOMPLETE_CHECKLISTS"
  | "PENDING_APPROVALS"
  | "GRIEVANCE_PAST_LIMIT"
  | "DECLINING_RECRUITMENT_QUALITY"
  | "ATTENDANCE_DISCREPANCIES"
  | "MISSING_DOCUMENTS"
  | "POTENTIAL_CONFLICT"
  | "PERFORMANCE_DETERIORATION";

export type Impact = "HIGH" | "MEDIUM" | "LOW";
export const IMPACT_LABEL: Record<Impact, string> = { HIGH: "High impact", MEDIUM: "Medium impact", LOW: "Low impact" };
const IMPACT_WEIGHT: Record<Impact, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };

/**
 * Actions offered beside an item (spec 10.3). Each opens the page where the
 * existing server-checked action is (D147); an action with no such page is
 * not offered (A4, D184). Escalating in place and reassigning a grievance
 * have no action yet — a spec gap recorded in PROGRESS.
 */
export type AttentionAction = "APPROVE" | "REASSIGN" | "COMMENT" | "OPEN";

export interface AttentionSettings {
  /** Any task this many working days overdue counts as critical (the CEO escalation step, spec 4.1). */
  criticalOverdueWorkingDays: number;
  /** High or Critical tasks not updated for this many working days. */
  highPriorityNoUpdateWorkingDays: number;
  /** "Repeatedly postponed": this many approved extensions (spec 9 default 2). */
  repeatedExtensions: number;
  /** End-of-day reports and checklist items: how many days back. */
  lookbackDays: number;
  /** Attendance corrections waiting longer than this (checklist.pendingLimitHours, D40). */
  attendancePendingHours: number;
  /** Quality of hire: a drop of this many percentage points … */
  qualityDropPp: number;
  /** … with at least this many hires on each side (spec 6.4 minimum sample). */
  qualityMinSample: number;
  /** … comparing the last N months of day-90 dates with the N before. */
  qualityWindowMonths: number;
  /** Scorecard: a fall of this many points from the previous month. */
  scoreDropPoints: number;
}

export const ATTENTION_DEFAULTS: AttentionSettings = {
  criticalOverdueWorkingDays: 3,
  highPriorityNoUpdateWorkingDays: 1,
  repeatedExtensions: 2,
  lookbackDays: 7,
  attendancePendingHours: 24,
  qualityDropPp: 10,
  qualityMinSample: 5,
  qualityWindowMonths: 3,
  scoreDropPoints: 10,
};

export function checkAttentionSettings(s: AttentionSettings): string | null {
  const int = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  if (!int(s.criticalOverdueWorkingDays, 1, 30)) return "Critical overdue: 1 to 30 working days.";
  if (!int(s.highPriorityNoUpdateWorkingDays, 1, 30)) return "High priority without updates: 1 to 30 working days.";
  if (!int(s.repeatedExtensions, 1, 20)) return "Repeated extensions: 1 to 20.";
  if (!int(s.lookbackDays, 1, 31)) return "Look back: 1 to 31 days.";
  if (!int(s.attendancePendingHours, 1, 720)) return "Attendance waiting: 1 to 720 hours.";
  if (!(s.qualityDropPp > 0 && s.qualityDropPp <= 100)) return "Quality drop: above 0 and at most 100 points.";
  if (!int(s.qualityMinSample, 1, 100)) return "Quality minimum sample: 1 to 100.";
  if (!int(s.qualityWindowMonths, 1, 12)) return "Quality window: 1 to 12 months.";
  if (!(s.scoreDropPoints > 0 && s.scoreDropPoints <= 100)) return "Score drop: above 0 and at most 100 points.";
  return null;
}

/** Each rule, as shown to management beside its items (spec 10.3: "make the rule visible"). */
export const ATTENTION_RULES: Record<AttentionKind, { label: string; rule: string; impact: string; actions: AttentionAction[] }> = {
  CRITICAL_OVERDUE: {
    label: "Critical tasks overdue",
    rule: "An open task past its deadline that is Critical priority, or any task overdue long enough to be sent up to the CEO (default 3 working days).",
    impact: "High when the task is Critical or High priority; otherwise Medium.",
    actions: ["REASSIGN", "COMMENT"],
  },
  HIGH_PRIORITY_NO_UPDATE: {
    label: "High-priority tasks not updated",
    rule: "An open Critical or High task with the assignee that no person has updated for the set time (default 1 working day).",
    impact: "High for Critical; Medium for High.",
    actions: ["COMMENT", "REASSIGN"],
  },
  RECRUITMENT_PAST_DEADLINE: {
    label: "Hiring past a deadline",
    rule: "A running hiring request past its first-shortlist, offer-accepted or joining deadline, not yet met.",
    impact: "High for a new venue launch or a band C/D (manager, head) role, or when the joining deadline has passed; otherwise Medium.",
    actions: ["OPEN"],
  },
  REPEATEDLY_POSTPONED: {
    label: "Tasks given more time again and again",
    rule: "An open task given more time the set number of times or more (default 2).",
    impact: "High for Critical or High priority; otherwise Medium.",
    actions: ["COMMENT", "REASSIGN"],
  },
  MISSING_EOD: {
    label: "Daily reports missing",
    rule: "Daily reports due in the look-back window (default 7 days) and not sent; one item per person.",
    impact: "Medium when 3 or more days are missing; otherwise Low.",
    actions: ["OPEN"],
  },
  INCOMPLETE_CHECKLISTS: {
    label: "Daily checks not done",
    rule: "Checks in the look-back window that were missed, or are open past their deadline; one item per person.",
    impact: "Medium when a check that counts in the monthly score is among them, or 5 or more are open; otherwise Low.",
    actions: ["OPEN"],
  },
  PENDING_APPROVALS: {
    label: "Waiting for a management decision",
    rule: "A check, request for more time, hiring request, offer, stage skip, conflict review or correction past its due time (default 24 hours), or with nobody able to decide it.",
    impact: "High when nobody can decide it, or it holds up hiring (hiring request, offer, stage skip); otherwise Medium.",
    actions: ["APPROVE", "OPEN"],
  },
  GRIEVANCE_PAST_LIMIT: {
    label: "Grievances past their limit",
    rule: "An open grievance past its limit (7 working days). No detail is shown, and never to the person it is about.",
    impact: "Always High.",
    actions: ["OPEN"],
  },
  DECLINING_RECRUITMENT_QUALITY: {
    label: "Hiring quality falling",
    rule: "The share of hires still employed and rated Meets or better at day 90 fell by the set points (default 10) between the last 3 months of day-90 dates and the 3 before, with at least the minimum sample (default 5) in each.",
    impact: "Always Medium.",
    actions: ["OPEN"],
  },
  ATTENDANCE_DISCREPANCIES: {
    label: "Attendance corrections waiting",
    rule: "Attendance correction requests waiting longer than the limit (default 24 hours); one item per company.",
    impact: "Medium when 5 or more are waiting; otherwise Low.",
    actions: ["OPEN"],
  },
  MISSING_DOCUMENTS: {
    label: "Missing employee documents",
    rule: "Joiners whose personnel file is still incomplete after its deadline (joining day + 7 days); one item per company.",
    impact: "Always Medium.",
    actions: ["OPEN"],
  },
  POTENTIAL_CONFLICT: {
    label: "Possible conflicts of interest",
    rule: "A hard match between a candidate and a staff record (phone or email) that is not reviewed yet, or a possible link not declared. Never shown to the matched person.",
    impact: "High when the matched person has already acted on the candidate; otherwise Medium.",
    actions: ["APPROVE", "OPEN"],
  },
  PERFORMANCE_DETERIORATION: {
    label: "Monthly score falling",
    rule: "A monthly score down by the set points (default 10) from the month before, a rating a band lower, or a discipline measure past its limit. Scores inform; nothing happens automatically.",
    impact: "High when the rating is Unacceptable; otherwise Medium.",
    actions: ["OPEN"],
  },
};

const RULE_ORDER: AttentionKind[] = Object.keys(ATTENTION_RULES) as AttentionKind[];

export interface AttentionItem {
  /** Stable: kind + main record. */
  id: string;
  kind: AttentionKind;
  title: string;
  companyId: string | null;
  responsible: { label: string; employeeId: string | null; userId: string | null };
  openSince: Date;
  ageMinutes: number;
  ageLabel: string;
  latestExplanation: Explanation | null;
  impact: Impact;
  /** Why this impact, from the rule. */
  impactReason: string;
  recommendation: string;
  actions: AttentionAction[];
  /** The records behind the item. */
  refs: Ref[];
  rule: string;
  /** Other rules the same record also meets (one item per record). */
  alsoMatches: AttentionKind[];
}

export interface AttentionPanel {
  allowed: boolean;
  readOnly: boolean;
  items: AttentionItem[];
  /** Spec 10.3: "When nothing needs attention, say so." */
  message: string | null;
  counts: Record<Impact, number>;
}

export function ageLabel(minutes: number): string {
  if (minutes < 60) return `${Math.max(0, minutes)} min`;
  const h = Math.floor(minutes / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d} d ${rh} h` : `${d} d`;
}

const ACTOR = (label: string | undefined, employeeId: string | null, userId: string | null) => ({ label: label ?? employeeId ?? userId ?? "Unassigned", employeeId, userId });

type Draft = Omit<AttentionItem, "ageMinutes" | "ageLabel" | "rule" | "actions" | "alsoMatches"> & { actions?: AttentionAction[] };

/** One kind of attention item, worked out from the facts the viewer may see. */
function attentionFor(kind: AttentionKind, f: Required<DashboardFacts>, asOf: Date, s: AttentionSettings, calendarFor: CalendarFor): Draft[] {
  const out: Draft[] = [];
  const recentFrom = new Date(asOf.getTime() - s.lookbackDays * DAY_MS);
  switch (kind) {
    case "CRITICAL_OVERDUE":
      for (const t of f.tasks) {
        if (!taskOverdue(t, asOf)) continue;
        const days = workingDaysBetween(calendarFor(t.employeeId), t.currentDueAt, asOf);
        if (t.priority !== "CRITICAL" && days < s.criticalOverdueWorkingDays) continue;
        const high = t.priority === "CRITICAL" || t.priority === "HIGH";
        out.push({
          id: `${kind}:${t.ref.id}`,
          kind,
          title: `${t.ref.label ?? t.ref.id} is overdue`,
          companyId: t.companyId,
          responsible: ACTOR(t.label, t.employeeId, null),
          openSince: t.currentDueAt,
          latestExplanation: t.latestExplanation ?? null,
          impact: high ? "HIGH" : "MEDIUM",
          impactReason: high ? `${t.priority === "CRITICAL" ? "Critical" : "High"} priority task past its deadline.` : `Overdue by ${days} working day(s) — the CEO escalation step.`,
          recommendation: t.managementHelpRequested
            ? "The assignee asked for management help — decide what support to give."
            : t.pendingExtension
              ? "Decide the pending deadline request."
              : !t.latestExplanation
                ? "Ask for the delay explanation (it is required once 2 working hours overdue)."
                : "Agree a recovery date, or reassign the task.",
          actions: t.pendingExtension ? ["APPROVE", "REASSIGN", "COMMENT"] : undefined,
          refs: [t.ref, ...(t.latestExplanation ? [t.latestExplanation.ref] : [])],
        });
      }
      break;
    case "HIGH_PRIORITY_NO_UPDATE":
      for (const t of f.tasks) {
        if (!withAssignee(t) || (t.priority !== "CRITICAL" && t.priority !== "HIGH")) continue;
        if (isFresh(t.lastUpdateAt, asOf, calendarFor(t.employeeId), s.highPriorityNoUpdateWorkingDays)) continue;
        out.push({
          id: `${kind}:${t.ref.id}`,
          kind,
          title: `${t.ref.label ?? t.ref.id} has had no update`,
          companyId: t.companyId,
          responsible: ACTOR(t.label, t.employeeId, null),
          openSince: t.lastUpdateAt,
          latestExplanation: t.latestExplanation ?? null,
          impact: t.priority === "CRITICAL" ? "HIGH" : "MEDIUM",
          impactReason: `${t.priority === "CRITICAL" ? "Critical" : "High"} priority, no update for ${s.highPriorityNoUpdateWorkingDays}+ working day(s).`,
          recommendation: "Ask the assignee for a progress update.",
          refs: [t.ref],
        });
      }
      break;
    case "REPEATEDLY_POSTPONED":
      for (const t of f.tasks) {
        if (!isOpenStatus(t.status) || t.approvedExtensions < s.repeatedExtensions) continue;
        const high = t.priority === "CRITICAL" || t.priority === "HIGH";
        out.push({
          id: `${kind}:${t.ref.id}`,
          kind,
          title: `${t.ref.label ?? t.ref.id}: deadline extended ${t.approvedExtensions} times`,
          companyId: t.companyId,
          responsible: ACTOR(t.label, t.employeeId, null),
          openSince: t.assignedAt,
          latestExplanation: t.latestExplanation ?? null,
          impact: high ? "HIGH" : "MEDIUM",
          impactReason: `${t.approvedExtensions} extensions on a ${t.priority.toLowerCase()} priority task.`,
          recommendation: "Review whether the task is still right-sized and resourced before approving another extension.",
          refs: [t.ref],
        });
      }
      break;
    case "RECRUITMENT_PAST_DEADLINE":
      for (const r of f.requisitions) {
        const missed = missedDeadlines(r, asOf);
        if (!missed.length) continue;
        const states = deadlineStates(r, asOf).filter((x) => missed.includes(x.kind));
        const first = states.reduce((a, b) => (a.dueAt < b.dueAt ? a : b));
        const high = r.band === "LAUNCH" || r.band === "C" || r.band === "D" || missed.includes("JOIN_DUE");
        out.push({
          id: `${kind}:${r.ref.id}`,
          kind,
          title: `${r.title}: ${missed.map((k) => DELAY_LABEL[k].toLowerCase()).join(", ")} deadline passed`,
          companyId: r.companyId,
          responsible: ACTOR(r.ownerLabel, null, r.userId),
          openSince: first.dueAt,
          latestExplanation: r.latestDelayReason ?? null,
          impact: high ? "HIGH" : "MEDIUM",
          impactReason: r.band === "LAUNCH" ? "A new venue launch waits on this hire." : missed.includes("JOIN_DUE") ? "The joining deadline has passed." : r.band === "C" || r.band === "D" ? "A manager or head role is open past its deadline." : "A hiring deadline has passed.",
          recommendation: r.latestDelayReason ? "Agree the recovery plan with the owner, or reassign the requisition." : "Ask the owner for the delay reason and a recovery plan.",
          refs: [r.ref, ...(r.latestDelayReason ? [r.latestDelayReason.ref] : [])],
        });
      }
      break;
    case "MISSING_EOD": {
      const missing = f.eod.filter((e) => !e.submittedAt && e.dueAt <= asOf && e.dueAt >= recentFrom);
      const byPerson = new Map<string, EodDueFact[]>();
      for (const e of missing) byPerson.set(e.employeeId, [...(byPerson.get(e.employeeId) ?? []), e]);
      for (const [emp, list] of byPerson) {
        list.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
        out.push({
          id: `${kind}:${emp}`,
          kind,
          title: `${list.length} end-of-day report(s) not submitted`,
          companyId: list[0].companyId,
          responsible: ACTOR(list[0].label, emp, list[0].userId ?? null),
          openSince: list[0].dueAt,
          latestExplanation: null,
          impact: list.length >= 3 ? "MEDIUM" : "LOW",
          impactReason: `${list.length} day(s) without a report in the last ${s.lookbackDays} days.`,
          recommendation: "Remind the person; a missed report can still be written late for 7 days.",
          refs: list.map(eodRef),
        });
      }
      break;
    }
    case "INCOMPLETE_CHECKLISTS": {
      const open = f.checklist.filter((c) => (c.status === "MISSED" || (c.status === "OPEN" && c.dueAt <= asOf)) && c.dueAt >= recentFrom && c.dueAt <= asOf);
      const byPerson = new Map<string, ChecklistFact[]>();
      for (const c of open) byPerson.set(c.employeeId, [...(byPerson.get(c.employeeId) ?? []), c]);
      for (const [emp, list] of byPerson) {
        list.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
        const scorecard = list.some((c) => c.scorecardItem);
        const reasons = list.filter((c) => c.missedReason).map((c) => c.missedReason!).sort((a, b) => b.at.getTime() - a.at.getTime());
        out.push({
          id: `${kind}:${emp}`,
          kind,
          title: `${list.length} checklist item(s) not done`,
          companyId: list[0].companyId,
          responsible: ACTOR(list[0].label, emp, null),
          openSince: list[0].dueAt,
          latestExplanation: reasons[0] ?? null,
          impact: scorecard || list.length >= 5 ? "MEDIUM" : "LOW",
          impactReason: scorecard ? "A scorecard item is among them." : `${list.length} item(s) open or missed in the last ${s.lookbackDays} days.`,
          recommendation: reasons.length ? "Read the reasons; switch off items that no longer apply, or agree a catch-up." : "Ask for the missed-day reasons.",
          refs: list.map((c) => c.ref),
        });
      }
      break;
    }
    case "PENDING_APPROVALS":
      for (const a of f.approvals) {
        const nobody = a.approverUserIds.length === 0;
        if (!nobody && a.dueAt > asOf) continue;
        const hiring = a.kind === "REQUISITION" || a.kind === "OFFER" || a.kind === "SKIP_STAGE";
        out.push({
          id: `${kind}:${a.ref.id}`,
          kind,
          title: nobody ? `${a.title}: nobody can decide it` : `${a.title}: decision overdue`,
          companyId: a.companyId,
          responsible: ACTOR(nobody ? "No approver assigned" : a.approverLabel, null, a.approverUserIds[0] ?? null),
          openSince: a.requestedAt,
          latestExplanation: null,
          impact: nobody || hiring ? "HIGH" : "MEDIUM",
          impactReason: nobody
            ? a.kind === "VERIFICATION" ? "No Verifier, and no management for this company, can check it (D11, D189)." : a.kind === "CHECKLIST_VERIFICATION" ? "No Verifier or management for this company (D11)." : "Every possible approver is conflicted or missing (D63)."
            : hiring ? "Hiring waits on this decision; the delay counts as management time, not HR's." : "Past its decision time.",
          recommendation: nobody
            ? a.kind === "VERIFICATION" ? "Grant the Verifier role for this company, or Management, so someone can check it." : "Grant the Verifier or Management role to someone who can decide it."
            : a.verifierFallback ? "No Verifier named; management is checking these. Check it now, or grant the Verifier role to hand this over." : "Decide it now, or delegate it.",
          refs: [a.ref, a.subject],
        });
      }
      break;
    case "GRIEVANCE_PAST_LIMIT":
      for (const g of f.grievances) {
        if (g.closedAt || g.dueAt > asOf) continue;
        out.push({
          id: `${kind}:${g.ref.id}`,
          kind,
          title: g.restricted ? `Restricted complaint ${g.code} past its limit` : `Grievance ${g.code} past its limit`,
          companyId: g.companyId,
          responsible: ACTOR(g.handlerLabel ?? (g.handlerUserId ? undefined : "No handler"), null, g.handlerUserId),
          openSince: g.dueAt,
          latestExplanation: null,
          impact: "HIGH",
          impactReason: "An employee's grievance is open past the 7-working-day limit.",
          recommendation: g.handlerUserId ? "Ask the handler for a closure date." : "Nobody is handling it: open the grievance and follow it up with someone who is not involved.",
          refs: [g.ref],
        });
      }
      break;
    case "DECLINING_RECRUITMENT_QUALITY": {
      const month0 = istDayKey(asOf).slice(0, 7);
      let startCur = month0;
      for (let i = 1; i < s.qualityWindowMonths; i++) startCur = previousMonthKey(startCur);
      let startPrev = startCur;
      for (let i = 0; i < s.qualityWindowMonths; i++) startPrev = previousMonthKey(startPrev);
      const cur = { from: monthPeriod(startCur).start, to: asOf };
      const prev = { from: monthPeriod(startPrev).start, to: monthPeriod(startCur).start };
      const day90 = (h: HireOutcome) => istTime(shiftDayKey(istDayKey(h.joinedAt), 90), "23:59");
      const measure = (r: { from: Date; to: Date }) => qualityMeasures(f.hires.filter((h) => inRange(day90(h), r)), asOf).find((m) => m.key === "meets90")!;
      const a = measure(cur);
      const b = measure(prev);
      if (a.value == null || b.value == null || a.denominator < s.qualityMinSample || b.denominator < s.qualityMinSample) break;
      const drop = round1(b.value - a.value);
      if (drop < s.qualityDropPp) break;
      out.push({
        id: `${kind}:${startCur}`,
        kind,
        title: `Hires meeting expectations at day 90: ${a.value}% (was ${b.value}%)`,
        companyId: null,
        responsible: ACTOR("Recruitment (HR Head)", null, null),
        openSince: cur.from,
        latestExplanation: null,
        impact: "MEDIUM",
        impactReason: `Down ${drop} points on ${a.denominator} hires (before: ${b.denominator}).`,
        recommendation: "Open the quality-of-hire analysis by source and recruiter (groups under the minimum sample are not ranked), and read the new employees' own feedback beside it.",
        refs: [...a.groups.flatMap((x) => x.refs), ...b.groups.filter((x) => x.key !== "pending").flatMap((x) => x.refs)],
      });
      break;
    }
    case "ATTENDANCE_DISCREPANCIES": {
      const waiting = f.attendanceIssues.filter((x) => !x.resolvedAt && asOf.getTime() - x.raisedAt.getTime() > s.attendancePendingHours * 3_600_000);
      const byCompany = new Map<string, AttendanceIssueFact[]>();
      for (const x of waiting) byCompany.set(x.companyId ?? "", [...(byCompany.get(x.companyId ?? "") ?? []), x]);
      for (const [co, list] of byCompany) {
        list.sort((a, b) => a.raisedAt.getTime() - b.raisedAt.getTime());
        out.push({
          id: `${kind}:${co || "all"}`,
          kind,
          title: `${list.length} attendance correction(s) waiting`,
          companyId: co || null,
          responsible: ACTOR("HR (attendance)", null, null),
          openSince: list[0].raisedAt,
          latestExplanation: null,
          impact: list.length >= 5 ? "MEDIUM" : "LOW",
          impactReason: `${list.length} waiting more than ${s.attendancePendingHours} hours; payroll inputs depend on them.`,
          recommendation: "Clear the attendance corrections before the payroll cut-off.",
          refs: list.map((x) => x.ref),
        });
      }
      break;
    }
    case "MISSING_DOCUMENTS": {
      const late = f.joinerFiles.filter((j) => !j.completeAt && j.dueAt < asOf);
      const byCompany = new Map<string, JoinerFileFact[]>();
      for (const j of late) byCompany.set(j.companyId ?? "", [...(byCompany.get(j.companyId ?? "") ?? []), j]);
      for (const [co, list] of byCompany) {
        list.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
        out.push({
          id: `${kind}:${co || "all"}`,
          kind,
          title: `${list.length} joiner file(s) incomplete past 7 days`,
          companyId: co || null,
          responsible: ACTOR("HR (documentation)", null, null),
          openSince: list[0].dueAt,
          latestExplanation: null,
          impact: "MEDIUM",
          impactReason: `${list.reduce((n, j) => n + j.missingDocs, 0)} mandatory document(s) missing; statutory records depend on them.`,
          recommendation: "Collect the missing documents; confirm an external dependency if one is holding them up.",
          refs: list.map((j) => j.ref),
        });
      }
      break;
    }
    case "POTENTIAL_CONFLICT":
      for (const c of f.conflicts) {
        out.push({
          id: `${kind}:${c.ref.id}`,
          kind,
          title: c.acted ? "Possible link with a candidate, and the person has acted on them" : "Possible link with a candidate to review",
          companyId: c.companyId,
          responsible: ACTOR("Management (review)", null, null),
          openSince: c.raisedAt,
          latestExplanation: null,
          impact: c.acted ? "HIGH" : "MEDIUM",
          impactReason: c.acted ? "The matched person has already evaluated, approved or decided for the candidate." : "Not reviewed yet; the matched person is blocked from the candidate until it is.",
          recommendation: "Review the match: confirm the conflict and assign an independent evaluator, or dismiss it with a note.",
          refs: [c.ref, c.candidate],
        });
      }
      break;
    case "PERFORMANCE_DETERIORATION":
      for (const p of f.scorecards) {
        const cur = p.current;
        const prev = p.previous;
        const rating = cur ? (cur.rating ?? cur.shadowRating) : null;
        const prevRating = prev ? (prev.rating ?? prev.shadowRating) : null;
        const order: Rating[] = ["UNACCEPTABLE", "BELOW", "MEETS", "EXCEEDS"];
        const drop = cur?.score != null && prev?.score != null ? round1(prev.score - cur.score) : null;
        const bandDown = rating && prevRating ? order.indexOf(rating) < order.indexOf(prevRating) : false;
        if (cur && ((drop != null && drop >= s.scoreDropPoints) || bandDown)) {
          out.push({
            id: `${kind}:${cur.ref.id}`,
            kind,
            title: drop != null && drop > 0 ? `Scorecard down ${drop} points (${periodLabel(cur.periodKey)})` : `Scorecard rating lower (${periodLabel(cur.periodKey)})`,
            companyId: p.companyId,
            responsible: ACTOR(p.label, p.employeeId, p.userId),
            openSince: monthPeriod(cur.periodKey).end,
            latestExplanation: null,
            impact: rating === "UNACCEPTABLE" ? "HIGH" : "MEDIUM",
            impactReason: rating === "UNACCEPTABLE" ? "Rated Unacceptable — needs a management review (spec 8.4)." : `From ${prev?.score ?? "—"} to ${cur.score ?? "—"}${cur.shadow ? " (shadow month)" : ""}.`,
            recommendation: "Open the scorecard with the person: see which KPIs moved and the records behind them. Scores inform; they never trigger action on their own.",
            refs: [cur.ref, ...(prev ? [prev.ref] : [])],
          });
        }
        for (const ind of p.indicators.filter((i) => i.needsAttention)) {
          out.push({
            id: `${kind}:${p.employeeId}:${ind.key}`,
            kind,
            title: `${ind.label}: ${ind.unit === "PCT" ? `${ind.value}%` : ind.value}`,
            companyId: p.companyId,
            responsible: ACTOR(p.label, p.employeeId, p.userId),
            openSince: monthPeriod(istDayKey(asOf).slice(0, 7)).start,
            latestExplanation: null,
            impact: "MEDIUM",
            impactReason: `Operating-discipline indicator past its threshold (${ind.formula}). Shown, not scored (spec 8.2).`,
            recommendation: "Look at the records behind the indicator with the person.",
            refs: ind.groups.flatMap((x) => x.refs),
          });
        }
      }
      break;
  }
  return out;
}

/** The visible-to-this-viewer facts for the attention panel. Grievances and conflicts get their extra rules here. */
function attentionFacts(v: Viewer, facts: DashboardFacts, f: DimFilter): Required<DashboardFacts> {
  const a: Audience = { roles: ATTENTION_ROLES };
  const keep = <T extends Dims>(xs: T[] | undefined, aud: Audience = a) => (xs ?? []).filter((x) => canSeeFact(v, aud, x) && matchesFilter(f, x));
  return {
    tasks: keep(facts.tasks),
    checklist: keep(facts.checklist),
    requisitions: keep(facts.requisitions),
    recEvents: [],
    interviews: [],
    applications: [],
    delayFlags: [],
    costs: [],
    eod: keep(facts.eod),
    approvals: keep(facts.approvals),
    // Spec 2.1: POSH only for the Internal Committee; never about the viewer.
    grievances: (facts.grievances ?? []).filter((g) => {
      if (g.aboutEmployeeId != null && g.aboutEmployeeId === v.employeeId) return false;
      if (g.type === "POSH" || g.restricted) return canSeeFact(v, { roles: ["POSH_COMMITTEE"] }, g) && matchesFilter(f, g);
      return canSeeFact(v, { roles: GRIEVANCE_ROLES.filter((r) => ATTENTION_ROLES.includes(r)) }, g) && matchesFilter(f, g);
    }),
    attendanceIssues: keep(facts.attendanceIssues),
    joinerFiles: keep(facts.joinerFiles),
    // The matched person never reviews (or sees) their own match (D61, D78).
    conflicts: keep(facts.conflicts).filter((c) => c.matchedUserId !== v.userId),
    hires: (facts.hires ?? []).filter((h) => canSeeFact(v, a, { companyId: h.companyId, departmentId: h.departmentId }) && matchesFilter(f, { companyId: h.companyId, departmentId: h.departmentId })),
    scorecards: keep(facts.scorecards, { roles: PERFORMANCE_ROLES }).filter((p) => p.userId !== v.userId),
    people: [],
    integrityFlags: [],
  };
}

/** Spec 10.3: exceptions only, ranked by impact then age, one item per record, with the rule visible. */
export function attentionPanel(v: Viewer, facts: DashboardFacts, asOf: Date, opts: { settings?: AttentionSettings; calendarFor?: CalendarFor; filter?: DimFilter } = {}): AttentionPanel {
  const counts: Record<Impact, number> = { HIGH: 0, MEDIUM: 0, LOW: 0 };
  if (!v.grants.some((g) => ATTENTION_ROLES.includes(g.role))) {
    return { allowed: false, readOnly: true, items: [], message: null, counts };
  }
  const s = opts.settings ?? ATTENTION_DEFAULTS;
  const bad = checkAttentionSettings(s);
  if (bad) throw new Error(bad);
  const readOnly = !v.grants.some((g) => g.role === "CEO" || g.role === "MANAGEMENT");
  const f = attentionFacts(v, facts, opts.filter ?? {});
  const drafts = RULE_ORDER.flatMap((k) => attentionFor(k, f, asOf, s, opts.calendarFor ?? defaultCalendar));

  // One item per main record (its first ref): the first rule (in the order above) keeps it, the others are named.
  const byRecord = new Map<string, AttentionItem>();
  const items: AttentionItem[] = [];
  for (const d of drafts) {
    const recordKey = d.kind === "PERFORMANCE_DETERIORATION" || !d.refs.length ? d.id : `${d.refs[0].type}:${d.refs[0].id}`;
    const existing = byRecord.get(recordKey);
    if (existing && d.kind !== "PERFORMANCE_DETERIORATION") {
      if (!existing.alsoMatches.includes(d.kind)) existing.alsoMatches.push(d.kind);
      if (IMPACT_WEIGHT[d.impact] > IMPACT_WEIGHT[existing.impact]) {
        existing.impact = d.impact;
        existing.impactReason = d.impactReason;
      }
      continue;
    }
    const ageMinutes = Math.max(0, Math.floor((asOf.getTime() - d.openSince.getTime()) / 60_000));
    const actions = readOnly ? (["OPEN"] as AttentionAction[]) : (d.actions ?? ATTENTION_RULES[d.kind].actions);
    const item: AttentionItem = { ...d, refs: uniqRefs(d.refs), actions, ageMinutes, ageLabel: ageLabel(ageMinutes), rule: ATTENTION_RULES[d.kind].rule, alsoMatches: [] };
    byRecord.set(recordKey, item);
    items.push(item);
  }
  items.sort(rankCompare);
  for (const i of items) counts[i.impact]++;
  return { allowed: true, readOnly, items, message: items.length ? null : "Nothing needs management attention right now.", counts };
}

/** Rank by impact, then age (oldest first), then rule order and record — deterministic. */
export function rankCompare(a: AttentionItem, b: AttentionItem): number {
  return IMPACT_WEIGHT[b.impact] - IMPACT_WEIGHT[a.impact] || b.ageMinutes - a.ageMinutes || RULE_ORDER.indexOf(a.kind) - RULE_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id);
}

export const RANKING_RULE = "Most serious first, then the longest waiting.";

// ------------------------------------------------------------
// Dashboard composition (the 30-second read, spec 10.1)
// ------------------------------------------------------------

/** The headline tiles, in reading order. Everything else sits below. */
export const HR_HEADLINE: MetricKey[] = ["tasks_overdue", "tasks_high_priority_pending", "tasks_awaiting_approval", "tasks_on_time_rate", "checklist_daily_completion"];
export const RECRUITMENT_HEADLINE: MetricKey[] = ["rec_open_positions", "rec_overdue_positions", "rec_offers_accepted", "rec_joined", "rec_time_to_hire"];

export interface PerformanceSummary {
  employeeId: string;
  label: string;
  current: ScoreSnapshot | null;
  previous: ScoreSnapshot | null;
  indicators: IndicatorResult[];
}

export interface DashboardModel {
  dashboard: Dashboard;
  filter: DashboardFilter;
  headline: MetricValue[];
  detail: MetricValue[];
  /** The top of the attention panel (what needs attention first), when the viewer may see it. */
  attentionFirst: AttentionItem[];
  attentionMessage: string | null;
  /** 10.1 "overall performance against KPIs": the scorecards the viewer may see (from scorecard.ts, not recomputed). */
  performance: PerformanceSummary[];
}

function performanceFor(v: Viewer, facts: DashboardFacts, filter: DashboardFilter): PerformanceSummary[] {
  const aud: Audience = { roles: PERFORMANCE_ROLES, self: true, managers: true };
  return (facts.scorecards ?? [])
    .filter((p) => canSeeFact(v, aud, p) && matchesFilter(filter, p))
    .map((p) => ({ employeeId: p.employeeId, label: p.label ?? p.employeeId, current: p.current, previous: p.previous, indicators: p.indicators }));
}

/** Who opens the HR dashboard (10.1): HR read roles, or a manager for their team (A5). */
export function canSeeHrDashboard(v: Viewer): boolean {
  return holdsAnywhere(v, HR_READ_ROLES) || v.managedEmployeeIds.size > 0;
}

export function hrDashboard(v: Viewer, facts: DashboardFacts, filter: DashboardFilter, opts: ComputeOptions & { attention?: AttentionSettings; attentionTop?: number } = {}): DashboardModel {
  const all = computeDashboardMetrics("HR", v, facts, filter, opts);
  const panel = attentionPanel(v, facts, filter.asOf, { settings: opts.attention, calendarFor: opts.calendarFor, filter });
  return {
    dashboard: "HR",
    filter,
    headline: HR_HEADLINE.map((k) => all.find((m) => m.key === k)).filter((m): m is MetricValue => !!m),
    detail: all.filter((m) => !HR_HEADLINE.includes(m.key)),
    attentionFirst: panel.allowed ? panel.items.slice(0, opts.attentionTop ?? 3) : [],
    attentionMessage: panel.allowed ? panel.message : null,
    performance: performanceFor(v, facts, filter),
  };
}

export function recruitmentDashboard(v: Viewer, facts: DashboardFacts, filter: DashboardFilter, opts: ComputeOptions = {}) {
  const all = computeDashboardMetrics("RECRUITMENT", v, facts, filter, opts);
  return {
    dashboard: "RECRUITMENT" as const,
    filter,
    headline: RECRUITMENT_HEADLINE.map((k) => all.find((m) => m.key === k)).filter((m): m is MetricValue => !!m),
    detail: all.filter((m) => !RECRUITMENT_HEADLINE.includes(m.key)),
    openPositions: openPositionRows(v, facts, filter),
    bySource: recruitmentBySource(v, facts, filter),
  };
}

// ------------------------------------------------------------
// 10.4 Individual view
// ------------------------------------------------------------

export interface IndividualSubject {
  employeeId: string;
  userId: string | null;
  companyId: string;
  departmentId?: string | null;
  label?: string;
}

export interface TeamRow {
  employeeId: string;
  label: string;
  pending: Ref[];
  overdue: Ref[];
  missedChecklist: Ref[];
}

export interface IndividualView {
  allowed: boolean;
  self: boolean;
  subject: IndividualSubject;
  metrics: MetricValue[];
  /** Open tasks, overdue first, then by deadline. */
  openTasks: { ref: Ref; priority: TaskPriority; status: HrTaskStatus; currentDueAt: Date; overdue: boolean }[];
  /** Today's checklist items. */
  checklistToday: { ref: Ref; title: string; status: ChecklistStatus; dueAt: Date }[];
  /** Shown to the person, their managers, management and auditors only. */
  scorecard: PerformanceSummary | null;
  /** The people who report to the subject — only when the subject is the viewer (managers see their team). */
  team: TeamRow[];
}

/** Spec 10.4: each employee sees their own tasks, checklists and scorecard; managers see their team's. */
export function individualView(v: Viewer, subject: IndividualSubject, facts: DashboardFacts, filter: DashboardFilter, opts: ComputeOptions = {}): IndividualView {
  const self = v.employeeId != null && v.employeeId === subject.employeeId;
  const manages = v.managedEmployeeIds.has(subject.employeeId);
  const readAll = canSeeFact(v, { roles: HR_READ_ROLES }, { companyId: subject.companyId, departmentId: subject.departmentId ?? null });
  const empty: IndividualView = { allowed: false, self, subject, metrics: [], openTasks: [], checklistToday: [], scorecard: null, team: [] };
  if (!self && !manages && !readAll) return empty;

  const personFilter: DashboardFilter = { ...filter, people: [subject.employeeId, ...(subject.userId ? [subject.userId] : [])] };
  const metrics = computeDashboardMetrics("INDIVIDUAL", v, facts, personFilter, opts);
  const mine = (facts.tasks ?? []).filter((t) => t.employeeId === subject.employeeId);
  const openTasks = mine
    .filter((t) => isOpenStatus(t.status))
    .map((t) => ({ ref: t.ref, priority: t.priority, status: t.status, currentDueAt: t.currentDueAt, overdue: taskOverdue(t, filter.asOf) }))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.currentDueAt.getTime() - b.currentDueAt.getTime());
  const today = dayRange(istDayKey(filter.asOf));
  const checklistToday = (facts.checklist ?? [])
    .filter((c) => c.employeeId === subject.employeeId && c.frequency === "DAILY" && inRange(c.dueAt, today))
    .map((c) => ({ ref: c.ref, title: c.title, status: c.status, dueAt: c.dueAt }))
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  const scorecard = performanceFor(v, facts, personFilter).find((p) => p.employeeId === subject.employeeId) ?? null;

  let team: TeamRow[] = [];
  if (self && v.managedEmployeeIds.size) {
    const people = new Map((facts.people ?? []).map((p) => [p.employeeId, p]));
    team = [...v.managedEmployeeIds]
      .map((id) => {
        const ts = (facts.tasks ?? []).filter((t) => t.employeeId === id);
        const cs = (facts.checklist ?? []).filter((c) => c.employeeId === id && c.status === "MISSED" && c.periodEndsAt > filter.range.from && c.periodEndsAt <= filter.range.to);
        return {
          employeeId: id,
          label: people.get(id)?.label ?? id,
          pending: ts.filter((t) => isOpenStatus(t.status)).map((t) => t.ref),
          overdue: ts.filter((t) => taskOverdue(t, filter.asOf)).map((t) => t.ref),
          missedChecklist: cs.map((c) => c.ref),
        };
      })
      .sort((a, b) => b.overdue.length - a.overdue.length || a.label.localeCompare(b.label));
  }
  return { allowed: true, self, subject, metrics, openTasks, checklistToday, scorecard, team };
}

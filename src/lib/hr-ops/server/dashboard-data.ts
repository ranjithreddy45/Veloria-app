// ============================================================
// Dashboard and report loaders (spec 10, 11; PHASE 6). Gather the facts the
// pure metric registry (../dashboards.ts) counts, from the real tables, each
// with the id of the record it came from.
//
//  • Narrow in SQL, check again in code: SQL keeps the viewer's companies
//    (plus their own and their reports' records); the pure code still runs
//    canSeeFact and the filters on every fact before anything is counted.
//  • Flow facts cover the period and the previous period of the same kind;
//    point-in-time facts are the records open now.
//  • Labels are names or codes only. A grievance carries a code, never text;
//    POSH complaints are loaded only for a POSH committee member. No salary,
//    offer figure or grievance summary is read.
//  • The same loaders serve the pages, the CSV downloads and the scheduled
//    report runs, so a number means the same everywhere (spec 10.5).
// ============================================================

import "server-only";
import { grievanceGate } from "./grievance-access";
import { prisma } from "@/lib/prisma";
import { holdsAnywhere, type HrOpsRole, type Viewer } from "../access";
import { taskVerifiers, type TaskVerifiers } from "../task-verifier";
import { HR_DEFAULT_CALENDAR, istDayKey, istTime, shiftDayKey, type WorkCalendar } from "../calendar";
import {
  CONFIDENTIAL_REF_TYPES,
  METRIC_BY_KEY,
  applyOwnerEmployees,
  approvalPlace,
  refIdsByType,
  previousRange,
  type AttendanceIssueFact,
  type ApprovalFact,
  type ApprovalKind,
  type CalendarFor,
  type ChecklistFact,
  type ChecklistStatus,
  type ConflictFact,
  type CostFact,
  type DashboardFacts,
  type DateRange,
  type DelayFlagFact,
  type Dims,
  type EodDueFact,
  type GrievanceFact,
  type InterviewFact,
  type IntegrityFlagFact,
  type MetricKey,
  type PersonFact,
  type RecEventFact,
  type RecEventKind,
  type RequisitionFact,
  type ScoreFact,
  type ScoreSnapshot,
  type TaskFact,
  type TaskPriority,
  type ApplicationFact,
  type JoinerFileFact,
} from "../dashboards";
import { eodDueAt, eodDueOn } from "../eod";
import { eodFirstDays } from "./eod-runner";
import { ACTIVE_REQ, currentStage, type AnyStage, type Band, type DeadlineKind, type ReqStatus } from "../recruitment";
import { classifyExit, previousMonthKey, type IndicatorResult, type Rating, type Ref, type ScorecardResult, type TimeExclusion } from "../scorecard";
import type { HrTaskStatus } from "../task-machine";
import type { ReportFacts } from "../reports";
import { loadEmployeeCalendars } from "./calendars";
import { logConfidentialView } from "./context";
import { loadHireOutcomes } from "./hire-outcomes";
import { fullName } from "./people";
import { approverResolver, type approversFor, departmentResolver, liveGrants } from "./recruitment";
import { docMatches, loadScorecardFacts, scorecardSubjects } from "./scorecard-data";
import { loadAttentionSettings, loadDashboardSettings, loadEodRoles, loadEodSettings } from "./settings";

const DAY = 86_400_000;
const OPEN_TASK: HrTaskStatus[] = ["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "SUBMITTED", "REOPENED"];
const RUNNING_REQ: ReqStatus[] = [...ACTIVE_REQ, "ON_HOLD"];
/** The attention panel's look-back and the "today" metrics reach this far back, whatever the period. */
const RECENT_DAYS = 31;

export type FactName = keyof DashboardFacts;

/** The facts the attention panel reads (dashboards.ts attentionPanel). */
export const ATTENTION_FACTS: FactName[] = ["tasks", "checklist", "requisitions", "eod", "approvals", "grievances", "attendanceIssues", "joinerFiles", "conflicts", "hires", "scorecards", "people"];

/** The fact lists these metrics read. */
export function factsFor(metrics: readonly MetricKey[]): FactName[] {
  return Array.from(new Set(metrics.flatMap((k) => [...METRIC_BY_KEY[k].inputs])));
}

/** Who the SQL keeps: every company, or these companies plus the viewer's own and their reports' records. */
interface SqlScope {
  all: boolean;
  companies: string[];
  /** Employee ids: the viewer and everyone who reports to them. */
  people: string[];
  userId: string;
}

function sqlScope(v: Viewer): SqlScope {
  const all = v.grants.some((g) => g.legalEntityId == null);
  const companies = Array.from(new Set(v.grants.map((g) => g.legalEntityId).filter((x): x is string => !!x)));
  const people = [...(v.employeeId ? [v.employeeId] : []), ...v.managedEmployeeIds];
  return { all, companies, people, userId: v.userId };
}
const inCompanies = (s: SqlScope, id: string | null | undefined) => s.all || (!!id && s.companies.includes(id));

const latest = <T,>(xs: T[], at: (x: T) => Date | null | undefined): T | undefined =>
  xs.reduce<T | undefined>((best, x) => {
    const t = at(x);
    if (!t) return best;
    const b = best ? at(best) : null;
    return !b || t > b ? x : best;
  }, undefined);
const maxDate = (...ds: (Date | null | undefined)[]) => ds.filter((d): d is Date => !!d).reduce<Date | null>((a, d) => (!a || d > a ? d : a), null);

export interface Loaded {
  facts: ReportFacts;
  calendarFor: CalendarFor;
  departmentLabel: (id: string | null) => string;
}

export interface LoadInput {
  viewer: Viewer;
  range: DateRange;
  asOf: Date;
  need: readonly FactName[];
  /** Monthly reports: the scorecard KPI facts (Phase 5 loader) for the viewer's companies. */
  scorecardFacts?: boolean;
}

/**
 * Load the facts a page, download or report run needs. Only the requested
 * lists are loaded; every list is already narrowed to what the viewer could
 * possibly see (the pure code checks each record again).
 */
export async function loadDashboardFacts(p: LoadInput): Promise<Loaded> {
  const s = sqlScope(p.viewer);
  const prev = previousRange(p.range);
  // Flow facts: the previous period's start, or the attention look-back if earlier.
  const from = new Date(Math.min(prev.from.getTime(), p.asOf.getTime() - RECENT_DAYS * DAY));
  const to = new Date(Math.max(p.range.to.getTime(), p.asOf.getTime()));
  const need = new Set(p.need);
  const w = { s, from, to, asOf: p.asOf, viewer: p.viewer };
  const facts: ReportFacts = {};
  const nothing = !s.all && !s.companies.length && !s.people.length;
  const [departments, entities, resolveDept] = await Promise.all([
    prisma.department.findMany({ select: { id: true, name: true } }),
    prisma.legalEntity.findMany({ select: { id: true, shortCode: true } }),
    departmentResolver(),
  ]);
  const entityByCode = new Map(entities.filter((e) => e.shortCode).map((e) => [e.shortCode as string, e.id]));
  const entityIds = new Set(entities.map((e) => e.id));
  const companyOfCode = (code: string) => entityByCode.get(code) ?? (entityIds.has(code) ? code : null);
  const ctx: Shared = { ...w, entityByCode, companyOfCode, resolveDept };
  if (!nothing) {
    const jobs: Promise<void>[] = [];
    const add = <K extends FactName>(k: K, fn: () => Promise<DashboardFacts[K]>) => {
      if (need.has(k)) jobs.push(fn().then((x) => void (facts[k] = x)));
    };
    add("tasks", () => loadTasks(ctx));
    add("checklist", () => loadChecklist(ctx));
    add("requisitions", () => loadRequisitions(ctx));
    add("recEvents", () => loadRecEvents(ctx));
    add("interviews", () => loadInterviews(ctx));
    add("applications", () => loadApplications(ctx));
    add("delayFlags", () => loadDelayFlags(ctx));
    add("costs", () => loadCosts(ctx));
    add("eod", () => loadEod(ctx));
    add("approvals", () => loadApprovals(ctx));
    add("grievances", () => loadGrievances(ctx));
    add("attendanceIssues", () => loadAttendance(ctx));
    add("joinerFiles", () => loadJoinerFiles(ctx));
    add("conflicts", () => loadConflicts(ctx));
    add("hires", () => loadHireOutcomes(s.all ? "all" : s.companies));
    add("scorecards", () => loadScores(ctx, p.range));
    add("people", () => loadPeople(ctx));
    add("integrityFlags", () => loadIntegrityFlags(ctx));
    if (p.scorecardFacts && p.range.kind === "MONTH") jobs.push(loadReportScorecardFacts(s, p.range.key, p.asOf).then((x) => void (facts.scorecardFacts = x)));
    await Promise.all(jobs);
    await fillOwnerEmployees(facts);
  }
  // Calendars of everyone whose working days a metric counts.
  const empIds = new Set<string>();
  for (const t of facts.tasks ?? []) empIds.add(t.employeeId);
  for (const c of facts.checklist ?? []) empIds.add(c.employeeId);
  for (const e of facts.eod ?? []) empIds.add(e.employeeId);
  const cals = empIds.size ? await loadEmployeeCalendars([...empIds], from, to) : new Map<string, WorkCalendar>();
  const calendarFor: CalendarFor = (id) => (id ? cals.get(id) : undefined) ?? HR_DEFAULT_CALENDAR;
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  return { facts, calendarFor, departmentLabel: (id) => (id ? deptName.get(id) ?? "Department not found" : "No department") };
}

/** Log a view of the records behind a screen, one log row per record type (spec 2.1; A3, D181). */
export async function logRefViews(actorId: string, refs: readonly Ref[], what: string, only: ReadonlySet<string> | null = CONFIDENTIAL_REF_TYPES): Promise<void> {
  // null = every kind (a figure that is confidential as a whole).
  for (const [type, ids] of refIdsByType(refs, only ?? undefined)) await logConfidentialView(actorId, type, ids, what);
}

/** Facts whose accountable person is known only by User id (requisition owners and the like). */
const USER_OWNED: FactName[] = ["requisitions", "recEvents", "interviews", "applications", "delayFlags", "costs"];

/**
 * A1 (D178): put the owner's Employee id on facts that carry only a User id,
 * so the person filter, the individual view and its drill-down count the same
 * records whichever id they were given.
 */
export async function fillOwnerEmployees(facts: ReportFacts): Promise<void> {
  const lists = USER_OWNED.map((k) => (facts[k] ?? []) as Dims[]);
  const userIds = Array.from(new Set(lists.flat().filter((f) => !f.employeeId && f.userId).map((f) => f.userId as string)));
  if (!userIds.length) return;
  const emps = await prisma.employee.findMany({ where: { userId: { in: userIds }, deletedAt: null }, select: { id: true, userId: true } });
  const byUser = new Map(emps.filter((e) => e.userId).map((e) => [e.userId as string, e.id]));
  applyOwnerEmployees(lists, byUser);
}

/** Settings for the pure layer (management-edited, defaults when unset). */
export async function loadDashboardOptions() {
  const [settings, attention] = await Promise.all([loadDashboardSettings(), loadAttentionSettings()]);
  return { settings, attention };
}

interface Shared {
  s: SqlScope;
  from: Date;
  to: Date;
  asOf: Date;
  viewer: Viewer;
  entityByCode: Map<string, string>;
  companyOfCode: (code: string) => string | null;
  resolveDept: (text: string | null | undefined) => string | null;
}

// ------------------------------------------------------------
// Tasks
// ------------------------------------------------------------
async function leaveByEmployee(employeeIds: string[], from: Date, to: Date): Promise<Map<string, TimeExclusion[]>> {
  const out = new Map<string, TimeExclusion[]>();
  if (!employeeIds.length) return out;
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId: { in: employeeIds }, status: "APPROVED", startDate: { lte: to }, endDate: { gte: from } },
    select: { id: true, employeeId: true, startDate: true, endDate: true, approverId: true, approver: { select: { userId: true } } },
  });
  for (const l of rows) {
    const ex: TimeExclusion = {
      ref: { type: "LeaveRequest", id: l.id, label: `Leave ${istDayKey(l.startDate)} to ${istDayKey(l.endDate)}` },
      kind: "LEAVE",
      start: istTime(istDayKey(l.startDate), "00:00"),
      end: istTime(shiftDayKey(istDayKey(l.endDate), 1), "00:00"),
      reason: "Approved leave",
      confirmedBy: l.approver?.userId ?? l.approverId ?? null,
    };
    out.set(l.employeeId, [...(out.get(l.employeeId) ?? []), ex]);
  }
  return out;
}

async function loadTasks(c: Shared): Promise<TaskFact[]> {
  const scope = c.s.all ? {} : { OR: [{ legalEntityId: { in: c.s.companies } }, { assigneeEmployeeId: { in: c.s.people } }] };
  const rows = await prisma.hrTask.findMany({
    where: { AND: [scope, { OR: [{ status: { in: OPEN_TASK } }, { assignedAt: { gte: c.from } }, { completedAt: { gte: c.from } }, { cancelledAt: { gte: c.from } }, { updatedAt: { gte: c.from } }] }] },
    select: {
      id: true, code: true, title: true, legalEntityId: true, departmentId: true, location: true, assigneeEmployeeId: true, priority: true, status: true,
      assignedAt: true, currentDueAt: true, completedAt: true, cancelledAt: true,
      assignee: { select: { userId: true, firstName: true, lastName: true } },
      events: { select: { kind: true, toStatus: true, actorId: true, source: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      extensions: { select: { status: true } },
      exclusions: { select: { id: true, startedAt: true, endedAt: true, reason: true, confirmedById: true } },
    },
  });
  const ids = rows.map((r) => r.id);
  const [explanations, leave] = await Promise.all([
    ids.length ? prisma.hrDelayExplanation.findMany({ where: { taskId: { in: ids } }, select: { id: true, taskId: true, whyNotCompleted: true, managementNeeded: true, createdAt: true } }) : Promise.resolve([]),
    leaveByEmployee(Array.from(new Set(rows.map((r) => r.assigneeEmployeeId))), new Date(c.from.getTime() - 60 * DAY), c.to),
  ]);
  return rows.map((t): TaskFact => {
    const byPerson = t.events.filter((e) => e.actorId && e.source !== "SYSTEM");
    const accepted = t.completedAt ? latest(t.events.filter((e) => e.toStatus === "SUBMITTED" && e.createdAt <= t.completedAt!), (e) => e.createdAt)?.createdAt ?? t.completedAt : null;
    const exp = latest(explanations.filter((x) => x.taskId === t.id), (x) => x.createdAt);
    const open = OPEN_TASK.includes(t.status as HrTaskStatus);
    const doneAt = accepted ?? c.asOf;
    const deps: TimeExclusion[] = t.exclusions.map((x) => ({ ref: { type: "HrTaskExclusion", id: x.id }, kind: "EXTERNAL_DEPENDENCY", start: x.startedAt, end: x.endedAt, reason: x.reason, confirmedBy: x.confirmedById }));
    const lv = (leave.get(t.assigneeEmployeeId) ?? []).filter((e) => e.start < doneAt && (e.end ?? new Date(8.64e15)) > t.assignedAt);
    return {
      ref: { type: "HrTask", id: t.id, label: `${t.code} ${t.title}` },
      companyId: t.legalEntityId,
      departmentId: t.departmentId,
      location: t.location,
      employeeId: t.assigneeEmployeeId,
      userId: t.assignee.userId,
      label: fullName(t.assignee),
      priority: t.priority as TaskPriority,
      status: t.status as HrTaskStatus,
      assignedAt: t.assignedAt,
      currentDueAt: t.currentDueAt,
      acceptedSubmissionAt: accepted,
      completedAt: t.completedAt,
      cancelledAt: t.cancelledAt,
      lastUpdateAt: maxDate(t.assignedAt, ...byPerson.map((e) => e.createdAt)) ?? t.assignedAt,
      reopenedAt: t.events.filter((e) => e.kind === "STATUS" && e.toStatus === "REOPENED").map((e) => e.createdAt),
      approvedExtensions: t.extensions.filter((x) => x.status === "APPROVED").length,
      pendingExtension: t.extensions.some((x) => x.status === "PENDING"),
      timeExclusions: [...deps, ...lv],
      latestExplanation: exp ? { text: exp.whyNotCompleted, at: exp.createdAt, ref: { type: "HrTask", id: t.id, label: "Delay explanation" } } : null,
      managementHelpRequested: open && !!exp?.managementNeeded,
    };
  });
}

// ------------------------------------------------------------
// Checklists and end-of-day reports
// ------------------------------------------------------------
async function loadChecklist(c: Shared): Promise<ChecklistFact[]> {
  const scope = c.s.all ? {} : { OR: [{ legalEntityId: { in: c.s.companies } }, { ownerEmployeeId: { in: c.s.people } }] };
  const rows = await prisma.hrChecklistInstance.findMany({
    where: { AND: [scope, { OR: [{ status: "OPEN" }, { periodEndsAt: { gte: c.from } }, { dueAt: { gte: c.from } }] }] },
    select: {
      id: true, title: true, frequency: true, legalEntityId: true, ownerEmployeeId: true, periodKey: true, dueAt: true, periodEndsAt: true, status: true,
      owner: { select: { firstName: true, lastName: true, userId: true, departmentId: true, workLocation: true } },
      item: { select: { key: true, template: { select: { key: true } } } },
    },
  });
  const owners = Array.from(new Set(rows.map((r) => r.ownerEmployeeId)));
  const reasons = owners.length ? await prisma.hrMissedDayReason.findMany({ where: { ownerEmployeeId: { in: owners }, createdAt: { gte: c.from } }, select: { id: true, ownerEmployeeId: true, dayKey: true, reason: true, createdAt: true } }) : [];
  return rows.map((r): ChecklistFact => {
    const reason = reasons.find((x) => x.ownerEmployeeId === r.ownerEmployeeId && x.dayKey === istDayKey(r.dueAt));
    return {
      ref: { type: "HrChecklistInstance", id: r.id, label: `${r.title} (${r.periodKey})` },
      companyId: r.legalEntityId,
      departmentId: r.owner.departmentId,
      location: r.owner.workLocation,
      employeeId: r.ownerEmployeeId,
      userId: r.owner.userId,
      label: fullName(r.owner),
      title: r.title,
      frequency: r.frequency as ChecklistFact["frequency"],
      periodKey: r.periodKey,
      dueAt: r.dueAt,
      periodEndsAt: r.periodEndsAt,
      status: r.status as ChecklistStatus,
      scorecardItem: r.item.template.key === "hr-scorecard" || (r.item.key ?? "").startsWith("s-"),
      missedReason: reason ? { text: reason.reason, at: reason.createdAt, ref: { type: "HrMissedDayReason", id: reason.id } } : null,
    };
  });
}

async function loadEod(c: Shared): Promise<EodDueFact[]> {
  const [roles, settings] = await Promise.all([loadEodRoles(), loadEodSettings()]);
  const grants = await liveGrants(roles as HrOpsRole[]);
  if (!grants.length) return [];
  const emps = await prisma.employee.findMany({
    where: { userId: { in: Array.from(new Set(grants.map((g) => g.userId))) }, deletedAt: null },
    select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true, departmentId: true, workLocation: true, dateOfJoining: true, dateOfExit: true },
  });
  const mine = emps.filter((e) => inCompanies(c.s, e.legalEntityId) || c.s.people.includes(e.id));
  if (!mine.length) return [];
  const until = c.asOf < c.to ? c.asOf : c.to;
  const cals = await loadEmployeeCalendars(mine.map((e) => e.id), c.from, until);
  const days: string[] = [];
  for (let d = istDayKey(c.from); istTime(d, "00:00") <= until && days.length < 900; d = shiftDayKey(d, 1)) days.push(d);
  const [reports, firstDays] = await Promise.all([
    prisma.hrEodReport.findMany({ where: { employeeId: { in: mine.map((e) => e.id) }, dayKey: { in: days } }, select: { id: true, employeeId: true, dayKey: true, submittedAt: true } }),
    eodFirstDays(),
  ]);
  const out: EodDueFact[] = [];
  for (const e of mine) {
    const cal = cals.get(e.id) ?? HR_DEFAULT_CALENDAR;
    const firstDay = firstDays.get(e.id) ?? "";
    for (const d of days) {
      const dueAt = eodDueAt(d, settings);
      // Not owed before the report started for them (switch-on day or first writing role).
      if (dueAt > c.asOf || d < firstDay || !eodDueOn(cal, d)) continue;
      if (e.dateOfJoining && istDayKey(e.dateOfJoining) > d) continue;
      if (e.dateOfExit && istDayKey(e.dateOfExit) < d) continue;
      const r = reports.find((x) => x.employeeId === e.id && x.dayKey === d);
      out.push({
        companyId: e.legalEntityId,
        departmentId: e.departmentId,
        location: e.workLocation,
        employeeId: e.id,
        userId: e.userId,
        label: fullName(e),
        dayKey: d,
        dueAt,
        submittedAt: r?.submittedAt ?? null,
        report: r ? { type: "HrEodReport", id: r.id, label: `${fullName(e)} · ${d}` } : null,
      });
    }
  }
  return out;
}

// ------------------------------------------------------------
// Recruitment
// ------------------------------------------------------------
const reqSelect = {
  id: true, legalEntityId: true, ownerUserId: true, band: true, status: true, approvedAt: true, clockStartAt: true, shortlistDueAt: true, offerDueAt: true, joinDueAt: true,
  firstShortlistAt: true, offersAcceptedAt: true, joinedAt: true, heldAt: true, closedAt: true,
  jobOpening: { select: { postingTitle: true, department: true, numberOfPositions: true } },
} as const;

async function loadRequisitions(c: Shared): Promise<RequisitionFact[]> {
  const scope = c.s.all ? {} : { OR: [{ legalEntityId: { in: c.s.companies } }, { ownerUserId: c.s.userId }] };
  const rows = await prisma.recRequisition.findMany({
    where: { AND: [scope, { OR: [{ status: { in: [...RUNNING_REQ, "RAISED"] } }, { closedAt: { gte: c.from } }, { joinedAt: { gte: c.from } }, { approvedAt: { gte: c.from } }, { updatedAt: { gte: c.from } }] }] },
    select: { ...reqSelect, delayFlags: { where: { reason: { not: null } }, select: { id: true, reason: true, reasonAt: true }, orderBy: { reasonAt: "desc" }, take: 1 } },
  });
  const ids = rows.map((r) => r.id);
  const [activity, owners] = await Promise.all([
    ids.length ? prisma.recStageEvent.groupBy({ by: ["requisitionId"], where: { requisitionId: { in: ids }, meaningful: true }, _max: { createdAt: true } }) : Promise.resolve([]),
    prisma.user.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.ownerUserId))) } }, select: { id: true, name: true } }),
  ]);
  return rows.map((r): RequisitionFact => {
    const flag = r.delayFlags[0];
    return {
      ref: { type: "RecRequisition", id: r.id, label: r.jobOpening.postingTitle },
      companyId: r.legalEntityId,
      departmentId: c.resolveDept(r.jobOpening.department),
      userId: r.ownerUserId,
      ownerLabel: owners.find((u) => u.id === r.ownerUserId)?.name ?? undefined,
      title: r.jobOpening.postingTitle,
      band: r.band as Band,
      status: r.status as ReqStatus,
      positions: r.jobOpening.numberOfPositions,
      approvedAt: r.approvedAt,
      clockStartAt: r.clockStartAt,
      shortlistDueAt: r.shortlistDueAt,
      offerDueAt: r.offerDueAt,
      joinDueAt: r.joinDueAt,
      firstShortlistAt: r.firstShortlistAt,
      offersAcceptedAt: r.offersAcceptedAt,
      joinedAt: r.joinedAt,
      heldAt: r.heldAt,
      closedAt: r.closedAt,
      lastActivityAt: maxDate(r.approvedAt, activity.find((a) => a.requisitionId === r.id)?._max.createdAt) ?? r.approvedAt ?? c.asOf,
      latestDelayReason: flag?.reason ? { text: flag.reason, at: flag.reasonAt ?? c.asOf, ref: { type: "RecDelayFlag", id: flag.id } } : null,
    };
  });
}

/** The company, department and owner a recruitment record belongs to: its requisition, else its opening's company code, else the candidate's. */
interface RecPlace {
  companyId: string | null;
  departmentId: string | null;
  ownerUserId: string | null;
  requisitionId: string | null;
}
async function placesOfApplications(c: Shared, appIds: string[]): Promise<Map<string, RecPlace>> {
  const out = new Map<string, RecPlace>();
  if (!appIds.length) return out;
  const apps = await prisma.recApplication.findMany({
    where: { id: { in: appIds } },
    select: { id: true, jobOpening: { select: { entityId: true, department: true, requisition: { select: { id: true, legalEntityId: true, ownerUserId: true } } } } },
  });
  for (const a of apps) {
    const r = a.jobOpening.requisition;
    out.set(a.id, { companyId: r?.legalEntityId ?? c.entityByCode.get(a.jobOpening.entityId) ?? null, departmentId: c.resolveDept(a.jobOpening.department), ownerUserId: r?.ownerUserId ?? null, requisitionId: r?.id ?? null });
  }
  return out;
}
const keepRec = (c: Shared, companyId: string | null, ownerUserId: string | null) => inCompanies(c.s, companyId) || ownerUserId === c.s.userId;

async function loadRecEvents(c: Shared): Promise<RecEventFact[]> {
  const rows = await prisma.recStageEvent.findMany({
    where: { createdAt: { gte: c.from, lt: c.to } },
    select: { id: true, candidateId: true, applicationId: true, requisitionId: true, kind: true, toStage: true, exitKind: true, meaningful: true, actorId: true, createdAt: true },
  });
  const [places, cands, reqs] = await Promise.all([
    placesOfApplications(c, Array.from(new Set(rows.map((r) => r.applicationId).filter((x): x is string => !!x)))),
    prisma.recCandidate.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.candidateId))) } }, select: { id: true, entityId: true, source: true, firstName: true, lastName: true } }),
    prisma.recRequisition.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.requisitionId).filter((x): x is string => !!x))) } }, select: { id: true, legalEntityId: true, ownerUserId: true, jobOpening: { select: { department: true } } } }),
  ]);
  const out: RecEventFact[] = [];
  for (const e of rows) {
    const cand = cands.find((x) => x.id === e.candidateId);
    const place = e.applicationId ? places.get(e.applicationId) : undefined;
    const req = reqs.find((r) => r.id === (e.requisitionId ?? place?.requisitionId));
    const companyId = req?.legalEntityId ?? place?.companyId ?? (cand ? c.entityByCode.get(cand.entityId) ?? null : null);
    const owner = req?.ownerUserId ?? place?.ownerUserId ?? e.actorId ?? null;
    if (!keepRec(c, companyId, owner)) continue;
    out.push({
      ref: { type: "RecStageEvent", id: e.id },
      candidate: { type: "RecCandidate", id: e.candidateId, label: cand ? `${cand.firstName} ${cand.lastName}`.trim() : undefined },
      application: e.applicationId ? { type: "RecApplication", id: e.applicationId } : null,
      requisitionId: req?.id ?? null,
      kind: e.kind as RecEventKind,
      toStage: (e.toStage as AnyStage | null) ?? null,
      exitKind: (e.exitKind as AnyStage | null) ?? null,
      at: e.createdAt,
      source: cand?.source ?? null,
      meaningful: e.meaningful,
      companyId,
      departmentId: req ? c.resolveDept(req.jobOpening.department) : place?.departmentId ?? null,
      userId: owner,
    });
  }
  return out;
}

async function loadInterviews(c: Shared): Promise<InterviewFact[]> {
  const rows = await prisma.recInterview.findMany({
    where: { OR: [{ createdAt: { gte: c.from, lt: c.to } }, { scheduledAt: { gte: c.from, lt: c.to } }] },
    select: { id: true, candidateId: true, applicationId: true, scheduledAt: true, status: true, createdAt: true, interviewerId: true },
  });
  const [places, cands] = await Promise.all([
    placesOfApplications(c, Array.from(new Set(rows.map((r) => r.applicationId).filter((x): x is string => !!x)))),
    prisma.recCandidate.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.candidateId))) } }, select: { id: true, entityId: true, firstName: true, lastName: true } }),
  ]);
  const out: InterviewFact[] = [];
  for (const i of rows) {
    const cand = cands.find((x) => x.id === i.candidateId);
    const place = i.applicationId ? places.get(i.applicationId) : undefined;
    const companyId = place?.companyId ?? (cand ? c.entityByCode.get(cand.entityId) ?? null : null);
    const owner = place?.ownerUserId ?? null;
    if (!keepRec(c, companyId, owner)) continue;
    out.push({
      ref: { type: "RecInterview", id: i.id },
      candidate: { type: "RecCandidate", id: i.candidateId, label: cand ? `${cand.firstName} ${cand.lastName}`.trim() : undefined },
      createdAt: i.createdAt,
      scheduledAt: i.scheduledAt,
      status: i.status as InterviewFact["status"],
      companyId,
      departmentId: place?.departmentId ?? null,
      userId: owner,
    });
  }
  return out;
}

/** Applications on running requisitions (the "stuck" measure looks at live hiring only). */
async function loadApplications(c: Shared): Promise<ApplicationFact[]> {
  const scope = c.s.all ? {} : { OR: [{ legalEntityId: { in: c.s.companies } }, { ownerUserId: c.s.userId }] };
  const reqs = await prisma.recRequisition.findMany({ where: { AND: [scope, { status: { in: RUNNING_REQ } }] }, select: { id: true, jobOpeningId: true, legalEntityId: true, ownerUserId: true, jobOpening: { select: { department: true } } } });
  if (!reqs.length) return [];
  const apps = await prisma.recApplication.findMany({
    where: { jobOpeningId: { in: reqs.map((r) => r.jobOpeningId) } },
    select: { id: true, candidateId: true, jobOpeningId: true, stage: true, hrStage: true, createdAt: true, candidate: { select: { source: true, firstName: true, lastName: true } } },
  });
  const events = apps.length ? await prisma.recStageEvent.findMany({ where: { applicationId: { in: apps.map((a) => a.id) }, toStage: { not: null } }, select: { applicationId: true, toStage: true, createdAt: true } }) : [];
  return apps.map((a): ApplicationFact => {
    const req = reqs.find((r) => r.jobOpeningId === a.jobOpeningId)!;
    const stage = currentStage(a.hrStage, a.stage);
    const into = latest(events.filter((e) => e.applicationId === a.id && e.toStage === stage), (e) => e.createdAt);
    return {
      ref: { type: "RecApplication", id: a.id, label: `${a.candidate.firstName} ${a.candidate.lastName}`.trim() },
      candidate: { type: "RecCandidate", id: a.candidateId },
      stage,
      stageSince: into?.createdAt ?? a.createdAt,
      source: a.candidate.source,
      companyId: req.legalEntityId,
      departmentId: c.resolveDept(req.jobOpening.department),
      userId: req.ownerUserId,
    };
  });
}

async function loadDelayFlags(c: Shared): Promise<DelayFlagFact[]> {
  const scope = c.s.all ? {} : { requisition: { OR: [{ legalEntityId: { in: c.s.companies } }, { ownerUserId: c.s.userId }] } };
  const rows = await prisma.recDelayFlag.findMany({
    where: { AND: [scope, { OR: [{ raisedAt: { gte: c.from } }, { resolvedAt: null }] }] },
    select: { id: true, kind: true, raisedAt: true, resolvedAt: true, reason: true, reasonAt: true, requisition: { select: { id: true, legalEntityId: true, ownerUserId: true, jobOpening: { select: { postingTitle: true, department: true } } } } },
  });
  return rows.map((f): DelayFlagFact => ({
    ref: { type: "RecDelayFlag", id: f.id, label: f.requisition.jobOpening.postingTitle },
    requisition: { type: "RecRequisition", id: f.requisition.id, label: f.requisition.jobOpening.postingTitle },
    kind: f.kind as DeadlineKind | "INACTIVE",
    raisedAt: f.raisedAt,
    resolvedAt: f.resolvedAt,
    reason: f.reason ? { text: f.reason, at: f.reasonAt ?? f.raisedAt, ref: { type: "RecDelayFlag", id: f.id } } : null,
    companyId: f.requisition.legalEntityId,
    departmentId: c.resolveDept(f.requisition.jobOpening.department),
    userId: f.requisition.ownerUserId,
  }));
}

/** Recruitment costs (reversing rows included, so a correction nets out). Dated by the IST day incurred, at midday. */
async function loadCosts(c: Shared): Promise<CostFact[]> {
  const rows = await prisma.hrRecruitmentCost.findMany({
    where: { ...(c.s.all ? {} : { legalEntityId: { in: c.s.companies } }), incurredOn: { gte: new Date(`${istDayKey(c.from)}T00:00:00Z`), lte: new Date(`${istDayKey(c.to)}T00:00:00Z`) } },
    select: { id: true, legalEntityId: true, requisitionId: true, kind: true, amount: true, incurredOn: true, reversesId: true },
  });
  return rows.map((r): CostFact => ({
    ref: { type: "HrRecruitmentCost", id: r.id, label: `${r.kind.replace(/_/g, " ").toLowerCase()}${r.reversesId ? " (reversal)" : ""}` },
    at: istTime(r.incurredOn.toISOString().slice(0, 10), "12:00"),
    amount: Number(r.amount),
    requisitionId: r.requisitionId,
    kind: r.kind,
    companyId: r.legalEntityId,
  }));
}

// ------------------------------------------------------------
// Decisions waiting (the approval centre's items, D11: "nobody can decide it" counts)
// ------------------------------------------------------------
async function approvalHours(): Promise<number> {
  const n = Number((await prisma.hrOpsSetting.findUnique({ where: { key: "approval.dueHours" }, select: { value: true } }))?.value ?? 24);
  return Number.isFinite(n) && n > 0 ? n : 24;
}

/** Who verifies a submitted task, as the attention panel shows it (D189). */
function verifyApprovers(who: TaskVerifiers): Pick<ApprovalFact, "approverUserIds" | "approverLabel" | "verifierFallback"> {
  if (who.by === "VERIFIER") return { approverUserIds: who.userIds, approverLabel: "Verifier" };
  if (who.by === "MANAGEMENT") return { approverUserIds: who.userIds, approverLabel: "Management (no Verifier named)", verifierFallback: true };
  return { approverUserIds: [] };
}

async function loadApprovals(c: Shared): Promise<ApprovalFact[]> {
  const hours = await approvalHours();
  const plus = (d: Date) => new Date(d.getTime() + hours * 3_600_000);
  const companyScope = c.s.all ? {} : { legalEntityId: { in: c.s.companies } };
  const [grants, extensions, submitted, checklist, raised, recApprovals, exits, filings] = await Promise.all([
    liveGrants(["CEO", "MANAGEMENT", "HR_HEAD", "VERIFIER"]),
    prisma.hrTaskExtension.findMany({ where: { status: "PENDING", task: companyScope }, select: { id: true, createdAt: true, dueAt: true, requestedById: true, task: { select: { id: true, code: true, title: true, legalEntityId: true, departmentId: true, location: true, assigneeEmployeeId: true } } } }),
    prisma.hrTask.findMany({ where: { status: "SUBMITTED", ...companyScope }, select: { id: true, code: true, title: true, legalEntityId: true, departmentId: true, location: true, assigneeEmployeeId: true, submittedAt: true, updatedAt: true, assignee: { select: { userId: true } } } }),
    prisma.hrChecklistInstance.findMany({ where: { verificationStatus: "PENDING", ...companyScope }, select: { id: true, title: true, periodKey: true, legalEntityId: true, ownerEmployeeId: true, completedAt: true, updatedAt: true, owner: { select: { userId: true } } } }),
    prisma.recRequisition.findMany({ where: { status: "RAISED", ...companyScope }, select: { id: true, legalEntityId: true, departmentId: true, raisedAt: true, raisedById: true, jobOpening: { select: { postingTitle: true, department: true } } } }),
    prisma.recApproval.findMany({ where: { status: "PENDING" }, select: { id: true, kind: true, candidateId: true, requisitionId: true, offerId: true, requestedById: true, requestedAt: true, dueAt: true } }),
    prisma.hrExitDetail.findMany({ where: { needsConfirmation: true, confirmedAt: null, ...companyScope }, select: { id: true, legalEntityId: true, employeeId: true, recordedById: true, createdAt: true } }),
    prisma.hrStatutoryFiling.findMany({ where: { needsConfirmation: true, confirmedAt: null, ...companyScope }, select: { id: true, legalEntityId: true, createdById: true, createdAt: true } }),
  ]);
  const holders = (roles: HrOpsRole[], scope: { legalEntityId: string; departmentId?: string | null; location?: string | null }, not: (string | null | undefined)[]) =>
    Array.from(new Set(grants.filter((g) => roles.includes(g.role) && (g.legalEntityId == null || g.legalEntityId === scope.legalEntityId) && (g.departmentId == null || g.departmentId === (scope.departmentId ?? null)) && (g.location == null || g.location === (scope.location ?? null))).map((g) => g.userId))).filter((u) => !not.includes(u));
  const out: ApprovalFact[] = [];
  for (const x of extensions) {
    out.push({
      ref: { type: "HrTaskExtension", id: x.id, label: `${x.task.code} deadline request` },
      kind: "EXTENSION",
      title: `Deadline request: ${x.task.code} ${x.task.title}`,
      approverUserIds: holders(["CEO", "MANAGEMENT"], x.task, [x.requestedById]),
      requestedAt: x.createdAt,
      dueAt: x.dueAt,
      subject: { type: "HrTask", id: x.task.id, label: x.task.code },
      companyId: x.task.legalEntityId,
      departmentId: x.task.departmentId,
      location: x.task.location,
      employeeId: x.task.assigneeEmployeeId,
    });
  }
  for (const t of submitted) {
    const since = t.submittedAt ?? t.updatedAt;
    out.push({
      ref: { type: "HrTask", id: t.id, label: `${t.code} ${t.title}` },
      kind: "VERIFICATION",
      title: `Verify: ${t.code} ${t.title}`,
      // D189: the Verifier, else management covering the task — the same rule the action and the approval centre use.
      ...verifyApprovers(taskVerifiers(grants, { ...t, assigneeUserId: t.assignee.userId })),
      requestedAt: since,
      dueAt: plus(since),
      subject: { type: "HrTask", id: t.id, label: t.code },
      companyId: t.legalEntityId,
      departmentId: t.departmentId,
      location: t.location,
      employeeId: t.assigneeEmployeeId,
    });
  }
  for (const i of checklist) {
    const since = i.completedAt ?? i.updatedAt;
    out.push({
      ref: { type: "HrChecklistInstance", id: i.id, label: `${i.title} (${i.periodKey})` },
      kind: "CHECKLIST_VERIFICATION",
      title: `Verify checklist: ${i.title}`,
      approverUserIds: holders(["VERIFIER", "CEO", "MANAGEMENT"], { legalEntityId: i.legalEntityId }, [i.owner.userId]),
      requestedAt: since,
      dueAt: plus(since),
      subject: { type: "HrChecklistInstance", id: i.id },
      companyId: i.legalEntityId,
      employeeId: i.ownerEmployeeId,
    });
  }
  for (const r of raised) {
    out.push({
      ref: { type: "RecRequisition", id: r.id, label: r.jobOpening.postingTitle },
      kind: "REQUISITION",
      title: `Approve requisition: ${r.jobOpening.postingTitle}`,
      // Not the raiser — unless nobody else holds Management for the company (owner decision 22 Dec).
      approverUserIds: holders(["CEO", "MANAGEMENT"], { legalEntityId: r.legalEntityId }, [r.raisedById]).length
        ? holders(["CEO", "MANAGEMENT"], { legalEntityId: r.legalEntityId }, [r.raisedById])
        : holders(["CEO", "MANAGEMENT"], { legalEntityId: r.legalEntityId }, []),
      requestedAt: r.raisedAt,
      dueAt: plus(r.raisedAt),
      subject: { type: "RecRequisition", id: r.id },
      companyId: r.legalEntityId,
      departmentId: r.departmentId ?? c.resolveDept(r.jobOpening.department),
    });
  }
  if (recApprovals.length) {
    // R4: an offer approval may have no requisition; its company and department then come from the offer's opening (as offerContext).
    const offers = await prisma.recOffer.findMany({ where: { id: { in: recApprovals.map((a) => a.offerId).filter((x): x is string => !!x) } }, select: { id: true, jobOpeningId: true } });
    const openingIds = Array.from(new Set(offers.map((o) => o.jobOpeningId).filter((x): x is string => !!x)));
    const [reqs, reqsByOpening, openings, resolve] = await Promise.all([
      prisma.recRequisition.findMany({ where: { id: { in: recApprovals.map((a) => a.requisitionId).filter((x): x is string => !!x) } }, select: { id: true, legalEntityId: true, departmentId: true, jobOpening: { select: { department: true } } } }),
      openingIds.length ? prisma.recRequisition.findMany({ where: { jobOpeningId: { in: openingIds } }, select: { id: true, jobOpeningId: true, legalEntityId: true, departmentId: true } }) : Promise.resolve([]),
      openingIds.length ? prisma.recJobOpening.findMany({ where: { id: { in: openingIds } }, select: { id: true, entityId: true, department: true } }) : Promise.resolve([]),
      approverResolver(recApprovals.map((a) => a.candidateId)),
    ]);
    for (const a of recApprovals) {
      const place = approvalPlace(a, { reqs, reqsByOpening, openings, offers, companyOfCode: c.companyOfCode, resolveDept: c.resolveDept });
      const companyId = place.companyId;
      if (!inCompanies(c.s, companyId)) continue;
      const departmentId = place.departmentId;
      const res = resolve(a.kind as Parameters<typeof approversFor>[0], { legalEntityId: companyId, candidateId: a.candidateId, requesterId: a.requestedById, departmentId });
      const kind: ApprovalKind = a.kind === "SKIP_STAGE" ? "SKIP_STAGE" : "OFFER";
      const requisitionId = a.requisitionId ?? place.requisitionId;
      out.push({
        ref: { type: "RecApproval", id: a.id },
        kind,
        title: kind === "SKIP_STAGE" ? "Approve a stage skip" : "Approve an offer",
        approverUserIds: res.approvers,
        requestedAt: a.requestedAt,
        dueAt: a.dueAt,
        subject: requisitionId ? { type: "RecRequisition", id: requisitionId } : { type: "RecCandidate", id: a.candidateId },
        companyId,
        departmentId,
      });
    }
  }
  // Corrections waiting for management (D121). Grievance confirmations are left out: a grievance is never counted where its subject could see it.
  for (const x of exits) {
    out.push({ ref: { type: "HrExitDetail", id: x.id }, kind: "CORRECTION", title: "Confirm an exit type", approverUserIds: holders(["CEO", "MANAGEMENT"], { legalEntityId: x.legalEntityId }, [x.recordedById]), requestedAt: x.createdAt, dueAt: plus(x.createdAt), subject: { type: "Employee", id: x.employeeId }, companyId: x.legalEntityId });
  }
  for (const f of filings) {
    out.push({ ref: { type: "HrStatutoryFiling", id: f.id }, kind: "CORRECTION", title: "Confirm a filing date", approverUserIds: holders(["CEO", "MANAGEMENT"], { legalEntityId: f.legalEntityId }, [f.createdById]), requestedAt: f.createdAt, dueAt: plus(f.createdAt), subject: { type: "HrStatutoryFiling", id: f.id }, companyId: f.legalEntityId });
  }
  return out;
}

// ------------------------------------------------------------
// People, grievances, attendance, documents, conflicts
// ------------------------------------------------------------
/** A short code for a grievance (no text, no names, spec 2.1). */
export const grievanceCode = (id: string) => `G-${id.slice(-6).toUpperCase()}`;

async function loadGrievances(c: Shared): Promise<GrievanceFact[]> {
  const reader = holdsAnywhere(c.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]);
  const posh = holdsAnywhere(c.viewer, ["POSH_COMMITTEE"]);
  if (!reader && !posh) return [];
  const types = [...(reader ? (["GENERAL", "DISCIPLINE"] as const) : []), ...(posh ? (["POSH"] as const) : [])];
  const rows = await prisma.hrGrievance.findMany({
    where: { type: { in: [...types] }, ...(c.s.all ? {} : { legalEntityId: { in: c.s.companies } }), OR: [{ closedAt: null }, { raisedAt: { gte: c.from } }, { closedAt: { gte: c.from } }] },
    select: { id: true, legalEntityId: true, type: true, aboutEmployeeId: true, raisedAt: true, dueAt: true, closedAt: true, recordedById: true },
  });
  // Never to the person it is about, nor to anyone in their reporting line (spec 2.1, D124, D190):
  // the same gate as the records page.
  const gate = await grievanceGate(c.viewer, rows);
  return rows
    .filter((g) => gate.canHandle(g))
    .map((g): GrievanceFact => ({
      ref: { type: "HrGrievance", id: g.id, label: grievanceCode(g.id) },
      code: grievanceCode(g.id),
      type: g.type as GrievanceFact["type"],
      restricted: g.type === "POSH",
      aboutEmployeeId: g.aboutEmployeeId,
      handlerUserId: g.recordedById,
      raisedAt: g.raisedAt,
      dueAt: g.dueAt,
      closedAt: g.closedAt,
      companyId: g.legalEntityId,
    }));
}

async function loadAttendance(c: Shared): Promise<AttendanceIssueFact[]> {
  const scope = c.s.all ? {} : { OR: [{ employee: { legalEntityId: { in: c.s.companies } } }, { employeeId: { in: c.s.people } }] };
  const rows = await prisma.regularization.findMany({
    where: { AND: [scope, { OR: [{ status: "PENDING" }, { createdAt: { gte: c.from } }] }] },
    select: { id: true, employeeId: true, createdAt: true, decidedAt: true, status: true, employee: { select: { legalEntityId: true, departmentId: true, workLocation: true, userId: true } } },
  });
  return rows.map((r): AttendanceIssueFact => ({
    ref: { type: "Regularization", id: r.id },
    employeeId: r.employeeId,
    raisedAt: r.createdAt,
    resolvedAt: r.status === "PENDING" ? null : r.decidedAt ?? r.createdAt,
    companyId: r.employee.legalEntityId,
    departmentId: r.employee.departmentId,
    location: r.employee.workLocation,
    userId: r.employee.userId,
  }));
}

/** Joiners of the last 90 days and their personnel file (KPI 8's rule: every mandatory document type matched). */
async function loadJoinerFiles(c: Shared): Promise<JoinerFileFact[]> {
  const types = await prisma.hrRequiredDocType.findMany({ where: { active: true, mandatory: true }, select: { name: true, appliesTo: true } });
  if (!types.length) return [];
  const since = new Date(c.asOf.getTime() - 90 * DAY);
  const joiners = await prisma.employee.findMany({
    where: { deletedAt: null, dateOfJoining: { gte: since, lte: c.asOf }, ...(c.s.all ? {} : { OR: [{ legalEntityId: { in: c.s.companies } }, { id: { in: c.s.people } }] }) },
    select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true, departmentId: true, workLocation: true, employmentType: true, dateOfJoining: true },
  });
  if (!joiners.length) return [];
  const docs = await prisma.hrDocument.findMany({ where: { scope: "EMPLOYEE", isActive: true, employeeId: { in: joiners.map((j) => j.id) } }, select: { employeeId: true, title: true, createdAt: true, category: { select: { name: true } } } });
  return joiners.map((j): JoinerFileFact => {
    const needed = types.filter((t) => t.appliesTo === "ALL" || t.appliesTo === String(j.employmentType));
    const mine = docs.filter((d) => d.employeeId === j.id).map((d) => ({ title: d.title, categoryName: d.category?.name ?? null, at: d.createdAt }));
    const times = needed.map((t) => mine.filter((d) => docMatches(t.name, d)).map((d) => d.at.getTime()).sort((a, b) => a - b)[0]);
    const missing = times.filter((t) => t == null).length;
    return {
      ref: { type: "Employee", id: j.id, label: fullName(j) },
      employeeId: j.id,
      dueAt: istTime(shiftDayKey(istDayKey(j.dateOfJoining!), 7), "23:59"),
      completeAt: missing === 0 ? (needed.length ? new Date(Math.max(...(times as number[]))) : j.dateOfJoining!) : null,
      missingDocs: missing,
      companyId: j.legalEntityId,
      departmentId: j.departmentId,
      location: j.workLocation,
      userId: j.userId,
    };
  });
}

async function loadConflicts(c: Shared): Promise<ConflictFact[]> {
  const rows = await prisma.recConflict.findMany({ where: { status: "OPEN" }, select: { id: true, candidateId: true, userId: true, createdAt: true } });
  if (!rows.length) return [];
  const cands = await prisma.recCandidate.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.candidateId))) } }, select: { id: true, entityId: true, firstName: true, lastName: true } });
  const users = rows.map((r) => r.userId).filter((x): x is string => !!x);
  const [moved, decided, interviewed] = users.length
    ? await Promise.all([
        prisma.recStageEvent.findMany({ where: { actorId: { in: users }, candidateId: { in: rows.map((r) => r.candidateId) } }, select: { actorId: true, candidateId: true } }),
        prisma.recApproval.findMany({ where: { decidedById: { in: users }, candidateId: { in: rows.map((r) => r.candidateId) } }, select: { decidedById: true, candidateId: true } }),
        prisma.recInterview.findMany({ where: { interviewerId: { in: users }, candidateId: { in: rows.map((r) => r.candidateId) }, status: "COMPLETED" }, select: { interviewerId: true, candidateId: true } }),
      ])
    : [[], [], []];
  const out: ConflictFact[] = [];
  for (const r of rows) {
    // Never to the matched person (D61, D78).
    if (r.userId && r.userId === c.viewer.userId) continue;
    const cand = cands.find((x) => x.id === r.candidateId);
    const companyId = cand ? c.entityByCode.get(cand.entityId) ?? null : null;
    if (!inCompanies(c.s, companyId)) continue;
    const acted = !!r.userId && (moved.some((m) => m.actorId === r.userId && m.candidateId === r.candidateId) || decided.some((m) => m.decidedById === r.userId && m.candidateId === r.candidateId) || interviewed.some((m) => m.interviewerId === r.userId && m.candidateId === r.candidateId));
    out.push({ ref: { type: "RecConflict", id: r.id }, candidate: { type: "RecCandidate", id: r.candidateId, label: cand ? `${cand.firstName} ${cand.lastName}`.trim() : undefined }, matchedUserId: r.userId, raisedAt: r.createdAt, acted, companyId });
  }
  return out;
}

async function loadPeople(c: Shared): Promise<PersonFact[]> {
  const emps = await prisma.employee.findMany({
    where: { deletedAt: null, OR: [{ dateOfExit: null }, { dateOfExit: { gte: new Date(c.from.getTime() - DAY) } }], ...(c.s.all ? {} : { AND: [{ OR: [{ legalEntityId: { in: c.s.companies } }, { id: { in: c.s.people } }] }] }) },
    select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true, departmentId: true, workLocation: true, dateOfJoining: true, dateOfExit: true, reportingManagerId: true, department: { select: { name: true } } },
  });
  const leavers = emps.filter((e) => e.dateOfExit);
  const journeys = leavers.length
    ? await prisma.employeeJourney.findMany({ where: { employeeId: { in: leavers.map((l) => l.id) }, type: "OFFBOARDING" }, select: { id: true, employeeId: true, createdAt: true, exitInterview: { select: { id: true } } }, orderBy: { createdAt: "desc" } })
    : [];
  const details = journeys.length ? await prisma.hrExitDetail.findMany({ where: { journeyId: { in: journeys.map((j) => j.id) } }, select: { journeyId: true, exitType: true, needsConfirmation: true, confirmedAt: true } }) : [];
  return emps.map((e): PersonFact => {
    // D92/D121/D177: the same rule as scorecard KPI 11 (latest offboarding journey; an unconfirmed "involuntary" counts as a resignation).
    const x = e.dateOfExit ? classifyExit(e.id, journeys, details) : null;
    return {
      ref: { type: "Employee", id: e.id, label: fullName(e) },
      employeeId: e.id,
      userId: e.userId,
      label: fullName(e),
      departmentLabel: e.department?.name ?? null,
      joinedAt: e.dateOfJoining,
      exitAt: e.dateOfExit,
      voluntaryExit: x ? x.voluntary : null,
      exitInterview: x?.exitInterview ?? null,
      reportingManagerId: e.reportingManagerId,
      companyId: e.legalEntityId,
      departmentId: e.departmentId,
      location: e.workLocation,
    };
  });
}

async function loadIntegrityFlags(c: Shared): Promise<IntegrityFlagFact[]> {
  const rows = await prisma.hrIntegrityFlag.findMany({
    where: { OR: [{ raisedAt: { gte: c.from } }, { status: "OPEN" }], ...(c.s.all ? {} : { AND: [{ OR: [{ legalEntityId: { in: c.s.companies } }, { subjectUserId: c.s.userId }] }] }) },
    select: { id: true, kind: true, severity: true, status: true, raisedAt: true, title: true, legalEntityId: true, subjectUserId: true, subjectEmployeeId: true },
  });
  return rows.map((f): IntegrityFlagFact => ({
    ref: { type: "HrIntegrityFlag", id: f.id, label: f.title },
    kind: f.kind,
    severity: f.severity as IntegrityFlagFact["severity"],
    status: f.status as IntegrityFlagFact["status"],
    raisedAt: f.raisedAt,
    title: f.title,
    companyId: f.legalEntityId,
    userId: f.subjectUserId,
    employeeId: f.subjectEmployeeId,
  }));
}

// ------------------------------------------------------------
// Scorecards (Phase 5 snapshots)
// ------------------------------------------------------------
function snap(r: { id: string; periodKey: string; score: number | null; rating: string | null; shadow: boolean; status: string; result: unknown }): ScoreSnapshot {
  const res = (r.result ?? {}) as Partial<ScorecardResult>;
  return {
    ref: { type: "HrScorecardSnapshot", id: r.id, label: r.periodKey },
    periodKey: r.periodKey,
    score: r.score,
    rating: (r.rating as Rating | null) ?? null,
    shadowRating: (res.shadowRating as Rating | null | undefined) ?? null,
    shadow: r.shadow,
    status: r.status === "INSUFFICIENT_DATA" ? "INSUFFICIENT_DATA" : "SCORED",
  };
}

/** Each scored person's latest snapshot up to the period's month, and the month before (latest revision of each). */
async function loadScores(c: Shared, range: DateRange): Promise<ScoreFact[]> {
  const subjects = await scorecardSubjects();
  const mine = subjects.filter((s) => inCompanies(c.s, s.legalEntityId) || s.userId === c.s.userId || c.s.people.includes(s.employeeId));
  if (!mine.length) return [];
  const upTo = istDayKey(new Date(range.to.getTime() - 1)).slice(0, 7);
  const rows = await prisma.hrScorecardSnapshot.findMany({
    where: { subjectEmployeeId: { in: mine.map((s) => s.employeeId) }, periodKey: { lte: upTo } },
    orderBy: [{ periodKey: "desc" }, { revision: "desc" }],
    select: { id: true, subjectEmployeeId: true, periodKey: true, revision: true, score: true, rating: true, shadow: true, status: true, result: true, indicators: true },
  });
  return mine.map((s): ScoreFact => {
    const own = rows.filter((r) => r.subjectEmployeeId === s.employeeId);
    const cur = own[0];
    const prevRow = cur ? own.find((r) => r.periodKey === previousMonthKey(cur.periodKey)) : undefined;
    return {
      employeeId: s.employeeId,
      userId: s.userId,
      label: s.name,
      current: cur ? snap(cur) : null,
      previous: prevRow ? snap(prevRow) : null,
      indicators: ((cur?.indicators as unknown as IndicatorResult[] | null) ?? []),
      companyId: s.legalEntityId,
    };
  });
}

/** Monthly reports: the scorecard KPI facts (Phase 5 loader) of the first HR Head whose companies the viewer covers. */
async function loadReportScorecardFacts(s: SqlScope, periodKey: string, asOf: Date) {
  const subjects = await scorecardSubjects();
  const subject = subjects.find((x) => s.all || x.companies.some((co) => s.companies.includes(co)));
  if (!subject) return undefined;
  return (await loadScorecardFacts(subject, periodKey, asOf)).facts;
}

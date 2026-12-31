import { describe, expect, it } from "vitest";
import type { Grant, HrOpsRole, Viewer } from "./access";
import { HR_DEFAULT_CALENDAR as HR } from "./calendar";
import { isNeutral } from "./integrity";
import type { HireOutcome } from "./quality-of-hire";
import type { IndicatorResult, Ref } from "./scorecard";
import {
  ATTENTION_DEFAULTS,
  ATTENTION_RULES,
  DASHBOARD_DEFAULTS,
  HR_HEADLINE,
  METRICS,
  metricMeaning,
  metricTone,
  METRIC_KEYS,
  ageLabel,
  attentionPanel,
  checkAttentionSettings,
  checkDashboardSettings,
  computeDashboardMetrics,
  computeMetric,
  customRange,
  dayRange,
  drillHref,
  drillRecords,
  hrDashboard,
  individualView,
  isFresh,
  isPreJoin,
  monthRange,
  openPositionRows,
  parseDrillQuery,
  parseRange,
  previousRange,
  recruitmentBySource,
  recruitmentDashboard,
  traceErrors,
  weekRange,
  type ApplicationFact,
  type ApprovalFact,
  type ChecklistFact,
  type ConflictFact,
  type CostFact,
  type DashboardFacts,
  type DashboardFilter,
  type DelayFlagFact,
  type EodDueFact,
  type GrievanceFact,
  type IntegrityFlagFact,
  type InterviewFact,
  type MetricKey,
  type PersonFact,
  type RecEventFact,
  type RequisitionFact,
  type ScoreFact,
  type TaskFact,
} from "./dashboards";

// ------------------------------------------------------------
// Fixtures (synthetic only)
// ------------------------------------------------------------

const ist = (s: string) => new Date(`${s}+05:30`);
const ref = (type: string, id: string): Ref => ({ type, id, label: id });
const ids = (refs: Ref[] | undefined) => (refs ?? []).map((r) => r.id).sort();
const NOW = ist("2026-12-21T15:00:00"); // Monday
const DEC = monthRange("2026-12");

type G = [HrOpsRole, string | null, (string | null)?];
function viewer(p: { userId: string; employeeId?: string | null; grants?: G[]; manages?: string[] }): Viewer {
  return {
    userId: p.userId,
    employeeId: p.employeeId ?? null,
    grants: (p.grants ?? []).map(([role, legalEntityId, departmentId]): Grant => ({ role, legalEntityId, departmentId: departmentId ?? null, location: null })),
    isSuperAdmin: false,
    bootstrapOpen: false,
    managedEmployeeIds: new Set(p.manages ?? []),
  };
}

const MD = viewer({ userId: "u-md", employeeId: "emp-md", grants: [["CEO", null]] });
const MGMT_A = viewer({ userId: "u-ma", employeeId: "emp-ma", grants: [["MANAGEMENT", "coA"]] });
const HR_HEAD = viewer({ userId: "u-hr", employeeId: "emp-hr", grants: [["HR_HEAD", null]] });
const HR_EXEC = viewer({ userId: "u-hx", employeeId: "emp-hx", grants: [["HR_EXECUTIVE", null]] });
const RECRUITER = viewer({ userId: "u-rc", employeeId: "emp-rc", grants: [["RECRUITER", "coA"]] });
const AUDITOR = viewer({ userId: "u-au", grants: [["AUDITOR", null]] });
const DEPT_HEAD = viewer({ userId: "u-dh", employeeId: "emp-dh", grants: [["DEPARTMENT_HEAD", "coA", "d-sales"]] });
const EMPLOYEE = viewer({ userId: "u-x", employeeId: "emp-x" });
const MANAGER = viewer({ userId: "u-mgr", employeeId: "emp-mgr", manages: ["emp-x"] });
const POSH = viewer({ userId: "u-posh", employeeId: "emp-posh", grants: [["MANAGEMENT", "coA"], ["POSH_COMMITTEE", "coA"]] });

const filter = (p: Partial<DashboardFilter> = {}): DashboardFilter => ({ range: DEC, asOf: NOW, ...p });

function task(id: string, p: Partial<TaskFact> = {}): TaskFact {
  return {
    ref: ref("HrTask", id),
    companyId: "coA",
    departmentId: "d-hr",
    location: "HYD",
    employeeId: "emp-hr",
    label: "HR Head",
    priority: "MEDIUM",
    status: "IN_PROGRESS",
    assignedAt: ist("2026-12-01T10:00:00"),
    currentDueAt: ist("2026-12-28T19:00:00"),
    acceptedSubmissionAt: null,
    completedAt: null,
    cancelledAt: null,
    lastUpdateAt: ist("2026-12-21T10:00:00"),
    reopenedAt: [],
    approvedExtensions: 0,
    pendingExtension: false,
    ...p,
  };
}

const TASKS: TaskFact[] = [
  task("t1", { status: "COMPLETED", currentDueAt: ist("2026-12-05T19:00:00"), acceptedSubmissionAt: ist("2026-12-05T12:00:00"), completedAt: ist("2026-12-06T11:00:00") }),
  task("t2", { status: "COMPLETED", currentDueAt: ist("2026-12-05T19:00:00"), acceptedSubmissionAt: ist("2026-12-08T12:00:00"), completedAt: ist("2026-12-08T13:00:00"), reopenedAt: [ist("2026-12-07T10:00:00")] }),
  task("t3", {
    status: "COMPLETED",
    currentDueAt: ist("2026-12-05T19:00:00"),
    acceptedSubmissionAt: ist("2026-12-07T12:00:00"),
    completedAt: ist("2026-12-07T13:00:00"),
    timeExclusions: [{ ref: ref("HrTaskExclusion", "x3"), kind: "EXTERNAL_DEPENDENCY", start: ist("2026-12-04T10:00:00"), end: ist("2026-12-08T10:00:00"), reason: "Bank portal down", confirmedBy: "u-md" }],
  }),
  task("t4", { priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00"), lastUpdateAt: ist("2026-12-15T10:00:00") }),
  task("t5", { status: "ACKNOWLEDGED", priority: "HIGH", currentDueAt: ist("2026-12-21T19:00:00") }),
  task("t6", { status: "SUBMITTED", currentDueAt: ist("2026-12-20T19:00:00"), lastUpdateAt: ist("2026-12-01T10:00:00") }),
  task("t7", { status: "BLOCKED", pendingExtension: true, approvedExtensions: 2, lastUpdateAt: ist("2026-12-10T10:00:00"), reopenedAt: [ist("2026-11-10T10:00:00"), ist("2026-12-03T10:00:00")] }),
  task("t8", { status: "CANCELLED", assignedAt: ist("2026-12-02T10:00:00"), cancelledAt: ist("2026-12-03T10:00:00") }),
  task("t9", { companyId: "coB", employeeId: "emp-y", label: "Exec Y", priority: "HIGH", currentDueAt: ist("2026-12-20T19:00:00") }),
  task("t10", { status: "COMPLETED", assignedAt: ist("2026-11-20T10:00:00"), currentDueAt: ist("2026-11-25T19:00:00"), acceptedSubmissionAt: ist("2026-11-24T12:00:00"), completedAt: ist("2026-11-25T11:00:00") }),
  task("t11", { employeeId: "emp-x", label: "Employee X", status: "AWAITING_INFO", currentDueAt: ist("2026-12-19T19:00:00") }),
];

function check(id: string, p: Partial<ChecklistFact> = {}): ChecklistFact {
  return { ref: ref("HrChecklistInstance", id), companyId: "coA", employeeId: "emp-hr", label: "HR Head", title: `Item ${id}`, frequency: "DAILY", periodKey: "2026-12-18", dueAt: ist("2026-12-18T19:00:00"), periodEndsAt: ist("2026-12-19T00:00:00"), status: "DONE", ...p };
}

const CHECKLIST: ChecklistFact[] = [
  check("c1", { status: "DONE" }),
  check("c2", { status: "AUTO_DONE" }),
  check("c3", { status: "LATE_DONE" }),
  check("c4", { status: "MISSED", missedReason: { text: "Interviews ran over", at: ist("2026-12-19T11:00:00"), ref: ref("HrMissedDayReason", "mr1") } }),
  check("c5", { status: "OPEN", periodKey: "2026-12-21", dueAt: ist("2026-12-21T10:30:00"), periodEndsAt: ist("2026-12-22T00:00:00") }),
  check("c6", { status: "OPEN", periodKey: "2026-12-21", dueAt: ist("2026-12-21T19:00:00"), periodEndsAt: ist("2026-12-22T00:00:00") }),
  check("c7", { frequency: "WEEKLY", status: "MISSED", periodKey: "2026-W50", dueAt: ist("2026-12-12T19:00:00"), periodEndsAt: ist("2026-12-14T00:00:00"), scorecardItem: true }),
];

function req(id: string, p: Partial<RequisitionFact> = {}): RequisitionFact {
  return {
    ref: ref("RecRequisition", id),
    companyId: "coA",
    departmentId: "d-sales",
    userId: "u-rc",
    ownerLabel: "Recruiter",
    title: `Position ${id}`,
    band: "B",
    status: "SOURCING",
    positions: 1,
    approvedAt: ist("2026-12-01T10:00:00"),
    clockStartAt: ist("2026-12-01T10:00:00"),
    shortlistDueAt: ist("2026-12-05T23:59:00"),
    offerDueAt: ist("2026-12-13T23:59:00"),
    joinDueAt: ist("2026-12-22T23:59:00"),
    firstShortlistAt: ist("2026-12-04T12:00:00"),
    offersAcceptedAt: null,
    joinedAt: null,
    heldAt: null,
    closedAt: null,
    lastActivityAt: ist("2026-12-19T12:00:00"),
    ...p,
  };
}

const REQS: RequisitionFact[] = [
  req("r1"),
  req("r2", { band: "LAUNCH", shortlistDueAt: null, offerDueAt: ist("2026-12-24T23:59:00"), joinDueAt: ist("2026-12-28T23:59:00"), firstShortlistAt: null, approvedAt: ist("2026-12-11T10:00:00"), clockStartAt: ist("2026-12-11T10:00:00"), lastActivityAt: ist("2026-12-10T10:00:00") }),
  req("r3", { status: "ON_HOLD", band: "C", approvedAt: ist("2026-11-01T10:00:00"), clockStartAt: ist("2026-11-01T10:00:00"), heldAt: ist("2026-11-20T10:00:00"), offerDueAt: ist("2026-11-26T23:59:00"), departmentId: "d-ops" }),
  req("r4", { status: "FILLED", joinedAt: ist("2026-12-10T10:00:00"), offersAcceptedAt: ist("2026-12-08T10:00:00"), closedAt: ist("2026-12-10T10:00:00") }),
  req("r5", { status: "RAISED", approvedAt: null, clockStartAt: null, shortlistDueAt: null, offerDueAt: null, joinDueAt: null, firstShortlistAt: null }),
];

let evN = 0;
function ev(p: Partial<RecEventFact> & Pick<RecEventFact, "kind" | "at">): RecEventFact {
  evN++;
  return { ref: ref("RecStageEvent", `e${evN}`), companyId: "coA", departmentId: "d-sales", userId: "u-rc", candidate: ref("RecCandidate", "c1"), application: ref("RecApplication", "a1"), requisitionId: "r1", toStage: null, exitKind: null, source: "LinkedIn", meaningful: true, ...p };
}

const EVENTS: RecEventFact[] = [
  ev({ kind: "ADDED", at: ist("2026-12-02T10:00:00"), toStage: "SOURCED" }),
  ev({ kind: "ADDED", at: ist("2026-12-03T10:00:00"), candidate: ref("RecCandidate", "c2"), application: ref("RecApplication", "a2"), source: "Referral" }),
  ev({ kind: "ADDED", at: ist("2026-11-28T10:00:00"), candidate: ref("RecCandidate", "c3"), application: ref("RecApplication", "a3") }),
  ev({ kind: "STAGE", toStage: "SHORTLISTED", at: ist("2026-12-04T12:00:00") }),
  ev({ kind: "STAGE", toStage: "SHORTLISTED", at: ist("2026-12-10T12:00:00") }),
  ev({ kind: "INTERVIEW_HELD", at: ist("2026-12-06T12:00:00") }),
  ev({ kind: "INTERVIEW_HELD", at: ist("2026-12-07T12:00:00"), candidate: ref("RecCandidate", "c2"), application: ref("RecApplication", "a2"), source: "Referral" }),
  ev({ kind: "EXIT", exitKind: "NO_SHOW", at: ist("2026-12-08T12:00:00"), candidate: ref("RecCandidate", "c2"), application: ref("RecApplication", "a2"), source: "Referral" }),
  ev({ kind: "STAGE", toStage: "OFFER_RELEASED", at: ist("2026-12-09T12:00:00") }),
  ev({ kind: "STAGE", toStage: "OFFER_ACCEPTED", at: ist("2026-12-11T12:00:00") }),
  ev({ kind: "STAGE", toStage: "JOINED", at: ist("2026-12-15T10:00:00") }),
  ev({ kind: "STAGE", toStage: "JOINED", at: ist("2026-12-16T10:00:00"), candidate: ref("RecCandidate", "c4"), application: ref("RecApplication", "a4"), requisitionId: null, source: "Job board" }),
  ev({ kind: "EXIT", exitKind: "FAILED_TO_JOIN", at: ist("2026-12-17T10:00:00"), candidate: ref("RecCandidate", "c5"), application: ref("RecApplication", "a5") }),
  ev({ kind: "POOL_STAGE", at: ist("2026-12-21T11:00:00"), meaningful: false }),
  ev({ kind: "STAGE", toStage: "HR_SCREENING", at: ist("2026-12-21T12:00:00"), candidate: ref("RecCandidate", "c6"), application: ref("RecApplication", "a6") }),
];

const INTERVIEWS: InterviewFact[] = [
  { ref: ref("RecInterview", "i1"), companyId: "coA", departmentId: "d-sales", candidate: ref("RecCandidate", "c1"), createdAt: ist("2026-12-04T13:00:00"), scheduledAt: ist("2026-12-06T12:00:00"), status: "COMPLETED" },
  { ref: ref("RecInterview", "i2"), companyId: "coA", departmentId: "d-sales", candidate: ref("RecCandidate", "c2"), createdAt: ist("2026-12-05T13:00:00"), scheduledAt: ist("2026-12-08T12:00:00"), status: "CANCELLED" },
  { ref: ref("RecInterview", "i3"), companyId: "coA", departmentId: "d-sales", candidate: ref("RecCandidate", "c3"), createdAt: ist("2026-11-29T13:00:00"), scheduledAt: ist("2026-12-01T12:00:00"), status: "COMPLETED" },
];

const app = (id: string, stage: ApplicationFact["stage"], since: string): ApplicationFact => ({ ref: ref("RecApplication", id), companyId: "coA", departmentId: "d-sales", userId: "u-rc", candidate: ref("RecCandidate", `c-${id}`), stage, stageSince: ist(since), source: "LinkedIn" });
const APPS: ApplicationFact[] = [app("a6", "HR_SCREENING", "2026-12-01T10:00:00"), app("a7", "SHORTLISTED", "2026-12-18T10:00:00"), app("a8", "REJECTED", "2026-11-01T10:00:00"), app("a9", "JOINED", "2026-11-01T10:00:00"), app("a10", "OFFER_RELEASED", "2026-12-14T15:00:00")];

const FLAGS: DelayFlagFact[] = [
  { ref: ref("RecDelayFlag", "f1"), companyId: "coA", departmentId: "d-sales", userId: "u-rc", requisition: ref("RecRequisition", "r1"), kind: "OFFER_DUE", raisedAt: ist("2026-12-14T00:05:00"), resolvedAt: null, reason: { text: "Two candidates declined", at: ist("2026-12-14T11:00:00"), ref: ref("RecDelayFlag", "f1") } },
  { ref: ref("RecDelayFlag", "f2"), companyId: "coA", departmentId: "d-sales", userId: "u-rc", requisition: ref("RecRequisition", "r2"), kind: "INACTIVE", raisedAt: ist("2026-12-16T10:00:00"), resolvedAt: null, reason: null },
];

const COSTS: CostFact[] = [
  { ref: ref("HrRecruitmentCost", "k1"), companyId: "coA", at: ist("2026-12-05T10:00:00"), amount: 30000, requisitionId: "r1", kind: "AGENCY" },
  { ref: ref("HrRecruitmentCost", "k2"), companyId: "coA", at: ist("2026-12-20T10:00:00"), amount: 12000, requisitionId: null, kind: "JOB_BOARD" },
  { ref: ref("HrRecruitmentCost", "k3"), companyId: "coA", at: ist("2026-11-30T10:00:00"), amount: 5000, requisitionId: null, kind: "JOB_BOARD" },
];

const eod = (day: string, submitted: string | null, emp = "emp-hr"): EodDueFact => ({ companyId: "coA", employeeId: emp, userId: emp === "emp-hr" ? "u-hr" : "u-hx", label: emp, dayKey: day, dueAt: ist(`${day}T19:00:00`), submittedAt: submitted ? ist(submitted) : null, report: submitted ? ref("HrEodReport", `eod-${emp}-${day}`) : null });
const EOD: EodDueFact[] = [eod("2026-12-17", "2026-12-17T18:50:00"), eod("2026-12-18", "2026-12-19T10:00:00"), eod("2026-12-19", null), eod("2026-12-21", null)];

const person = (id: string, p: Partial<PersonFact> = {}): PersonFact => ({ ref: ref("Employee", id), companyId: "coA", departmentId: "d-sales", departmentLabel: "Sales", employeeId: id, userId: null, label: id, joinedAt: ist("2025-01-01T10:00:00"), exitAt: null, voluntaryExit: null, exitInterview: null, reportingManagerId: null, ...p });
const PEOPLE: PersonFact[] = [
  person("p1"),
  person("p2", { departmentId: "d-ops", departmentLabel: "Operations" }),
  person("p3", { joinedAt: ist("2026-12-10T10:00:00") }),
  person("p4", { exitAt: ist("2026-12-15T10:00:00"), voluntaryExit: true, exitInterview: ref("ExitInterview", "x4") }),
  person("p5", { exitAt: ist("2026-12-20T10:00:00"), voluntaryExit: null }),
  person("p6", { exitAt: ist("2026-12-05T10:00:00"), voluntaryExit: false, departmentId: "d-ops", departmentLabel: "Operations" }),
  person("p7", { exitAt: ist("2026-11-15T10:00:00"), voluntaryExit: true }),
];

const INTEGRITY: IntegrityFlagFact[] = [
  { ref: ref("HrIntegrityFlag", "g1"), companyId: "coA", userId: "u-hr", employeeId: "emp-hr", kind: "REPEATED_EXTENSIONS", severity: "MEDIUM", status: "OPEN", raisedAt: ist("2026-12-10T10:00:00"), title: "Needs review: deadline extended 2 times" },
  { ref: ref("HrIntegrityFlag", "g2"), companyId: "coA", userId: "u-hx", employeeId: "emp-hx", kind: "BULK_UPDATE", severity: "LOW", status: "EXPLAINED", raisedAt: ist("2026-12-12T10:00:00"), title: "Needs review: 12 records changed in 4 minutes" },
];

const APPROVALS: ApprovalFact[] = [
  { ref: ref("HrTaskExtension", "x7"), companyId: "coA", kind: "EXTENSION", title: "Deadline request on t7", approverUserIds: ["u-md"], approverLabel: "MD", requestedAt: ist("2026-12-18T10:00:00"), dueAt: ist("2026-12-19T10:00:00"), subject: ref("HrTask", "t7") },
  { ref: ref("HrTask", "t6-verify"), companyId: "coA", kind: "VERIFICATION", title: "Verify t6", approverUserIds: [], requestedAt: ist("2026-12-21T09:00:00"), dueAt: ist("2026-12-22T09:00:00"), subject: ref("HrTask", "t6") },
  { ref: ref("RecApproval", "ap1"), companyId: "coA", kind: "OFFER", title: "Offer budget", approverUserIds: ["u-md"], requestedAt: ist("2026-12-21T12:00:00"), dueAt: ist("2026-12-22T12:00:00"), subject: ref("RecOffer", "o1") },
];

const FACTS: DashboardFacts = { tasks: TASKS, checklist: CHECKLIST, requisitions: REQS, recEvents: EVENTS, interviews: INTERVIEWS, applications: APPS, delayFlags: FLAGS, costs: COSTS, eod: EOD, people: PEOPLE, integrityFlags: INTEGRITY, approvals: APPROVALS };

const m = (key: MetricKey, v: Viewer = MD, f: DashboardFilter = filter(), facts: DashboardFacts = FACTS) => computeMetric(key, v, facts, f)!;

// ------------------------------------------------------------
// Periods
// ------------------------------------------------------------

describe("periods", () => {
  it("builds day, week and month ranges in IST", () => {
    const d = dayRange("2026-12-21");
    expect(d.from.toISOString()).toBe("2026-12-20T18:30:00.000Z");
    expect(d.to.toISOString()).toBe("2026-12-21T18:30:00.000Z");
    const w = weekRange("2026-12-23");
    expect(w.key).toBe("2026-W52");
    expect(w.from.toISOString()).toBe(ist("2026-12-21T00:00:00").toISOString());
    expect(w.to.toISOString()).toBe(ist("2026-12-28T00:00:00").toISOString());
    expect(DEC.from.toISOString()).toBe(ist("2026-12-01T00:00:00").toISOString());
    expect(DEC.label).toBe("Dec 2026");
  });

  it("finds the previous period of the same kind", () => {
    expect(previousRange(dayRange("2027-01-01")).key).toBe("2026-12-31");
    expect(previousRange(weekRange("2027-01-04")).key).toBe("2026-W53");
    expect(previousRange(monthRange("2027-01")).key).toBe("2026-12");
    const c = customRange("2026-12-11", "2026-12-20");
    const p = previousRange(c);
    expect(p.key).toBe("2026-12-01..2026-12-10");
    expect(p.to.getTime()).toBe(c.from.getTime());
  });

  it("parses a range back from a link and refuses bad input", () => {
    for (const r of [dayRange("2026-12-21"), weekRange("2026-12-21"), weekRange("2027-01-01"), monthRange("2026-12"), customRange("2026-12-01", "2026-12-15")]) {
      expect(parseRange(r.kind, r.key)).toEqual(r);
    }
    expect(() => dayRange("2026-02-30")).toThrow();
    expect(() => parseRange("WEEK", "2026-W60")).toThrow();
    expect(() => parseRange("YEAR", "2026")).toThrow();
    expect(() => customRange("2026-12-10", "2026-12-01")).toThrow();
    expect(() => customRange("2025-01-01", "2026-12-31")).toThrow();
  });
});

// ------------------------------------------------------------
// 10.1 task metrics
// ------------------------------------------------------------

describe("HR dashboard: task metrics", () => {
  it("counts assigned, due today, completed and on time", () => {
    expect(ids(m("tasks_assigned").refs)).toEqual(["t1", "t11", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"]);
    expect(ids(m("tasks_due_today").refs)).toEqual(["t5"]);
    expect(ids(m("tasks_completed").refs)).toEqual(["t1", "t2", "t3"]);
    // t3 was late by the clock, but a confirmed dependency covers it; t2 was late.
    expect(ids(m("tasks_completed_on_time").refs)).toEqual(["t1", "t3"]);
    const rate = m("tasks_on_time_rate");
    expect([rate.value, rate.numerator, rate.denominator]).toEqual([66.7, 2, 3]);
    expect(ids(rate.groups.find((g) => g.key === "missed")!.refs)).toEqual(["t2"]);
  });

  it("counts pending, overdue, high priority, awaiting approval, blocked and stale", () => {
    expect(ids(m("tasks_pending").refs)).toEqual(["t11", "t4", "t5", "t6", "t7", "t9"]);
    // t6 is submitted: not overdue (its clock stopped); t5 is due later today.
    expect(ids(m("tasks_overdue").refs)).toEqual(["t11", "t4", "t9"]);
    expect(ids(m("tasks_high_priority_pending").refs)).toEqual(["t4", "t5", "t9"]);
    const aw = m("tasks_awaiting_approval");
    expect(ids(aw.refs)).toEqual(["t6", "t7"]);
    expect(ids(aw.groups.find((g) => g.key === "extension")!.refs)).toEqual(["t7"]);
    expect(ids(m("tasks_blocked").refs)).toEqual(["t11", "t7"]);
    // t4 last updated Tue 15 Dec, t7 Thu 10 Dec: more than 3 working days ago. t6 is with the verifier.
    expect(ids(m("tasks_without_updates").refs)).toEqual(["t4", "t7"]);
    expect(ids(m("tasks_rejected_reopened").refs)).toEqual(["t2", "t7"]);
  });

  it("compares flow metrics with the previous period; snapshots have none", () => {
    const done = m("tasks_completed");
    expect(done.previous!.range.key).toBe("2026-11");
    expect(ids(done.previous!.refs)).toEqual(["t10"]);
    expect(done.delta).toBe(2);
    const pending = m("tasks_pending");
    expect(pending.snapshot).toBe(true);
    expect(pending.previous).toBeNull();
    expect(pending.delta).toBeNull();
    expect(computeMetric("tasks_completed", MD, FACTS, filter(), { comparePrevious: false })!.previous).toBeNull();
  });

  it("applies company, department, location, person and priority filters", () => {
    expect(ids(m("tasks_overdue", MD, filter({ companyIds: ["coB"] })).refs)).toEqual(["t9"]);
    expect(ids(m("tasks_overdue", MD, filter({ people: ["emp-x"] })).refs)).toEqual(["t11"]);
    expect(ids(m("tasks_overdue", MD, filter({ priorities: ["CRITICAL"] })).refs)).toEqual(["t4"]);
    expect(m("tasks_overdue", MD, filter({ departmentIds: ["d-nope"] })).value).toBe(0);
    expect(m("tasks_overdue", MD, filter({ locations: ["BLR"] })).value).toBe(0);
    expect(m("tasks_overdue", MD, filter({ locations: ["HYD"] })).value).toBe(3);
  });

  it("freshness counts working days on the person's calendar (Sunday off)", () => {
    const fri = ist("2026-12-18T15:00:00");
    // Fri 15–19 (4h) + Sat (9h) + Mon (9h) + Tue 10–15 (5h) = 3 working days of 9 hours.
    expect(isFresh(fri, ist("2026-12-22T15:00:00"), HR, 3)).toBe(true);
    expect(isFresh(fri, ist("2026-12-22T15:01:00"), HR, 3)).toBe(false);
  });
});

describe("HR dashboard: checklists, CRM, end-of-day, recruitment today", () => {
  it("daily checklist completion counts on-time items over items past due", () => {
    const c = m("checklist_daily_completion");
    // On time: c1, c2. Not: c3 late, c4 missed, c5 open past 10:30. c6 is due 19:00 (not counted). c7 is weekly.
    expect([c.value, c.numerator, c.denominator]).toEqual([40, 2, 5]);
    expect(ids(c.groups.find((g) => g.key === "pending")!.refs)).toEqual(["c6"]);
    expect(ids(m("checklist_missed").refs)).toEqual(["c4", "c7"]);
    expect(ids(m("checklist_missed").groups.find((g) => g.key === "explained")!.refs)).toEqual(["c4"]);
  });

  it("CRM compliance: open tasks with the assignee and running requisitions updated within 3 working days", () => {
    const c = m("crm_compliance");
    // Fresh: t5, t9, t11 (updated today), r1 (Sat 19 Dec). Stale: t4, t7, r2 (Thu 10 Dec). r3 is on hold; t6 is submitted.
    expect(ids(c.groups.find((g) => g.key === "met")!.refs)).toEqual(["r1", "t11", "t5", "t9"]);
    expect(ids(c.groups.find((g) => g.key === "missed")!.refs)).toEqual(["r2", "t4", "t7"]);
    expect(c.value).toBe(57.1);
  });

  it("end-of-day reports on time, with missing ones as their synthetic key", () => {
    const e = m("eod_on_time");
    // 17th on time, 18th late, 19th missing; the 21st is not due until 19:00.
    expect([e.value, e.numerator, e.denominator]).toEqual([33.3, 1, 3]);
    expect(e.groups.find((g) => g.key === "missing")!.refs.map((r) => r.id)).toEqual(["emp-hr|2026-12-19"]);
  });

  it("recruitment activity today counts meaningful events only", () => {
    const r = m("recruitment_activity_today");
    expect(r.value).toBe(1);
    expect(r.groups.find((g) => g.key === "stage")!.refs).toHaveLength(1);
  });

  it("approvals overdue: past due, or nobody can decide", () => {
    const a = m("approvals_overdue");
    expect(ids(a.refs)).toEqual(["t6-verify", "x7"]);
    expect(ids(a.groups.find((g) => g.key === "nobody")!.refs)).toEqual(["t6-verify"]);
  });
});

// ------------------------------------------------------------
// 10.2 recruitment metrics
// ------------------------------------------------------------

describe("recruitment dashboard", () => {
  it("open, overdue and days open", () => {
    expect(ids(m("rec_open_positions").refs)).toEqual(["r1", "r2", "r3"]);
    const od = m("rec_overdue_positions");
    expect(ids(od.refs)).toEqual(["r1"]);
    expect(ids(od.groups.find((g) => g.key === "offer_due")!.refs)).toEqual(["r1"]);
    const days = m("rec_days_open");
    // r1: 20.2 days, r2: 10.2 days, r3: 50.2 days.
    expect(days.samples.map((s) => s.value).sort((a, b) => a - b)).toEqual([10.2, 20.2, 50.2]);
    expect(days.value).toBe(26.9);
  });

  it("the funnel counts each application once per stage", () => {
    expect(ids(m("rec_candidates_sourced").refs)).toEqual(["c1", "c2"]);
    expect(ids(m("rec_shortlisted").refs)).toEqual(["a1"]);
    expect(ids(m("rec_interviews_scheduled").refs)).toEqual(["i1", "i2"]);
    expect(m("rec_interviews_conducted").value).toBe(2);
    expect(ids(m("rec_no_shows").refs)).toEqual(["a2"]);
    expect(ids(m("rec_offers_released").refs)).toEqual(["a1"]);
    expect(ids(m("rec_offers_accepted").refs)).toEqual(["a1"]);
    expect(ids(m("rec_joined").refs)).toEqual(["a1", "a4"]);
    expect(ids(m("rec_failed_to_join").refs)).toEqual(["a5"]);
    expect(m("rec_candidates_sourced").previous!.value).toBe(1);
  });

  it("time to hire averages days from the requisition clock; joiners with no requisition are listed apart", () => {
    const t = m("rec_time_to_hire");
    expect(t.samples).toEqual([{ ref: ref("RecApplication", "a1"), value: 14 }]);
    expect(t.value).toBe(14);
    expect(ids(t.groups.find((g) => g.key === "no_requisition")!.refs)).toEqual(["a4"]);
  });

  it("cost per hire = costs in the period ÷ joiners", () => {
    const c = m("rec_cost_per_hire");
    expect([c.value, c.numerator, c.denominator]).toEqual([21000, 42000, 2]);
    expect(c.previous!.value).toBeNull(); // Nov: 5000 spent, nobody joined
  });

  it("delay reasons and stuck stages", () => {
    const d = m("rec_delay_reasons");
    expect(ids(d.refs)).toEqual(["f1", "f2"]);
    expect(ids(d.groups.find((g) => g.key === "unexplained")!.refs)).toEqual(["f2"]);
    const s = m("rec_stuck");
    // a6 in HR screening 20 days; a10 at offer released exactly 7 days (counts); a7 three days; a8 exited; a9 joined.
    expect(ids(s.refs)).toEqual(["a10", "a6"]);
    expect(s.groups.map((g) => g.key)).toEqual(["hr_screening", "offer_released"]);
    expect(isPreJoin("JOINING_CONFIRMED")).toBe(true);
    expect(isPreJoin("JOINED")).toBe(false);
    expect(isPreJoin("WITHDRAWN")).toBe(false);
  });

  it("performance by source reconciles with the funnel totals", () => {
    const rows = recruitmentBySource(MD, FACTS, filter());
    expect(rows.map((r) => r.source)).toEqual(["Job board", "LinkedIn", "Referral"]);
    const sum = (k: "sourced" | "joined" | "shortlisted") => rows.reduce((n, r) => n + r[k].length, 0);
    expect(sum("sourced")).toBe(m("rec_candidates_sourced").value);
    expect(sum("joined")).toBe(m("rec_joined").value);
    expect(sum("shortlisted")).toBe(m("rec_shortlisted").value);
    expect(rows.find((r) => r.source === "LinkedIn")!.conversion).toBe(100);
  });

  it("open position rows: overdue first, then the nearest unmet deadline", () => {
    const rows = openPositionRows(MD, FACTS, filter());
    // r3 (on hold) still has its unmet offer deadline of 26 Nov, before r2's 24 Dec.
    expect(rows.map((r) => r.ref.id)).toEqual(["r1", "r3", "r2"]);
    expect(rows[0].overdue).toEqual(["OFFER_DUE"]);
    expect(rows[0].nextDeadline!.kind).toBe("OFFER_DUE");
    expect(recruitmentDashboard(MD, FACTS, filter()).headline.map((x) => x.key)).toEqual(["rec_open_positions", "rec_overdue_positions", "rec_offers_accepted", "rec_joined", "rec_time_to_hire"]);
  });
});

describe("people and exception metrics (reports)", () => {
  it("headcount, joiners, exits and exit interviews", () => {
    expect(ids(m("people_headcount_start").refs)).toEqual(["p1", "p2", "p4", "p5", "p6"]);
    expect(ids(m("people_headcount_end").refs)).toEqual(["p1", "p2", "p3"]);
    expect(ids(m("people_joiners").refs)).toEqual(["p3"]);
    const ex = m("people_exits");
    expect(ids(ex.refs)).toEqual(["p4", "p5", "p6"]);
    // p5 has no exit type: counted as a resignation until HR records it (D92).
    expect(ids(ex.groups.find((g) => g.key === "voluntary")!.refs)).toEqual(["p4", "p5"]);
    const ei = m("people_exit_interviews");
    expect([ei.value, ei.numerator, ei.denominator]).toEqual([50, 1, 2]);
  });

  it("repeated extensions, repeated reopens and flags", () => {
    expect(ids(m("tasks_repeatedly_extended").refs)).toEqual(["t7"]);
    expect(ids(m("tasks_reopened_repeatedly").refs)).toEqual(["t7"]);
    expect(ids(m("integrity_flags_raised").refs)).toEqual(["g1", "g2"]);
    // The person concerned sees only flags about them (D101).
    expect(ids(m("integrity_flags_raised", HR_HEAD).refs)).toEqual(["g1"]);
    expect(computeMetric("integrity_flags_raised", RECRUITER, FACTS, filter())!.value).toBe(0);
  });
});

// ------------------------------------------------------------
// AC 17: every metric traces to its records
// ------------------------------------------------------------

describe("AC 17: every dashboard metric traces to its source records", () => {
  const viewers = { MD, MGMT_A, HR_HEAD, HR_EXEC, RECRUITER, AUDITOR, DEPT_HEAD, EMPLOYEE, MANAGER };
  for (const [name, v] of Object.entries(viewers)) {
    it(`for ${name}`, () => {
      for (const key of METRIC_KEYS) {
        const mv = computeMetric(key, v, FACTS, filter());
        if (!mv) continue;
        expect(traceErrors(mv), key).toEqual([]);
        if (mv.previous && mv.trace.kind === "COUNT") expect(mv.previous.value, `${key} previous`).toBe(mv.previous.refs.length);
        if (mv.snapshot) expect(mv.previous, key).toBeNull();
      }
    });
  }

  it("with no data every metric is zero or empty and still traces", () => {
    for (const key of METRIC_KEYS) {
      const mv = computeMetric(key, MD, {}, filter())!;
      expect(mv.refs, key).toEqual([]);
      expect(mv.value === 0 || mv.value === null, key).toBe(true);
      expect(traceErrors(mv), key).toEqual([]);
    }
  });

  it("traceErrors catches a number that does not match its records", () => {
    const c = m("tasks_overdue");
    expect(traceErrors({ ...c, value: 4 })).toEqual(["tasks_overdue: shows 4 but lists 3 records"]);
    const p = m("tasks_on_time_rate");
    expect(traceErrors({ ...p, value: 70 }).length).toBe(1);
    expect(traceErrors({ ...p, numerator: 3 }).length).toBe(1);
    const a = m("rec_days_open");
    expect(traceErrors({ ...a, value: 30 }).length).toBe(1);
    expect(traceErrors({ ...a, samples: a.samples.slice(1) }).length).toBeGreaterThan(0);
    const k = m("rec_cost_per_hire");
    expect(traceErrors({ ...k, value: 1 }).length).toBe(1);
    expect(traceErrors({ ...c, refs: [...c.refs, c.refs[0]] })).toContain("tasks_overdue: duplicate records in the list");
    expect(traceErrors({ ...c, groups: [{ key: "x", label: "x", refs: [ref("HrTask", "zzz")] }] }).length).toBe(1);
  });

  it("every registry entry is described and readable", () => {
    expect(new Set(METRIC_KEYS).size).toBe(METRIC_KEYS.length);
    for (const s of METRICS) {
      expect(s.definition.length, s.key).toBeGreaterThan(20);
      expect(s.sources.length, s.key).toBeGreaterThan(0);
      expect(s.audience.roles.length, s.key).toBeGreaterThan(0);
    }
  });
});

// ------------------------------------------------------------
// Access (spec 2.1)
// ------------------------------------------------------------

describe("who sees what", () => {
  it("an employee sees only their own records; their manager sees them too", () => {
    expect(ids(m("tasks_pending", EMPLOYEE).refs)).toEqual(["t11"]);
    expect(ids(m("tasks_pending", MANAGER).refs)).toEqual(["t11"]);
    expect(m("tasks_pending", viewer({ userId: "u-z", employeeId: "emp-z" })).value).toBe(0);
  });

  it("a company-scoped grant sees only its company", () => {
    expect(ids(m("tasks_overdue", MGMT_A).refs)).toEqual(["t11", "t4"]);
    expect(m("tasks_overdue", MGMT_A, filter({ companyIds: ["coB"] })).value).toBe(0);
  });

  it("cost per hire is shown only to management, the HR head and auditors", () => {
    expect(computeMetric("rec_cost_per_hire", HR_EXEC, FACTS, filter())).toBeNull();
    expect(computeMetric("rec_cost_per_hire", RECRUITER, FACTS, filter())).toBeNull();
    expect(computeMetric("rec_cost_per_hire", HR_HEAD, FACTS, filter())!.value).toBe(21000);
    expect(computeMetric("rec_cost_per_hire", AUDITOR, FACTS, filter())!.value).toBe(21000);
  });

  it("a department head sees their department's hiring counts but cannot open candidate records", () => {
    expect(ids(m("rec_open_positions", DEPT_HEAD).refs)).toEqual(["r1", "r2"]); // r3 is in Operations
    expect(m("rec_open_positions", DEPT_HEAD).drillable).toBe(true);
    const joined = m("rec_joined", DEPT_HEAD);
    expect(joined.value).toBe(2);
    expect(joined.drillable).toBe(false);
    expect(drillRecords(joined, {})).toBeNull();
    expect(m("rec_joined", RECRUITER).drillable).toBe(true);
  });

  it("people figures: HR management and department heads (their department only)", () => {
    expect(computeMetric("people_exits", HR_EXEC, FACTS, filter())).toBeNull();
    expect(ids(m("people_exits", DEPT_HEAD).refs)).toEqual(["p4", "p5"]);
  });
});

// ------------------------------------------------------------
// Drill-down (10.5)
// ------------------------------------------------------------

describe("drill-down links", () => {
  it("round-trips the filters and opens exactly the counted records", () => {
    const f = filter({ companyIds: ["coA"], priorities: ["CRITICAL", "HIGH"], people: ["emp-hr"], locations: ["HYD"] });
    const href = drillHref({ metric: "tasks_overdue", filter: f });
    expect(href.startsWith("/hr-ops/metrics?")).toBe(true);
    expect(href).not.toMatch(/HR Head|Employee/);
    const q = parseDrillQuery(href);
    expect(q.metric).toBe("tasks_overdue");
    expect(q.filter.range).toEqual(f.range);
    expect(q.filter.priorities).toEqual(["CRITICAL", "HIGH"]);
    const again = computeMetric(q.metric, MD, FACTS, { ...q.filter, asOf: NOW })!;
    expect(drillRecords(again, q)).toEqual(m("tasks_overdue", MD, f).refs);
  });

  it("opens one group or the previous period's list", () => {
    const done = m("tasks_on_time_rate");
    expect(ids(drillRecords(done, { group: "missed" })!)).toEqual(["t2"]);
    expect(drillRecords(done, { group: "nope" })).toEqual([]);
    expect(ids(drillRecords(m("tasks_completed"), { previous: true })!)).toEqual(["t10"]);
    const q = parseDrillQuery(drillHref({ metric: "tasks_completed", previous: true, group: "x", filter: filter() }));
    expect(q.previous).toBe(true);
    expect(q.group).toBe("x");
  });

  it("refuses unknown metrics and drops odd values", () => {
    expect(() => parseDrillQuery("metric=nope&range=MONTH:2026-12")).toThrow();
    expect(() => parseDrillQuery("metric=tasks_overdue&range=MONTH:2026-13")).toThrow();
    const q = parseDrillQuery("metric=tasks_overdue&range=MONTH:2026-12&company=coA&company=%3Cscript%3E&priority=URGENT");
    expect(q.filter.companyIds).toEqual(["coA"]);
    expect(q.filter.priorities).toBeUndefined();
  });
});

// ------------------------------------------------------------
// 10.3 Management Attention Required
// ------------------------------------------------------------

const indicator = (key: IndicatorResult["key"], value: number, needsAttention: boolean): IndicatorResult => ({
  key,
  label: key === "on_time_tasks" ? "On-time task completion" : key,
  unit: "PCT",
  value,
  numerator: 1,
  denominator: 2,
  points: 0,
  needsAttention,
  groups: [{ key: "missed", label: "Late", refs: [ref("HrTask", `ind-${key}`)] }],
  excluded: [],
  formula: `1 of 2 = ${value}%`,
});

function hire(id: string, day90: string, overall: "MEETS" | "BELOW", p: Partial<HireOutcome> = {}): HireOutcome {
  const d90 = ist(`${day90}T12:00:00`);
  const joinedAt = new Date(d90.getTime() - 90 * 86_400_000);
  return { employee: ref("Employee", id), companyId: "coA", recruiterUserId: "u-rc", departmentId: "d-sales", source: "LinkedIn", role: "Steward", joinedAt, exitAt: null, voluntaryExit: null, review90: { ref: ref("HrHireReview", `rv-${id}`), overall, submittedAt: d90 }, probation: null, feedback: [], ...p };
}

describe("Management Attention Required", () => {
  const panel = (facts: DashboardFacts, v: Viewer = MD, asOf = NOW) => attentionPanel(v, facts, asOf);

  it("says so when nothing needs attention", () => {
    const p = panel({});
    expect(p.allowed).toBe(true);
    expect(p.items).toEqual([]);
    expect(p.message).toBe("Nothing needs management attention right now.");
  });

  it("is for management; auditors read it without actions; others cannot open it", () => {
    expect(panel({}, HR_HEAD).allowed).toBe(false);
    expect(panel({}, EMPLOYEE).allowed).toBe(false);
    const a = panel({ tasks: [task("crit", { priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00") })] }, AUDITOR);
    expect(a.readOnly).toBe(true);
    expect(a.items[0].actions).toEqual(["OPEN"]);
    expect(panel({ tasks: [task("crit", { priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00") })] }).items[0].actions).toContain("REASSIGN");
  });

  it("critical overdue: Critical priority at once; any priority at the CEO step (3 working days), edge exact", () => {
    const med = task("m1", { currentDueAt: ist("2026-12-17T19:00:00") }); // Thu 19:00; Fri, Sat, Mon are 3 working days
    expect(panel({ tasks: [med] }, MD, ist("2026-12-21T18:59:00")).items).toEqual([]);
    const at = panel({ tasks: [med] }, MD, ist("2026-12-21T19:00:00")).items;
    expect(at.map((i) => [i.kind, i.impact])).toEqual([["CRITICAL_OVERDUE", "MEDIUM"]]);
    const crit = panel({ tasks: [task("c", { priority: "CRITICAL", currentDueAt: ist("2026-12-21T14:00:00") })] }).items[0];
    expect([crit.kind, crit.impact, crit.ageLabel]).toEqual(["CRITICAL_OVERDUE", "HIGH", "1 h"]);
    expect(crit.recommendation).toMatch(/delay explanation/);
    expect(panel({ tasks: [task("s", { status: "SUBMITTED", priority: "CRITICAL", currentDueAt: ist("2026-12-01T19:00:00") })] }).items).toEqual([]);
  });

  it("recommendation follows the task's state, and a pending extension offers Approve", () => {
    const help = panel({ tasks: [task("h", { priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00"), managementHelpRequested: true })] }).items[0];
    expect(help.recommendation).toMatch(/management help/);
    const ext = panel({ tasks: [task("e", { priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00"), pendingExtension: true })] }).items[0];
    expect(ext.actions[0]).toBe("APPROVE");
    const expl = { text: "Waiting for the bank", at: ist("2026-12-19T11:00:00"), ref: ref("HrDelayExplanation", "d1") };
    const withExpl = panel({ tasks: [task("w", { priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00"), latestExplanation: expl })] }).items[0];
    expect(withExpl.latestExplanation).toEqual(expl);
    expect(withExpl.refs.map((r) => r.id)).toEqual(["w", "d1"]);
  });

  it("high priority without updates: edge at one working day (9 working hours)", () => {
    const t = task("hp", { priority: "HIGH", lastUpdateAt: ist("2026-12-19T15:00:00") }); // Sat 15:00; Sunday off
    expect(panel({ tasks: [t] }, MD, ist("2026-12-21T15:00:00")).items).toEqual([]);
    expect(panel({ tasks: [t] }, MD, ist("2026-12-21T15:01:00")).items.map((i) => [i.kind, i.impact])).toEqual([["HIGH_PRIORITY_NO_UPDATE", "MEDIUM"]]);
    expect(panel({ tasks: [task("lp", { priority: "LOW", lastUpdateAt: ist("2026-12-01T10:00:00") })] }).items).toEqual([]);
  });

  it("one item per record: a critical overdue task extended twice names the second rule", () => {
    const t = task("both", { priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00"), approvedExtensions: 2, lastUpdateAt: ist("2026-12-01T10:00:00") });
    const items = panel({ tasks: [t] }).items;
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("CRITICAL_OVERDUE");
    expect(items[0].alsoMatches).toEqual(["HIGH_PRIORITY_NO_UPDATE", "REPEATEDLY_POSTPONED"]);
  });

  it("repeatedly postponed: from the set number of extensions", () => {
    expect(panel({ tasks: [task("one", { approvedExtensions: 1 })] }).items).toEqual([]);
    const it2 = panel({ tasks: [task("two", { approvedExtensions: 2 })] }).items[0];
    expect([it2.kind, it2.impact]).toEqual(["REPEATEDLY_POSTPONED", "MEDIUM"]);
    expect(panel({ tasks: [task("done", { approvedExtensions: 3, status: "COMPLETED" })] }).items).toEqual([]);
  });

  it("recruitment past deadline: impact by band and by the joining deadline", () => {
    const items = panel({ requisitions: REQS }).items;
    expect(items.map((i) => [i.refs[0].id, i.kind, i.impact])).toEqual([["r1", "RECRUITMENT_PAST_DEADLINE", "MEDIUM"]]);
    expect(items[0].latestExplanation).toBeNull();
    const launch = req("L", { band: "LAUNCH", shortlistDueAt: null, joinDueAt: ist("2026-12-20T23:59:00"), offerDueAt: ist("2026-12-18T23:59:00"), offersAcceptedAt: ist("2026-12-18T10:00:00"), latestDelayReason: { text: "Venue signing moved", at: ist("2026-12-21T10:00:00"), ref: ref("RecDelayFlag", "fl") } });
    const l = panel({ requisitions: [launch] }).items[0];
    expect([l.impact, l.title]).toEqual(["HIGH", "Position L: joined deadline passed"]);
    expect(l.recommendation).toMatch(/recovery plan/);
  });

  it("missing end-of-day reports: grouped per person, within the look-back, Medium from 3 days", () => {
    const list = [eod("2026-12-12", null), eod("2026-12-15", null), eod("2026-12-16", null), eod("2026-12-17", null), eod("2026-12-21", null), eod("2026-12-18", "2026-12-18T18:00:00"), eod("2026-12-18", null, "emp-hx")];
    const items = panel({ eod: list }).items;
    const hr = items.find((i) => i.responsible.employeeId === "emp-hr")!;
    // The 12th is older than 7 days; the 21st is not due until 19:00.
    expect(hr.refs.map((r) => r.id)).toEqual(["emp-hr|2026-12-15", "emp-hr|2026-12-16", "emp-hr|2026-12-17"]);
    expect(hr.impact).toBe("MEDIUM");
    expect(items.find((i) => i.responsible.employeeId === "emp-hx")!.impact).toBe("LOW");
  });

  it("incomplete checklists: grouped per person; a scorecard item makes it Medium", () => {
    const items = panel({ checklist: CHECKLIST }).items;
    expect(items).toHaveLength(1);
    // c7 (12 Dec) is older than the 7-day look-back; c6 is not due yet.
    expect(ids(items[0].refs)).toEqual(["c4", "c5"]);
    expect(items[0].impact).toBe("LOW");
    expect(items[0].latestExplanation!.text).toBe("Interviews ran over");
    const withScorecard = panel({ checklist: CHECKLIST.map((c) => (c.ref.id === "c5" ? { ...c, scorecardItem: true } : c)) }).items[0];
    expect(withScorecard.impact).toBe("MEDIUM");
  });

  it("pending approvals: overdue Medium; nobody to decide or hiring held up High; not yet due nothing", () => {
    const items = panel({ approvals: APPROVALS }).items;
    expect(items.map((i) => [i.refs[0].id, i.impact])).toEqual([
      ["t6-verify", "HIGH"],
      ["x7", "MEDIUM"],
    ]);
    expect(items[0].recommendation).toMatch(/Grant the Verifier/);
    expect(items[0].responsible.label).toBe("No approver assigned");
    const offer = panel({ approvals: [{ ...APPROVALS[2], dueAt: ist("2026-12-21T14:00:00") }] }).items[0];
    expect(offer.impact).toBe("HIGH");
  });

  it("pending approvals (D189): a verification management checks for want of a Verifier says so; not yet due, nothing", () => {
    const fallback: ApprovalFact = { ...APPROVALS[1], approverUserIds: ["u-md"], approverLabel: "Management (no Verifier named)", verifierFallback: true };
    expect(panel({ approvals: [fallback] }).items).toEqual([]);
    const late = panel({ approvals: [{ ...fallback, dueAt: ist("2026-12-21T14:00:00") }] }).items[0];
    expect(late.impact).toBe("MEDIUM");
    expect(late.recommendation).toMatch(/No Verifier named; management is checking these/);
    expect(late.recommendation).toMatch(/grant the Verifier role/);
    expect(late.responsible.label).toBe("Management (no Verifier named)");
  });

  it("grievances: no detail, never to the person it is about, POSH only for the committee", () => {
    const g = (id: string, p: Partial<GrievanceFact> = {}): GrievanceFact => ({ ref: ref("HrGrievance", id), companyId: "coA", code: `GRV-${id}`, type: "GENERAL", restricted: false, aboutEmployeeId: null, handlerUserId: "u-hr", handlerLabel: "HR Head", raisedAt: ist("2026-12-01T10:00:00"), dueAt: ist("2026-12-10T19:00:00"), closedAt: null, ...p });
    const list = [g("1"), g("2", { aboutEmployeeId: "emp-md" }), g("3", { type: "POSH", restricted: true }), g("4", { closedAt: ist("2026-12-11T10:00:00") }), g("5", { dueAt: ist("2026-12-30T19:00:00") })];
    const md = panel({ grievances: list }).items;
    expect(md.map((i) => i.refs[0].id)).toEqual(["1"]);
    expect(md[0].title).toBe("Grievance GRV-1 past its limit");
    expect(md[0].impact).toBe("HIGH");
    const posh = panel({ grievances: list }, POSH).items.map((i) => i.title).sort();
    expect(posh).toEqual(["Grievance GRV-1 past its limit", "Grievance GRV-2 past its limit", "Restricted complaint GRV-3 past its limit"]);
    expect(panel({ grievances: list }, AUDITOR).items).toEqual([]);
  });

  it("declining recruitment quality: needs the minimum sample on both sides", () => {
    // Current window Oct–Dec: 2 of 5 meet (40%). Before, Jul–Sep: 4 of 5 (80%).
    const cur = ["2026-10-05", "2026-10-20", "2026-11-05", "2026-11-25", "2026-12-10"].map((d, i) => hire(`n${i}`, d, i < 2 ? "MEETS" : "BELOW"));
    const prev = ["2026-07-05", "2026-07-20", "2026-08-05", "2026-08-25", "2026-09-10"].map((d, i) => hire(`o${i}`, d, i < 4 ? "MEETS" : "BELOW"));
    const it1 = panel({ hires: [...cur, ...prev] }).items[0];
    expect(it1.kind).toBe("DECLINING_RECRUITMENT_QUALITY");
    expect(it1.title).toBe("Hires meeting expectations at day 90: 40% (was 80%)");
    expect(it1.refs).toHaveLength(10);
    expect(panel({ hires: [...cur.slice(1), ...prev] }).items).toEqual([]);
    const sixty = prev.map((h, i) => hire(`s${i}`, h.review90!.submittedAt!.toISOString().slice(0, 10), i < 3 ? "MEETS" : "BELOW"));
    expect(panel({ hires: [...cur, ...sixty] }).items[0].title).toBe("Hires meeting expectations at day 90: 40% (was 60%)");
    const flat = prev.map((h, i) => hire(`f${i}`, h.review90!.submittedAt!.toISOString().slice(0, 10), i < 2 ? "MEETS" : "BELOW"));
    expect(panel({ hires: [...cur, ...flat] }).items).toEqual([]); // 40 vs 40
  });

  it("attendance and documents are grouped per company", () => {
    const att = (id: string, raised: string) => ({ ref: ref("Regularization", id), companyId: "coA", employeeId: "emp-1", raisedAt: ist(raised), resolvedAt: null });
    const a = panel({ attendanceIssues: [att("a1", "2026-12-19T10:00:00"), att("a2", "2026-12-20T10:00:00"), att("a3", "2026-12-20T16:00:00")] }).items;
    expect(a.map((i) => [i.kind, i.impact, i.refs.length])).toEqual([["ATTENDANCE_DISCREPANCIES", "LOW", 2]]);
    const j = panel({ joinerFiles: [{ ref: ref("Employee", "j1"), companyId: "coA", employeeId: "j1", dueAt: ist("2026-12-15T23:59:00"), completeAt: null, missingDocs: 2 }, { ref: ref("Employee", "j2"), companyId: "coA", employeeId: "j2", dueAt: ist("2026-12-25T23:59:00"), completeAt: null, missingDocs: 1 }] }).items;
    expect(j.map((i) => [i.kind, i.refs.map((r) => r.id)])).toEqual([["MISSING_DOCUMENTS", ["j1"]]]);
  });

  it("potential conflicts: never shown to the matched person; High if they acted", () => {
    const c = (id: string, matched: string, acted: boolean): ConflictFact => ({ ref: ref("RecConflict", id), companyId: "coA", candidate: ref("RecCandidate", `cand-${id}`), matchedUserId: matched, raisedAt: ist("2026-12-20T10:00:00"), acted });
    const items = panel({ conflicts: [c("k1", "u-hr", true), c("k2", "u-md", false)] }).items;
    expect(items.map((i) => [i.refs[0].id, i.impact])).toEqual([["k1", "HIGH"]]);
    expect(panel({ conflicts: [c("k2", "u-md", false)] }, MGMT_A).items.map((i) => i.impact)).toEqual(["MEDIUM"]);
  });

  it("performance deterioration: score drop, band drop, Unacceptable, indicators; never the viewer's own", () => {
    const snap = (id: string, period: string, score: number, rating: "MEETS" | "BELOW" | "UNACCEPTABLE" | "EXCEEDS") => ({ ref: ref("HrScorecardSnapshot", id), periodKey: period, score, rating, shadowRating: null, shadow: false, status: "SCORED" as const });
    const sf = (p: Partial<ScoreFact>): ScoreFact => ({ companyId: null, employeeId: "emp-hr", userId: "u-hr", label: "HR Head", current: snap("s2", "2026-11", 80, "MEETS"), previous: snap("s1", "2026-10", 88, "MEETS"), indicators: [], ...p });
    expect(panel({ scorecards: [sf({})] }).items).toEqual([]); // down 8
    const drop = panel({ scorecards: [sf({ current: snap("s2", "2026-11", 77, "MEETS") })] }).items[0];
    expect([drop.title, drop.impact]).toEqual(["Scorecard down 11 points (Nov 2026)", "MEDIUM"]);
    const band = panel({ scorecards: [sf({ current: snap("s2", "2026-11", 74, "BELOW"), previous: snap("s1", "2026-10", 76, "MEETS") })] }).items[0];
    expect(band.title).toBe("Scorecard down 2 points (Nov 2026)"); // under 10 points, but the band fell
    const bad = panel({ scorecards: [sf({ current: snap("s2", "2026-11", 50, "UNACCEPTABLE"), previous: null })] }).items;
    expect(bad).toEqual([]); // no previous month to compare with, and nothing else
    const unacc = panel({ scorecards: [sf({ current: snap("s2", "2026-11", 50, "UNACCEPTABLE"), previous: snap("s1", "2026-10", 65, "BELOW") })] }).items[0];
    expect(unacc.impact).toBe("HIGH");
    expect(unacc.recommendation).toMatch(/never trigger action/);
    const ind = panel({ scorecards: [sf({ indicators: [indicator("on_time_tasks", 60, true), indicator("eod", 95, false)] })] }).items;
    expect(ind.map((i) => i.title)).toEqual(["On-time task completion: 60%"]);
    expect(panel({ scorecards: [sf({ userId: "u-md", current: snap("s2", "2026-11", 50, "UNACCEPTABLE"), previous: snap("s1", "2026-10", 80, "MEETS") })] }).items).toEqual([]);
  });

  it("ranks by impact then age, scopes by company, shows the rule, and words items neutrally", () => {
    const facts: DashboardFacts = { ...FACTS, tasks: [...TASKS, task("old", { approvedExtensions: 2, assignedAt: ist("2026-10-01T10:00:00") }), task("b-crit", { companyId: "coB", employeeId: "emp-y", priority: "CRITICAL", currentDueAt: ist("2026-12-19T12:00:00") })] };
    const p = panel(facts);
    const w = { HIGH: 3, MEDIUM: 2, LOW: 1 };
    for (let i = 1; i < p.items.length; i++) {
      const [a, b] = [p.items[i - 1], p.items[i]];
      expect(w[a.impact] > w[b.impact] || (w[a.impact] === w[b.impact] && a.ageMinutes >= b.ageMinutes)).toBe(true);
    }
    expect(p.counts.HIGH + p.counts.MEDIUM + p.counts.LOW).toBe(p.items.length);
    for (const i of p.items) {
      expect(i.rule).toBe(ATTENTION_RULES[i.kind].rule);
      expect(i.refs.length).toBeGreaterThan(0);
      expect(isNeutral(i.title), i.title).toBe(true);
      expect(isNeutral(i.recommendation), i.recommendation).toBe(true);
    }
    expect(p.items.some((i) => i.companyId === "coB")).toBe(true);
    expect(panel(facts, MGMT_A).items.some((i) => i.companyId === "coB")).toBe(false);
    expect(attentionPanel(MD, facts, NOW, { filter: { companyIds: ["coB"] } }).items.every((i) => i.companyId === "coB" || i.companyId === null)).toBe(true);
  });

  it("validates its settings", () => {
    expect(checkAttentionSettings(ATTENTION_DEFAULTS)).toBeNull();
    expect(checkAttentionSettings({ ...ATTENTION_DEFAULTS, criticalOverdueWorkingDays: 0 })).toMatch(/Critical/);
    expect(checkAttentionSettings({ ...ATTENTION_DEFAULTS, qualityDropPp: 0 })).toMatch(/Quality/);
    expect(() => attentionPanel(MD, {}, NOW, { settings: { ...ATTENTION_DEFAULTS, lookbackDays: 99 } })).toThrow();
    expect(checkDashboardSettings(DASHBOARD_DEFAULTS)).toBeNull();
    expect(checkDashboardSettings({ ...DASHBOARD_DEFAULTS, freshWorkingDays: 0 })).toMatch(/Up to date/);
    expect(ageLabel(59)).toBe("59 min");
    expect(ageLabel(60 * 26)).toBe("1 d 2 h");
    expect(ageLabel(60 * 48)).toBe("2 d");
  });
});

// ------------------------------------------------------------
// Composition and the individual view
// ------------------------------------------------------------

describe("HR dashboard composition", () => {
  const scoreFact: ScoreFact = { companyId: null, employeeId: "emp-hr", userId: "u-hr", label: "HR Head", current: { ref: ref("HrScorecardSnapshot", "s1"), periodKey: "2026-11", score: 82, rating: "MEETS", shadowRating: null, shadow: false, status: "SCORED" }, previous: null, indicators: [] };

  it("headline first, attention next, scorecards for those allowed", () => {
    const d = hrDashboard(MD, { ...FACTS, scorecards: [scoreFact] }, filter());
    expect(d.headline.map((x) => x.key)).toEqual(HR_HEADLINE);
    expect(d.detail.some((x) => HR_HEADLINE.includes(x.key))).toBe(false);
    expect(d.attentionFirst.length).toBeLessThanOrEqual(3);
    expect(d.attentionFirst.length).toBeGreaterThan(0);
    expect(d.performance.map((p) => p.current?.score)).toEqual([82]);
  });

  it("the HR head sees their own scorecard but no attention panel", () => {
    const d = hrDashboard(HR_HEAD, { ...FACTS, scorecards: [scoreFact] }, filter());
    expect(d.attentionFirst).toEqual([]);
    expect(d.attentionMessage).toBeNull();
    expect(d.performance).toHaveLength(1);
    expect(hrDashboard(HR_EXEC, { ...FACTS, scorecards: [scoreFact] }, filter()).performance).toEqual([]);
  });

  it("dashboard metric lists hold only metrics of that dashboard", () => {
    const keys = computeDashboardMetrics("RECRUITMENT", MD, FACTS, filter()).map((x) => x.key);
    expect(keys.every((k) => k.startsWith("rec_"))).toBe(true);
    expect(computeDashboardMetrics("RECRUITMENT", HR_EXEC, FACTS, filter()).some((x) => x.key === "rec_cost_per_hire")).toBe(false);
  });
});

describe("individual view (10.4)", () => {
  const subjectX = { employeeId: "emp-x", userId: "u-x", companyId: "coA", label: "Employee X" };
  const facts: DashboardFacts = {
    ...FACTS,
    checklist: [...CHECKLIST, check("cx", { employeeId: "emp-x", periodKey: "2026-12-21", dueAt: ist("2026-12-21T19:00:00"), periodEndsAt: ist("2026-12-22T00:00:00"), status: "OPEN" })],
    people: [person("emp-x", { label: "Employee X" })],
    scorecards: [{ companyId: "coA", employeeId: "emp-x", userId: "u-x", label: "Employee X", current: null, previous: null, indicators: [] }],
  };

  it("the person sees their own tasks, checklist and scorecard", () => {
    const v = individualView(EMPLOYEE, subjectX, facts, filter());
    expect(v.allowed).toBe(true);
    expect(v.self).toBe(true);
    expect(v.openTasks.map((t) => [t.ref.id, t.overdue])).toEqual([["t11", true]]);
    expect(v.checklistToday.map((c) => c.ref.id)).toEqual(["cx"]);
    expect(v.scorecard?.employeeId).toBe("emp-x");
    expect(v.metrics.find((x) => x.key === "tasks_overdue")!.value).toBe(1);
    expect(v.team).toEqual([]);
  });

  it("a stranger cannot open it; the manager can, and sees their team on their own view", () => {
    expect(individualView(viewer({ userId: "u-z", employeeId: "emp-z" }), subjectX, facts, filter()).allowed).toBe(false);
    expect(individualView(MANAGER, subjectX, facts, filter()).allowed).toBe(true);
    const own = individualView(MANAGER, { employeeId: "emp-mgr", userId: "u-mgr", companyId: "coA" }, facts, filter());
    expect(own.team.map((t) => [t.employeeId, t.label, t.overdue.length])).toEqual([["emp-x", "Employee X", 1]]);
  });

  it("HR reads the view but not another person's scorecard", () => {
    const v = individualView(HR_HEAD, subjectX, facts, filter());
    expect(v.allowed).toBe(true);
    expect(v.scorecard).toBeNull();
    expect(individualView(MD, subjectX, facts, filter()).scorecard?.employeeId).toBe("emp-x");
  });
});

describe("display words (release 2): tone and one-line meaning", () => {
  it("every metric says what a high number means, and has a one-sentence meaning with no spec codes", () => {
    for (const m of METRICS) {
      expect(["good-when-high", "bad-when-high", "neutral"], m.key).toContain(metricTone(m.key));
      const line = metricMeaning(m.key);
      expect(line.length, m.key).toBeGreaterThan(5);
      expect(line.endsWith("."), m.key).toBe(true);
      expect(`${m.label} ${m.definition}`, m.key).not.toMatch(/\b(spec \d|D\d{2,3}\b|KPI \d)/);
    }
  });
  it("overdue is bad when high, on-time is good when high, due today is neither", () => {
    expect(metricTone("tasks_overdue")).toBe("bad-when-high");
    expect(metricTone("tasks_on_time_rate")).toBe("good-when-high");
    expect(metricTone("tasks_due_today")).toBe("neutral");
    expect(metricTone("not_a_metric")).toBe("neutral");
    expect(metricMeaning("tasks_overdue")).toBe("Past the deadline and not done.");
  });
  it("uses the glossary words on screen", () => {
    const label = (k: string) => METRICS.find((m) => m.key === k)?.label;
    expect(label("crm_compliance")).toBe("Updates on time");
    expect(label("tasks_blocked")).toBe("Stuck: waiting on someone");
    expect(label("eod_on_time")).toBe("Daily reports on time");
  });
});

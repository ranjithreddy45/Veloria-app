import { describe, expect, it } from "vitest";
import type { Grant, HrOpsRole, Viewer } from "./access";
import { HR_DEFAULT_CALENDAR } from "./calendar";
import {
  ATTENTION_RULES,
  CONFIDENTIAL_REF_TYPES,
  applyOwnerEmployees,
  approvalPlace,
  FILTER_LOCATION_RE,
  canSeeHrDashboard,
  computeMetric,
  countsOnly,
  dayRange,
  individualView,
  isDayKey,
  monthRange,
  parseDrillQuery,
  recruitmentDashboard,
  recruitmentForViewer,
  refIdsByType,
  type DashboardFacts,
  type DashboardFilter,
  type RecEventFact,
  type RequisitionFact,
  type TaskFact,
} from "./dashboards";
import { parseFilterQuery } from "./dashboard-query";
import { GUARDS_VERSION, HR_OPS_GUARD_SQL } from "./db-guards";
import {
  COST_EARLIEST_DAY,
  REPORTS,
  REPORT_KEYS,
  canViewReport,
  checkRecipientRoles,
  isReportKey,
  lastRunAtOrBefore,
  lastScheduledRun,
  nextRuns,
  rangeForRun,
  recipientGrantMatches,
  reportAsOf,
  type ReportKey,
  type ScheduleRule,
} from "./reports";
import { classifyExit, type Ref } from "./scorecard";
import { attentionActionHref } from "./scorecard-links";

// ============================================================
// Phase 6 review fixes (DECISIONS D173–D187). Synthetic data only.
// ============================================================

const ist = (s: string) => new Date(`${s}+05:30`);
const ref = (type: string, id: string): Ref => ({ type, id, label: `${type} ${id}` });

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

const CEO = viewer({ userId: "u-ceo", grants: [["CEO", null]] });
const DEPT_HEAD = viewer({ userId: "u-dh", employeeId: "emp-dh", grants: [["DEPARTMENT_HEAD", "coA", "d-sales"]] });

// ------------------------------------------------------------
// R3: the period comes from the scheduled day, not the moved run day
// ------------------------------------------------------------
describe("R3: a run moved past a weekly off or holiday reports its own period", () => {
  const MONTHLY_28: ScheduleRule = { frequency: "MONTHLY", monthDay: 28, time: "11:00", workingDaysOnly: true };
  const WEEKLY_SAT: ScheduleRule = { frequency: "WEEKLY", weekday: 6, time: "11:00", workingDaysOnly: true };

  it("monthly on the 28th: 28 Feb 2027 is a Sunday, the run moves to 1 Mar and still reports January", () => {
    const due = lastScheduledRun(MONTHLY_28, ist("2027-03-01T12:00:00"));
    expect(due?.at).toEqual(ist("2027-03-01T11:00:00"));
    expect(due?.nominalDay).toBe("2027-02-28");
    expect(rangeForRun("monthly_hr_management", due!.at, due!.nominalDay).key).toBe("2027-01");
    // The bug: counting from the moved day reported February and January was never reported.
    expect(rangeForRun("monthly_hr_management", due!.at).key).toBe("2027-02");
    // February is then reported by the 28 March run (also a Sunday, so on 29 March): no month lost, none twice.
    const march = lastScheduledRun(MONTHLY_28, ist("2027-03-29T12:00:00"));
    expect(march?.nominalDay).toBe("2027-03-28");
    expect(rangeForRun("monthly_hr_management", march!.at, march!.nominalDay).key).toBe("2027-02");
  });

  it("weekly on Saturday with a 16 Jan 2027 holiday: the run moves to Monday 18 Jan and still reports week 1", () => {
    const cal = { ...HR_DEFAULT_CALENDAR, holidays: ["2027-01-16"] };
    const due = lastScheduledRun(WEEKLY_SAT, ist("2027-01-18T12:00:00"), cal);
    expect(due?.at).toEqual(ist("2027-01-18T11:00:00"));
    expect(due?.nominalDay).toBe("2027-01-16");
    expect(rangeForRun("weekly_recruitment", due!.at, due!.nominalDay).key).toBe("2027-W01");
    expect(rangeForRun("weekly_recruitment", due!.at).key).toBe("2027-W02"); // the bug: week 1 lost
    const next = lastScheduledRun(WEEKLY_SAT, ist("2027-01-23T12:00:00"), cal);
    expect(rangeForRun("weekly_recruitment", next!.at, next!.nominalDay).key).toBe("2027-W02");
  });

  it("the run times are unchanged (nextRuns and lastRunAtOrBefore still give the moved time)", () => {
    expect(nextRuns(MONTHLY_28, ist("2027-02-27T12:00:00"))[0]).toEqual(ist("2027-03-01T11:00:00"));
    expect(lastRunAtOrBefore(MONTHLY_28, ist("2027-03-01T12:00:00"))).toEqual(ist("2027-03-01T11:00:00"));
  });
});

// ------------------------------------------------------------
// R7: "today" figures of a past period are as of its end
// ------------------------------------------------------------
describe("R7: a late or past run is built as of the period's end", () => {
  it("reportAsOf: now for a current period, the last moment of a past one", () => {
    const now = ist("2026-12-21T00:30:00");
    const yesterday = dayRange("2026-12-20");
    expect(reportAsOf(yesterday, now)).toEqual(new Date(yesterday.to.getTime() - 1));
    expect(reportAsOf(dayRange("2026-12-21"), now)).toEqual(now);
    expect(reportAsOf(monthRange("2026-12"), now)).toEqual(now);
  });

  it("a daily run at 00:30 counts the previous day's 'due today' tasks, not the new day's", () => {
    const task = (id: string, due: Date): TaskFact => ({
      ref: ref("HrTask", id), companyId: "coA", departmentId: "d-hr", location: "HYD", employeeId: "emp-hr", label: "HR Head",
      priority: "MEDIUM", status: "IN_PROGRESS", assignedAt: ist("2026-12-01T10:00:00"), currentDueAt: due, acceptedSubmissionAt: null,
      completedAt: null, cancelledAt: null, lastUpdateAt: ist("2026-12-19T10:00:00"), reopenedAt: [], approvedExtensions: 0, pendingExtension: false,
    });
    const facts: DashboardFacts = { tasks: [task("d20", ist("2026-12-20T19:00:00")), task("d21", ist("2026-12-21T19:00:00"))] };
    const range = dayRange("2026-12-20");
    const now = ist("2026-12-21T00:30:00");
    const m = computeMetric("tasks_due_today", CEO, facts, { range, asOf: reportAsOf(range, now) });
    expect(m?.refs.map((r) => r.id)).toEqual(["d20"]);
    expect(computeMetric("tasks_due_today", CEO, facts, { range, asOf: now })?.refs.map((r) => r.id)).toEqual(["d21"]); // the bug
  });
});

// ------------------------------------------------------------
// R6: recipients of an all-company schedule
// ------------------------------------------------------------
describe("R6: who a schedule reaches", () => {
  it("an all-company schedule reaches holders in any company; a company's schedule its own and all-company holders", () => {
    expect(recipientGrantMatches(null, null)).toBe(true);
    expect(recipientGrantMatches(null, "coA")).toBe(true);
    expect(recipientGrantMatches("coA", null)).toBe(true);
    expect(recipientGrantMatches("coA", "coA")).toBe(true);
    expect(recipientGrantMatches("coA", "coB")).toBe(false);
  });
});

// ------------------------------------------------------------
// R4: an offer approval with no requisition
// ------------------------------------------------------------
describe("R4: an offer approval without a requisition takes its place from the offer's opening", () => {
  const base = {
    reqs: [{ id: "req1", legalEntityId: "coA", jobOpening: { department: "Sales" } }],
    reqsByOpening: [{ id: "req2", jobOpeningId: "op2", legalEntityId: "coB" }],
    openings: [
      { id: "op1", entityId: "VGB", department: "Sales" },
      { id: "op2", entityId: "VGB", department: "Ops" },
    ],
    offers: [
      { id: "of1", jobOpeningId: "op1" },
      { id: "of2", jobOpeningId: "op2" },
      { id: "of3", jobOpeningId: null },
    ],
    companyOfCode: (c: string) => (c === "VGB" ? "coB-from-code" : null),
    resolveDept: (t: string | null | undefined) => (t ? `d-${t.toLowerCase()}` : null),
  };
  it("by its requisition when it has one", () => {
    expect(approvalPlace({ requisitionId: "req1", offerId: null }, base)).toEqual({ companyId: "coA", departmentId: "d-sales", requisitionId: "req1" });
  });
  it("by the opening's company code and department when no requisition exists", () => {
    expect(approvalPlace({ requisitionId: null, offerId: "of1" }, base)).toEqual({ companyId: "coB-from-code", departmentId: "d-sales", requisitionId: null });
  });
  it("by the opening's requisition when there is one (as offerContext)", () => {
    expect(approvalPlace({ requisitionId: null, offerId: "of2" }, base)).toEqual({ companyId: "coB", departmentId: "d-ops", requisitionId: "req2" });
  });
  it("the requisition's own department wins over the opening's text", () => {
    const withDept = { ...base, reqs: [{ ...base.reqs[0], departmentId: "d-own" }], reqsByOpening: [{ ...base.reqsByOpening[0], departmentId: "d-own2" }] };
    expect(approvalPlace({ requisitionId: "req1", offerId: null }, withDept).departmentId).toBe("d-own");
    expect(approvalPlace({ requisitionId: null, offerId: "of2" }, withDept).departmentId).toBe("d-own2");
    // A null department column falls back to the text match.
    expect(approvalPlace({ requisitionId: "req1", offerId: null }, { ...base, reqs: [{ ...base.reqs[0], departmentId: null }] }).departmentId).toBe("d-sales");
  });
  it("nowhere when the offer has no opening", () => {
    expect(approvalPlace({ requisitionId: null, offerId: "of3" }, base)).toEqual({ companyId: null, departmentId: null, requisitionId: null });
  });
});

// ------------------------------------------------------------
// R5: one exit rule for KPI 11 and the attrition report
// ------------------------------------------------------------
describe("R5: classifyExit is the one exit rule (D92, D121)", () => {
  const j = (id: string, day: string, interview?: string) => ({ id, employeeId: "e1", createdAt: ist(`${day}T10:00:00`), exitInterview: interview ? { id: interview } : null });
  it("no recorded type counts as a resignation", () => {
    expect(classifyExit("e1", [j("j1", "2026-12-01")], [])).toEqual({ voluntary: true, unconfirmedInvoluntary: false, exitInterview: null });
  });
  it("an involuntary exit awaiting management confirmation counts as a resignation", () => {
    const x = classifyExit("e1", [j("j1", "2026-12-01")], [{ journeyId: "j1", exitType: "INVOLUNTARY", needsConfirmation: true, confirmedAt: null }]);
    expect(x.voluntary).toBe(true);
    expect(x.unconfirmedInvoluntary).toBe(true);
  });
  it("a confirmed, or management-recorded, involuntary exit counts as involuntary", () => {
    expect(classifyExit("e1", [j("j1", "2026-12-01")], [{ journeyId: "j1", exitType: "INVOLUNTARY", needsConfirmation: true, confirmedAt: ist("2026-12-02T10:00:00") }]).voluntary).toBe(false);
    expect(classifyExit("e1", [j("j1", "2026-12-01")], [{ journeyId: "j1", exitType: "INVOLUNTARY", needsConfirmation: false, confirmedAt: null }]).voluntary).toBe(false);
  });
  it("reads the latest offboarding journey, whatever order the rows come in", () => {
    const journeys = [j("old", "2025-01-01", "xi-old"), j("new", "2026-12-01", "xi-new")];
    const details = [{ journeyId: "old", exitType: "INVOLUNTARY", needsConfirmation: false, confirmedAt: null }, { journeyId: "new", exitType: "VOLUNTARY", needsConfirmation: false, confirmedAt: null }];
    const x = classifyExit("e1", journeys, details);
    expect(x.voluntary).toBe(true);
    expect(x.exitInterview).toEqual({ type: "ExitInterview", id: "xi-new" });
  });
});

// ------------------------------------------------------------
// A1: a person who owns requisitions and tasks
// ------------------------------------------------------------
describe("A1: the individual view and its drill-down count the same requisitions", () => {
  const NOW = ist("2026-12-21T15:00:00");
  const f: DashboardFilter = { range: monthRange("2026-12"), asOf: NOW };
  const req = (id: string, lastActivityAt: Date): RequisitionFact => ({
    ref: ref("RecRequisition", id), companyId: "coA", departmentId: "d-sales", userId: "u-rc", ownerLabel: "Recruiter", title: id, band: "B", status: "SOURCING", positions: 1,
    approvedAt: ist("2026-12-01T10:00:00"), clockStartAt: ist("2026-12-01T10:00:00"), shortlistDueAt: null, offerDueAt: null, joinDueAt: null,
    firstShortlistAt: null, offersAcceptedAt: null, joinedAt: null, heldAt: null, closedAt: null, lastActivityAt,
  });
  const task: TaskFact = {
    ref: ref("HrTask", "t1"), companyId: "coA", departmentId: "d-hr", location: "HYD", employeeId: "emp-rc", userId: "u-rc", label: "Recruiter",
    priority: "MEDIUM", status: "IN_PROGRESS", assignedAt: ist("2026-12-01T10:00:00"), currentDueAt: ist("2026-12-28T19:00:00"), acceptedSubmissionAt: null,
    completedAt: null, cancelledAt: null, lastUpdateAt: ist("2026-12-21T10:00:00"), reopenedAt: [], approvedExtensions: 0, pendingExtension: false,
  };
  const facts = (): DashboardFacts => ({ tasks: [task], requisitions: [req("r-fresh", ist("2026-12-21T10:00:00")), req("r-stale", ist("2026-12-01T10:00:00"))] });

  it("before: filtering by the employee id alone dropped the owner's requisitions", () => {
    const m = computeMetric("crm_compliance", CEO, facts(), { ...f, people: ["emp-rc"] });
    expect(m?.refs.map((r) => r.id).sort()).toEqual(["t1"]);
  });

  it("after: the owner's employee id is on their requisitions, so every way of asking gives the same records", () => {
    const fx = facts();
    applyOwnerEmployees([fx.requisitions!], new Map([["u-rc", "emp-rc"]]));
    expect(fx.requisitions!.every((r) => r.employeeId === "emp-rc")).toBe(true);
    const byEmp = computeMetric("crm_compliance", CEO, fx, { ...f, people: ["emp-rc"] });
    const byBoth = computeMetric("crm_compliance", CEO, fx, { ...f, people: ["emp-rc", "u-rc"] });
    expect(byEmp?.refs.map((r) => r.id).sort()).toEqual(["r-fresh", "r-stale", "t1"]);
    expect(byBoth?.refs).toEqual(byEmp?.refs);
    const view = individualView(CEO, { employeeId: "emp-rc", userId: "u-rc", companyId: "coA" }, fx, f);
    const tile = view.metrics.find((m) => m.key === "crm_compliance");
    expect(tile?.refs).toEqual(byEmp?.refs);
  });

  it("a fact that already names an employee, or whose user has none, is left alone", () => {
    const list = [{ companyId: "coA", userId: "u-1", employeeId: "emp-keep" }, { companyId: "coA", userId: "u-none" }];
    applyOwnerEmployees([list], new Map([["u-1", "emp-other"]]));
    expect(list[0].employeeId).toBe("emp-keep");
    expect(list[1]).not.toHaveProperty("employeeId");
  });
});

// ------------------------------------------------------------
// R8: one validator for the filter in the address
// ------------------------------------------------------------
describe("R8: the dashboard and the drill-down read the same filter", () => {
  const q = "metric=tasks_overdue&range=MONTH:2026-12&location=St.%20John's%2C%20HYD&location=bad%3Cx%3E&company=coA&person=emp-1&priority=HIGH&priority=NOPE";
  it("same dimensions from both parsers, locations with commas and apostrophes kept", () => {
    const drill = parseDrillQuery(q).filter;
    const dash = parseFilterQuery(new URLSearchParams(q), ist("2026-12-21T15:00:00")).dims;
    expect(drill.locations).toEqual(["St. John's, HYD"]);
    expect(dash).toEqual({ companyIds: drill.companyIds, departmentIds: drill.departmentIds, locations: drill.locations, people: drill.people, priorities: drill.priorities });
    expect(dash.priorities).toEqual(["HIGH"]);
    expect(FILTER_LOCATION_RE.test("St. John's, HYD")).toBe(true);
  });
});

// ------------------------------------------------------------
// A3: view logging grouped by record type
// ------------------------------------------------------------
describe("A3: logged views are grouped by record type", () => {
  it("each kind of record is listed under its own type, each id once", () => {
    const refs = [ref("HrGrievance", "g1"), ref("HrTask", "t1"), ref("HrScorecardSnapshot", "s1"), ref("HrGrievance", "g1"), ref("RecConflict", "c1"), { type: "Hidden", id: "r0" }];
    expect([...refIdsByType(refs)]).toEqual([["HrGrievance", ["g1"]], ["HrTask", ["t1"]], ["HrScorecardSnapshot", ["s1"]], ["RecConflict", ["c1"]]]);
    expect([...refIdsByType(refs, CONFIDENTIAL_REF_TYPES)].map(([t]) => t)).toEqual(["HrGrievance", "HrScorecardSnapshot", "RecConflict"]);
  });
});

// ------------------------------------------------------------
// A4: no button without a target
// ------------------------------------------------------------
describe("A4: attention actions open a page that holds the action", () => {
  it("no rule offers Escalate; a grievance offers no Reassign", () => {
    for (const r of Object.values(ATTENTION_RULES)) expect(r.actions as string[]).not.toContain("ESCALATE");
    expect(ATTENTION_RULES.GRIEVANCE_PAST_LIMIT.actions).toEqual(["OPEN"]);
  });
  it("a checklist verification opens the checklist page, not a read-only view", () => {
    expect(attentionActionHref("APPROVE", ref("HrChecklistInstance", "ci1"))).toBe("/hr-ops/checklists");
    expect(attentionActionHref("APPROVE", ref("RecApproval", "a1"))).toBe("/hr-ops/recruitment/approvals");
    expect(attentionActionHref("APPROVE", ref("RecConflict", "c1"))).toBe("/hr-ops/recruitment/approvals");
    expect(attentionActionHref("APPROVE", ref("HrExitDetail", "x1"))).toBe("/hr-ops/records");
  });
  it("comment and reassign only for a task; nothing for a record without the action", () => {
    expect(attentionActionHref("REASSIGN", ref("HrTask", "t1"))).toBe("/hr-ops/tasks/t1");
    expect(attentionActionHref("REASSIGN", ref("HrGrievance", "g1"))).toBeNull();
    expect(attentionActionHref("COMMENT", ref("RecRequisition", "r1"))).toBeNull();
    expect(attentionActionHref("APPROVE", ref("HrGrievance", "g1"))).toBeNull();
    expect(attentionActionHref("OPEN", undefined)).toBeNull();
  });
  it("every action a rule offers has a target for the record kinds that rule produces", () => {
    const main: Record<string, Ref> = {
      CRITICAL_OVERDUE: ref("HrTask", "t"), HIGH_PRIORITY_NO_UPDATE: ref("HrTask", "t"), REPEATEDLY_POSTPONED: ref("HrTask", "t"), RECRUITMENT_PAST_DEADLINE: ref("RecRequisition", "r"),
      GRIEVANCE_PAST_LIMIT: ref("HrGrievance", "g"), POTENTIAL_CONFLICT: ref("RecConflict", "c"), PENDING_APPROVALS: ref("HrChecklistInstance", "ci"),
    };
    for (const [k, r] of Object.entries(main)) for (const a of ATTENTION_RULES[k as keyof typeof ATTENTION_RULES].actions) expect(attentionActionHref(a, r), `${k} ${a}`).not.toBeNull();
  });
});

// ------------------------------------------------------------
// A5: who opens the HR dashboard
// ------------------------------------------------------------
describe("A5: the HR home is for HR readers and managers", () => {
  it("HR executives and recruiters go to their tasks; managers and readers stay", () => {
    expect(canSeeHrDashboard(viewer({ userId: "x", grants: [["HR_EXECUTIVE", null]] }))).toBe(false);
    expect(canSeeHrDashboard(viewer({ userId: "x", grants: [["RECRUITER", "coA"]] }))).toBe(false);
    expect(canSeeHrDashboard(viewer({ userId: "x", manages: ["e1"] }))).toBe(true);
    expect(canSeeHrDashboard(viewer({ userId: "x", grants: [["HR_HEAD", null]] }))).toBe(true);
  });
});

// ------------------------------------------------------------
// A6: counts only for a department head
// ------------------------------------------------------------
describe("A6: a department head gets candidate counts, never names or ids", () => {
  let n = 0;
  const ev = (p: Partial<RecEventFact> & Pick<RecEventFact, "kind" | "at">): RecEventFact => ({
    ref: ref("RecStageEvent", `e${++n}`), companyId: "coA", departmentId: "d-sales", userId: "u-rc", candidate: ref("RecCandidate", `cand-${n}`), application: ref("RecApplication", `app-${n}`),
    requisitionId: "r1", toStage: null, exitKind: null, source: "LinkedIn", meaningful: true, ...p,
  });
  const facts: DashboardFacts = {
    recEvents: [ev({ kind: "ADDED", at: ist("2026-12-02T10:00:00"), toStage: "SOURCED" }), ev({ kind: "ADDED", at: ist("2026-12-03T10:00:00") }), ev({ kind: "STAGE", toStage: "SHORTLISTED", at: ist("2026-12-04T10:00:00") })],
    applications: [], requisitions: [], interviews: [], delayFlags: [], costs: [],
  };
  const f: DashboardFilter = { range: monthRange("2026-12"), asOf: ist("2026-12-21T15:00:00") };

  it("the model sent to a department head has the same counts and no candidate refs", () => {
    const full = recruitmentDashboard(DEPT_HEAD, facts, f);
    const sent = recruitmentForViewer(DEPT_HEAD, full);
    const json = JSON.stringify(sent);
    expect(json).not.toMatch(/RecCandidate|cand-\d|RecApplication|RecStageEvent/);
    const sourced = (m: typeof full) => m.headline.concat(m.detail).find((x) => x.key === "rec_candidates_sourced");
    expect(sourced(sent)?.value).toBe(sourced(full)?.value);
    expect(sourced(sent)?.refs.length).toBe(sourced(full)?.refs.length);
    expect(sent.bySource.map((r) => r.sourced.length)).toEqual(full.bySource.map((r) => r.sourced.length));
    expect(full.bySource.flatMap((r) => r.sourced).length).toBeGreaterThan(0);
  });

  it("a company-wide reader keeps the records", () => {
    const full = recruitmentDashboard(CEO, facts, f);
    expect(recruitmentForViewer(CEO, full).bySource).toBe(full.bySource);
    const m = full.detail.concat(full.headline).find((x) => x.key === "rec_candidates_sourced")!;
    expect(countsOnly(m)).toBe(m);
  });
});

// ------------------------------------------------------------
// A7, A8, A9: report keys, cost dates, recipient roles
// ------------------------------------------------------------
describe("A7: a crafted report key is refused, not looked up", () => {
  it("only the eleven keys", () => {
    expect(REPORT_KEYS).toHaveLength(11);
    for (const k of ["constructor", "__proto__", "toString", "hasOwnProperty", ""]) {
      expect(isReportKey(k)).toBe(false);
      expect(canViewReport(CEO, k as ReportKey)).toBe(false);
    }
    expect(isReportKey("daily_activity")).toBe(true);
  });
});

describe("A8: a recruitment cost date is a real day", () => {
  it("impossible dates are refused; the earliest is set", () => {
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-13-01")).toBe(false);
    expect(isDayKey("2024-02-29")).toBe(true);
    expect(isDayKey("2026-12-22")).toBe(true);
    expect(COST_EARLIEST_DAY <= "2020-01-01").toBe(true);
  });
});

describe("A9: a schedule sends a report only to roles that can open it", () => {
  it("refuses roles outside the audience, names them", () => {
    expect(checkRecipientRoles("monthly_hr_management", ["CEO", "MANAGEMENT"])).toBeNull();
    expect(checkRecipientRoles("monthly_hr_management", ["HR_HEAD", "RECRUITER"])).toMatch(/HR_HEAD, RECRUITER/);
  });
  it("every default schedule is within its report's audience", () => {
    for (const r of REPORTS) expect(checkRecipientRoles(r.key, r.recipients), r.key).toBeNull();
  });
});

// ------------------------------------------------------------
// R10: the reversal guard
// ------------------------------------------------------------
describe("R10: a reversal keeps the original's date, requisition and kind", () => {
  it("the guard checks all three (null-safe) and the version is raised", () => {
    const sql = HR_OPS_GUARD_SQL.join("\n");
    expect(sql).toMatch(/NEW\."incurredOn" IS DISTINCT FROM orig\."incurredOn"/);
    expect(sql).toMatch(/NEW\."requisitionId" IS DISTINCT FROM orig\."requisitionId"/);
    expect(sql).toMatch(/NEW\."kind" IS DISTINCT FROM orig\."kind"/);
    expect(sql).toMatch(/a reversal has the same date, requisition and kind as the cost it reverses/);
    expect(GUARDS_VERSION).toBeGreaterThanOrEqual(9); // v10: grievance close guard (D190)
  });
});

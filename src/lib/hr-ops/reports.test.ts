import { describe, expect, it } from "vitest";
import type { Grant, HrOpsRole, Viewer } from "./access";
import { HR_DEFAULT_CALENDAR } from "./calendar";
import { isNeutral } from "./integrity";
import type { Ref } from "./scorecard";
import {
  METRIC_BY_KEY,
  computeMetric,
  dayRange,
  monthRange,
  weekRange,
  type ApprovalFact,
  type ChecklistFact,
  type CostFact,
  type DashboardFilter,
  type PersonFact,
  type RecEventFact,
  type RequisitionFact,
  type ScoreFact,
  type TaskFact,
} from "./dashboards";
import {
  CSV_BOM,
  REPORTS,
  REPORT_BY_KEY,
  buildReport,
  canViewReport,
  checkSchedule,
  csvCell,
  defaultRange,
  deliveryKey,
  deliveryMessage,
  lastRunAtOrBefore,
  nextRuns,
  rangeForRun,
  reconcileReport,
  recordsToCsv,
  reportToCsv,
  reportsFor,
  resolveRecipients,
  runDigest,
  toCsv,
  type ReportFacts,
  type ReportKey,
  type ReportModel,
  type ScheduleRule,
} from "./reports";

// ------------------------------------------------------------
// Fixtures (synthetic only)
// ------------------------------------------------------------

const ist = (s: string) => new Date(`${s}+05:30`);
const ref = (type: string, id: string, label?: string): Ref => ({ type, id, label: label ?? id });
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
const MGMT_A = viewer({ userId: "u-ma", grants: [["MANAGEMENT", "coA"]] });
const HR_HEAD = viewer({ userId: "u-hr", employeeId: "emp-hr", grants: [["HR_HEAD", null]] });
const HR_EXEC = viewer({ userId: "u-hx", employeeId: "emp-hx", grants: [["HR_EXECUTIVE", null]] });
const RECRUITER = viewer({ userId: "u-rc", employeeId: "emp-rc", grants: [["RECRUITER", "coA"]] });
const AUDITOR = viewer({ userId: "u-au", grants: [["AUDITOR", null]] });
const DEPT_HEAD = viewer({ userId: "u-dh", employeeId: "emp-dh", grants: [["DEPARTMENT_HEAD", "coA", "d-sales"]] });
const EMPLOYEE = viewer({ userId: "u-x", employeeId: "emp-x" });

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
  task("t2", { status: "COMPLETED", currentDueAt: ist("2026-12-05T19:00:00"), acceptedSubmissionAt: ist("2026-12-08T12:00:00"), completedAt: ist("2026-12-08T13:00:00"), reopenedAt: [ist("2026-12-07T10:00:00"), ist("2026-12-07T15:00:00")] }),
  task("t3", {
    status: "COMPLETED",
    currentDueAt: ist("2026-12-05T19:00:00"),
    acceptedSubmissionAt: ist("2026-12-07T12:00:00"),
    completedAt: ist("2026-12-07T13:00:00"),
    timeExclusions: [{ ref: ref("HrTaskExclusion", "x3"), kind: "EXTERNAL_DEPENDENCY", start: ist("2026-12-04T10:00:00"), end: ist("2026-12-08T10:00:00"), reason: "Portal down", confirmedBy: "u-md" }],
  }),
  task("t4", { ref: ref("HrTask", "t4", "=HYPERLINK(\"http://x\")"), priority: "CRITICAL", currentDueAt: ist("2026-12-18T19:00:00"), lastUpdateAt: ist("2026-12-15T10:00:00"), approvedExtensions: 2, latestExplanation: { text: "Waiting, on the bank", at: ist("2026-12-19T11:00:00"), ref: ref("HrDelayExplanation", "d4") } }),
  task("t5", { status: "ACKNOWLEDGED", priority: "HIGH", currentDueAt: ist("2026-12-21T19:00:00") }),
  task("t7", { status: "BLOCKED", pendingExtension: true, approvedExtensions: 3, lastUpdateAt: ist("2026-12-10T10:00:00") }),
  task("t9", { companyId: "coB", employeeId: "emp-y", label: "Exec Y", priority: "HIGH", currentDueAt: ist("2026-12-20T19:00:00") }),
  task("t11", { employeeId: "emp-x", label: "Employee X", status: "AWAITING_INFO", currentDueAt: ist("2026-12-19T19:00:00") }),
];

const check = (id: string, p: Partial<ChecklistFact> = {}): ChecklistFact => ({ ref: ref("HrChecklistInstance", id), companyId: "coA", employeeId: "emp-hr", label: "HR Head", title: `Item ${id}`, frequency: "DAILY", periodKey: "2026-12-18", dueAt: ist("2026-12-18T19:00:00"), periodEndsAt: ist("2026-12-19T00:00:00"), status: "DONE", ...p });
const CHECKLIST: ChecklistFact[] = [check("c1"), check("c4", { status: "MISSED" }), check("c5", { status: "MISSED", employeeId: "emp-hx", label: "HR Exec" }), check("c6", { status: "MISSED", periodKey: "2026-12-17", dueAt: ist("2026-12-17T19:00:00") })];

const req = (id: string, p: Partial<RequisitionFact> = {}): RequisitionFact => ({
  ref: ref("RecRequisition", id),
  companyId: "coA",
  departmentId: "d-sales",
  userId: "u-rc",
  ownerLabel: "Recruiter",
  title: `Position ${id}`,
  band: "B",
  status: "SOURCING",
  positions: 2,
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
});
const REQS = [req("r1"), req("r2", { departmentId: "d-ops", offerDueAt: ist("2026-12-30T23:59:00") })];

let n = 0;
const ev = (p: Partial<RecEventFact> & Pick<RecEventFact, "kind" | "at">): RecEventFact => ({ ref: ref("RecStageEvent", `e${++n}`), companyId: "coA", departmentId: "d-sales", userId: "u-rc", candidate: ref("RecCandidate", `c${n}`), application: ref("RecApplication", `a${n}`), requisitionId: "r1", toStage: null, exitKind: null, source: "LinkedIn", meaningful: true, ...p });
const EVENTS = [
  ev({ kind: "ADDED", at: ist("2026-12-02T10:00:00") }),
  ev({ kind: "ADDED", at: ist("2026-12-03T10:00:00"), source: "-Referral" }),
  ev({ kind: "STAGE", toStage: "SHORTLISTED", at: ist("2026-12-04T12:00:00") }),
  ev({ kind: "STAGE", toStage: "JOINED", at: ist("2026-12-15T10:00:00") }),
  ev({ kind: "STAGE", toStage: "JOINED", at: ist("2026-12-16T10:00:00"), source: "Job board", departmentId: "d-ops" }),
];
const COSTS: CostFact[] = [{ ref: ref("HrRecruitmentCost", "k1"), companyId: "coA", at: ist("2026-12-05T10:00:00"), amount: 30000, requisitionId: "r1", kind: "AGENCY" }];

const person = (id: string, p: Partial<PersonFact> = {}): PersonFact => ({ ref: ref("Employee", id), companyId: "coA", departmentId: "d-sales", departmentLabel: "Sales", employeeId: id, userId: null, label: id, joinedAt: ist("2025-01-01T10:00:00"), exitAt: null, voluntaryExit: null, exitInterview: null, reportingManagerId: null, ...p });
const PEOPLE = [
  person("p1"),
  person("p2", { departmentId: "d-ops", departmentLabel: "Operations" }),
  person("p3", { joinedAt: ist("2026-12-10T10:00:00") }),
  person("p4", { exitAt: ist("2026-12-15T10:00:00"), voluntaryExit: true, exitInterview: ref("ExitInterview", "x4") }),
  person("p6", { exitAt: ist("2026-12-05T10:00:00"), voluntaryExit: false, departmentId: "d-ops", departmentLabel: "Operations" }),
];

const APPROVALS: ApprovalFact[] = [
  { ref: ref("HrTaskExtension", "x7"), companyId: "coA", kind: "EXTENSION", title: "Deadline request on t7", approverUserIds: ["u-md"], approverLabel: "MD", requestedAt: ist("2026-12-18T10:00:00"), dueAt: ist("2026-12-19T10:00:00"), subject: ref("HrTask", "t7") },
  { ref: ref("HrTask", "v1"), companyId: "coA", kind: "VERIFICATION", title: "Verify v1", approverUserIds: [], requestedAt: ist("2026-12-21T09:00:00"), dueAt: ist("2026-12-22T09:00:00"), subject: ref("HrTask", "v1") },
];

const SCORES: ScoreFact[] = [
  { companyId: null, employeeId: "emp-hr", userId: "u-hr", label: "HR Head", current: { ref: ref("HrScorecardSnapshot", "s2"), periodKey: "2026-11", score: 70, rating: null, shadowRating: "BELOW", shadow: true, status: "SCORED" }, previous: { ref: ref("HrScorecardSnapshot", "s1"), periodKey: "2026-10", score: 82, rating: null, shadowRating: "MEETS", shadow: true, status: "SCORED" }, indicators: [] },
];

const FACTS: ReportFacts = {
  tasks: TASKS,
  checklist: CHECKLIST,
  requisitions: REQS,
  recEvents: EVENTS,
  costs: COSTS,
  people: PEOPLE,
  approvals: APPROVALS,
  scorecards: SCORES,
  integrityFlags: [{ ref: ref("HrIntegrityFlag", "g1"), companyId: "coA", userId: "u-hr", employeeId: "emp-hr", kind: "REPEATED_EXTENSIONS", severity: "MEDIUM", status: "OPEN", raisedAt: ist("2026-12-10T10:00:00"), title: "Needs review: deadline extended 3 times" }],
  scorecardFacts: {},
};

const build = (key: ReportKey, v: Viewer = MD, f: DashboardFilter = filter(), facts: ReportFacts = FACTS) => buildReport(key, v, facts, f);
const table = (r: ReportModel, key: string) => r.sections.flatMap((s) => s.tables).find((t) => t.key === key);
const metricRow = (r: ReportModel, key: string) => r.sections.flatMap((s) => s.metrics).find((m) => m.key === key);

// ------------------------------------------------------------
// The catalogue (spec 11)
// ------------------------------------------------------------

describe("the eleven reports", () => {
  it("are all defined once, with valid schedules and known metrics", () => {
    expect(REPORTS).toHaveLength(11);
    expect(new Set(REPORTS.map((r) => r.key)).size).toBe(11);
    for (const r of REPORTS) {
      expect(checkSchedule(r.schedule), r.key).toBeNull();
      expect(r.sections.length, r.key).toBeGreaterThan(0);
      for (const s of r.sections) for (const m of s.metrics ?? []) expect(METRIC_BY_KEY[m], `${r.key}.${m}`).toBeDefined();
      expect(r.recipients.every((x) => r.audience.includes(x)), r.key).toBe(true);
      expect(isNeutral(r.title) && isNeutral(r.purpose), r.key).toBe(true);
      expect(REPORT_BY_KEY[r.key]).toBe(r);
    }
  });

  it("daily, weekly and monthly reports carry the matching default schedule", () => {
    const by = (p: string) => REPORTS.filter((r) => r.period === p).map((r) => r.schedule.frequency);
    expect(new Set(by("DAY"))).toEqual(new Set(["DAILY"]));
    expect(new Set(by("WEEK"))).toEqual(new Set(["WEEKLY"]));
    expect(new Set(by("MONTH"))).toEqual(new Set(["MONTHLY"]));
    expect(REPORTS.filter((r) => r.activeByDefault).map((r) => r.key)).toEqual(["daily_activity", "daily_pending_overdue", "weekly_hr_performance", "weekly_recruitment", "monthly_hr_management"]);
  });

  it("each role sees the reports meant for it", () => {
    expect(reportsFor(MD)).toHaveLength(11);
    expect(reportsFor(AUDITOR)).toHaveLength(11);
    expect(reportsFor(RECRUITER).map((r) => r.key)).toEqual(["weekly_recruitment"]);
    expect(reportsFor(DEPT_HEAD).map((r) => r.key)).toEqual(["department_manpower"]);
    expect(reportsFor(EMPLOYEE)).toEqual([]);
    expect(canViewReport(HR_HEAD, "monthly_hr_management")).toBe(false);
    expect(canViewReport(HR_HEAD, "hr_compliance")).toBe(true);
    expect(build("monthly_hr_management", HR_HEAD)).toBeNull();
    expect(build("daily_activity", EMPLOYEE)).toBeNull();
  });
});

// ------------------------------------------------------------
// AC 13: reports match the underlying records
// ------------------------------------------------------------

describe("AC 13: every report reconciles with its records", () => {
  const viewers = { MD, MGMT_A, HR_HEAD, HR_EXEC, RECRUITER, AUDITOR, DEPT_HEAD };
  for (const def of REPORTS) {
    it(`${def.key}`, () => {
      const f = filter({ range: def.period === "DAY" ? dayRange("2026-12-21") : def.period === "WEEK" ? weekRange("2026-12-14") : DEC });
      for (const [name, v] of Object.entries(viewers)) {
        const r = build(def.key, v, f);
        if (!canViewReport(v, def.key)) {
          expect(r, name).toBeNull();
          continue;
        }
        expect(r, name).not.toBeNull();
        expect(reconcileReport(r!), `${def.key} for ${name}`).toEqual([]);
        // A shown figure is exactly what the dashboard computes for the same viewer and filter.
        for (const row of r!.sections.flatMap((s) => s.metrics)) {
          const m = computeMetric(row.key, v, FACTS, f)!;
          expect(row.value, `${def.key}.${row.key}`).toBe(m.value);
          expect(row.records).toBe(m.refs.length);
        }
      }
    });
  }

  it("with no records every report still builds and reconciles", () => {
    for (const def of REPORTS) {
      const r = build(def.key, MD, filter(), {})!;
      expect(reconcileReport(r), def.key).toEqual([]);
    }
  });

  it("tables list exactly the counted records", () => {
    const r = build("daily_pending_overdue")!;
    const od = table(r, "overdue_tasks")!;
    expect(od.rows.map((x) => x.ref!.id).sort()).toEqual(r.metrics.tasks_overdue!.refs.map((x) => x.id).sort());
    expect(od.rows.map((x) => x.ref!.id).sort()).toEqual(["t11", "t4", "t9"]);
    expect(od.rows.find((x) => x.ref!.id === "t4")!.cells[4]).toBe("Waiting, on the bank");
    const ap = table(r, "approvals_overdue")!;
    expect(ap.rows.map((x) => x.cells[1])).toEqual(["MD", "Nobody can decide it"]);
  });

  it("per-person and per-source tables add up to the figures", () => {
    const w = build("weekly_hr_performance", MD, filter())!;
    const byPerson = table(w, "tasks_by_person")!;
    expect(byPerson.total).toEqual(["Total", w.metrics.tasks_assigned!.value, w.metrics.tasks_completed!.value, w.metrics.tasks_completed_on_time!.value, w.metrics.tasks_overdue!.value]);
    const rec = build("weekly_recruitment", MD, filter())!;
    const src = table(rec, "by_source")!;
    expect(src.rows.map((x) => x.cells[0])).toEqual(["-Referral", "Job board", "LinkedIn"]);
    expect(src.total![1]).toBe(rec.metrics.rec_candidates_sourced!.value);
    expect(src.total![4]).toBe(rec.metrics.rec_joined!.value);
  });

  it("manpower by department adds up, and a department head sees only theirs", () => {
    const r = build("department_manpower")!;
    const t = table(r, "headcount_by_department")!;
    expect(t.rows.map((x) => x.cells)).toEqual([
      ["Operations", 2, 0, 1, 1, 1],
      ["Sales", 2, 1, 1, 2, 1], // p3 joined in December, p4 left
    ]);
    const d = build("department_manpower", DEPT_HEAD)!;
    expect(table(d, "headcount_by_department")!.rows.map((x) => x.cells[0])).toEqual(["Sales"]);
    expect(reconcileReport(d)).toEqual([]);
  });

  it("leaves out, by name, what a viewer may not see", () => {
    const hx = build("weekly_recruitment", HR_EXEC)!;
    expect(hx.omitted).toContain("Cost per hire");
    expect(metricRow(hx, "rec_cost_per_hire")).toBeUndefined();
    expect(metricRow(build("weekly_recruitment", HR_HEAD)!, "rec_cost_per_hire")!.value).toBe(15000);
    // A recruiter opens the records behind a figure.
    const rc = build("weekly_recruitment", RECRUITER)!;
    expect(metricRow(rc, "rec_joined")!.href).toMatch(/^\/hr-ops\/metrics\?/);
  });

  it("a company-scoped manager's report covers only that company", () => {
    const r = build("daily_pending_overdue", MGMT_A)!;
    expect(table(r, "overdue_tasks")!.rows.map((x) => x.ref!.id).sort()).toEqual(["t11", "t4"]);
  });

  it("monthly management report: scorecards with the use policy, attention, and point-in-time marks", () => {
    const r = build("monthly_hr_management")!;
    const sc = table(r, "scorecards")!;
    expect(sc.rows).toEqual([{ ref: ref("HrScorecardSnapshot", "s2"), cells: ["HR Head", 70, "Shadow month (Below expectations)", 82, ""] }]);
    expect(sc.note).toMatch(/never/i);
    expect(r.footer.some((x) => x === sc.note)).toBe(true);
    const att = table(r, "attention")!;
    expect(att.rows.length).toBeGreaterThan(0);
    expect(att.columns).toContain("Recommended next step");
    expect(metricRow(r, "rec_open_positions")!.snapshot).toBe(true);
    expect(metricRow(r, "rec_open_positions")!.previous).toBeNull();
    expect(metricRow(r, "people_headcount_end")!.previous).toBe(4); // end of November: p1, p2, p4, p6
    expect(metricRow(r, "tasks_completed")!.previous).toBe(0);
    expect(r.previousRange.key).toBe("2026-11");
  });

  it("scorecard KPI tables are monthly only; grievance figures only for grievance readers", () => {
    const hr = build("hr_compliance", HR_HEAD)!;
    expect(hr.sections[0].tables.map((t) => t.key)).toEqual(["kpi_statutory", "kpi_payroll_inputs", "kpi_documentation", "kpi_kra_closure", "kpi_grievance_discipline"]);
    expect(hr.sections[0].tables[0].title).toMatch(/^KPI 6: /);
    const au = build("hr_compliance", AUDITOR)!;
    expect(au.sections[0].tables.map((t) => t.key)).not.toContain("kpi_grievance_discipline");
    expect(au.omitted.some((x) => x.startsWith("KPI 12"))).toBe(true);
    const weekly = buildReport("hr_compliance", MD, FACTS, filter({ range: weekRange("2026-12-14") }))!;
    expect(weekly.sections).toEqual([]);
    expect(weekly.omitted[0]).toMatch(/monthly reports only/);
    const none = buildReport("attrition", MD, { ...FACTS, scorecardFacts: undefined }, filter())!;
    expect(table(none, "kpi_attrition")).toBeUndefined();
    expect(table(build("attrition")!, "kpi_attrition")).toBeDefined();
  });

  it("task delay and repeated exceptions list the right records, worded neutrally", () => {
    const d = build("task_delay_accountability")!;
    const late = table(d, "late_tasks")!;
    const rows = late.rows.map((x) => [x.ref!.id, x.cells[2]]);
    expect(rows.slice(0, 3).map((x) => x[0]).sort()).toEqual(["t11", "t4", "t9"]);
    expect(rows.slice(0, 3).every((x) => x[1] === "Overdue")).toBe(true);
    expect(rows[3]).toEqual(["t2", "Completed late"]);
    // t3 was late by the clock, but a confirmed dependency covers it; its exclusion and confirmer would show if it were listed.
    expect(rows.some((x) => x[0] === "t3")).toBe(false);
    expect(late.note).toBe("3 overdue now + 1 completed late (= completed 3 − on time 2).");
    const x = build("repeated_process_exceptions")!;
    expect(x.title).toBe("Repeated process exceptions");
    expect(table(x, "repeated_extensions")!.rows.map((r) => r.ref!.id)).toEqual(["t4", "t7"]);
    expect(table(x, "reopened_repeatedly")!.rows.map((r) => r.ref!.id)).toEqual(["t2"]);
    expect(table(x, "integrity_flags")!.note).toMatch(/only a confirmed one/);
    for (const t of x.sections.flatMap((s) => s.tables)) expect(isNeutral(t.title), t.title).toBe(true);
  });

  it("reconcileReport catches a report that no longer matches its records", () => {
    const r = build("daily_pending_overdue")!;
    const od = table(r, "overdue_tasks")!;
    const dropped: ReportModel = { ...r, sections: r.sections.map((s) => ({ ...s, tables: s.tables.map((t) => (t === od ? { ...t, rows: t.rows.slice(1) } : t)) })) };
    expect(reconcileReport(dropped)).toEqual(["Overdue tasks: rows total 2, Overdue is 3"]);
    const swapped: ReportModel = { ...r, sections: r.sections.map((s) => ({ ...s, tables: s.tables.map((t) => (t === od ? { ...t, rows: [...t.rows.slice(1), { ref: ref("HrTask", "zz"), cells: [] }] } : t)) })) };
    expect(reconcileReport(swapped)).toEqual(["Overdue tasks: a row is not one of the counted records"]);
    const edited: ReportModel = { ...r, sections: r.sections.map((s) => ({ ...s, metrics: s.metrics.map((m) => (m.key === "tasks_overdue" ? { ...m, value: 9 } : m)) })) };
    expect(reconcileReport(edited)[0]).toMatch(/^tasks_overdue: the row says 9/);
    const w = build("weekly_hr_performance")!;
    const t = table(w, "tasks_by_person")!;
    const badTotal: ReportModel = { ...w, sections: w.sections.map((s) => ({ ...s, tables: s.tables.map((x) => (x === t ? { ...x, total: ["Total", 99, null, null, null] } : x)) })) };
    expect(reconcileReport(badTotal).some((e) => e.includes("total of Assigned is 99"))).toBe(true);
    const badTrace: ReportModel = { ...r, metrics: { ...r.metrics, tasks_overdue: { ...r.metrics.tasks_overdue!, value: 7 } } };
    expect(reconcileReport(badTrace).some((e) => e.includes("shows 7 but lists 3"))).toBe(true);
  });

  it("the run digest keeps each figure with its sorted record ids", () => {
    const r = build("daily_pending_overdue")!;
    const d = runDigest(r);
    expect(d.tasks_overdue).toEqual({ value: 3, ids: ["HrTask:t11", "HrTask:t4", "HrTask:t9"] });
    for (const [k, v] of Object.entries(d)) expect(v.ids.length, k).toBe(r.metrics[k as keyof typeof r.metrics]!.refs.length);
  });
});

// ------------------------------------------------------------
// CSV
// ------------------------------------------------------------

describe("CSV export", () => {
  it("neutralises cells a spreadsheet would run as a formula", () => {
    expect(csvCell("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
    expect(csvCell("+91 98480")).toBe("'+91 98480");
    expect(csvCell("-2")).toBe("'-2");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell("\rx")).toBe('"\'\rx"');
    expect(csvCell("=1,2")).toBe('"\'=1,2"');
    expect(csvCell("Plain text")).toBe("Plain text");
    expect(csvCell("a = b")).toBe("a = b");
  });

  it("keeps numbers as numbers and quotes what needs quoting", () => {
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell(66.7)).toBe("66.7");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("Yes");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell(" padded")).toBe('" padded"');
  });

  it("writes UTF-8 with a BOM and CRLF line ends so Excel opens it", () => {
    expect(toCsv(["A", "B"], [[1, "x"]])).toBe(`${CSV_BOM}A,B\r\n1,x\r\n`);
    expect(toCsv(["A"], [], { bom: false })).toBe("A\r\n");
  });

  it("a whole report: heading, figures, tables with record ids, escaped labels", () => {
    const csv = reportToCsv(build("daily_pending_overdue")!);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0].startsWith("Daily pending and overdue")).toBe(true);
    expect(lines.at(-1)).toBe(""); // ends with CRLF
    expect(csv).toContain(`HrTask:t4,"'=HYPERLINK(""http://x"")",HR Head,CRITICAL,2026-12-18 19:00,"Waiting, on the bank"`);
    expect(csv).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(csv).toContain('"Waiting, on the bank"');
    expect(csv).toContain("Nobody can decide it");
  });

  it("source names that start with a minus are escaped in the recruitment report", () => {
    const csv = reportToCsv(build("weekly_recruitment")!);
    expect(csv).toContain(",'-Referral,");
  });

  it("a drill-down list as CSV has one line per counted record", () => {
    const m = build("daily_pending_overdue")!.metrics.tasks_overdue!;
    const lines = recordsToCsv(m).slice(1).trim().split("\r\n");
    expect(lines[0]).toBe("Record type,Record id,Label");
    expect(lines).toHaveLength(1 + m.refs.length);
  });
});

// ------------------------------------------------------------
// Schedules (IST, working-day aware)
// ------------------------------------------------------------

describe("schedules", () => {
  const DAILY: ScheduleRule = { frequency: "DAILY", time: "19:45", workingDaysOnly: true };
  const MONDAY: ScheduleRule = { frequency: "WEEKLY", weekday: 1, time: "11:00", workingDaysOnly: true };
  const THIRD: ScheduleRule = { frequency: "MONTHLY", monthDay: 3, time: "11:00", workingDaysOnly: true };
  const iso = (ds: Date[]) => ds.map((d) => d.toISOString());

  it("validates a schedule", () => {
    expect(checkSchedule(DAILY)).toBeNull();
    expect(checkSchedule({ ...DAILY, time: "24:00" })).toMatch(/HH:MM/);
    expect(checkSchedule({ ...DAILY, time: "9:00" })).toMatch(/HH:MM/);
    expect(checkSchedule({ frequency: "WEEKLY", time: "11:00", workingDaysOnly: true })).toMatch(/weekday/);
    expect(checkSchedule({ ...MONDAY, weekday: 7 })).toMatch(/weekday/);
    expect(checkSchedule({ ...THIRD, monthDay: 29 })).toMatch(/1 to 28/);
    expect(checkSchedule({ ...DAILY, weekday: 1 })).toMatch(/Only a weekly/);
    expect(checkSchedule({ ...MONDAY, monthDay: 3 })).toMatch(/Only a monthly/);
    expect(() => nextRuns({ ...DAILY, time: "x" }, NOW)).toThrow();
  });

  it("daily: next working day at the IST time; Sundays and holidays skipped", () => {
    expect(iso(nextRuns(DAILY, ist("2026-12-19T20:00:00"), 2))).toEqual([ist("2026-12-21T19:45:00").toISOString(), ist("2026-12-22T19:45:00").toISOString()]);
    expect(nextRuns(DAILY, ist("2026-12-21T19:44:00"))[0].toISOString()).toBe("2026-12-21T14:15:00.000Z");
    // Strictly after: a run at exactly the time is not "next".
    expect(nextRuns(DAILY, ist("2026-12-21T19:45:00"))[0]).toEqual(ist("2026-12-22T19:45:00"));
    const cal = { ...HR_DEFAULT_CALENDAR, holidays: ["2026-12-25"] };
    expect(iso(nextRuns(DAILY, ist("2026-12-24T20:00:00"), 2, cal))).toEqual([ist("2026-12-26T19:45:00").toISOString(), ist("2026-12-28T19:45:00").toISOString()]);
    expect(nextRuns({ ...DAILY, workingDaysOnly: false }, ist("2026-12-19T20:00:00"))[0]).toEqual(ist("2026-12-20T19:45:00"));
  });

  it("weekly: Monday, moved to the next working day on a holiday", () => {
    expect(nextRuns(MONDAY, ist("2026-12-21T10:59:00"))[0]).toEqual(ist("2026-12-21T11:00:00"));
    expect(nextRuns(MONDAY, ist("2026-12-21T11:00:00"))[0]).toEqual(ist("2026-12-28T11:00:00"));
    const cal = { ...HR_DEFAULT_CALENDAR, holidays: ["2026-12-28"] };
    expect(iso(nextRuns(MONDAY, ist("2026-12-21T12:00:00"), 2, cal))).toEqual([ist("2026-12-29T11:00:00").toISOString(), ist("2027-01-04T11:00:00").toISOString()]);
    // Already past the Monday, but the moved run on Tuesday is still to come.
    expect(nextRuns(MONDAY, ist("2026-12-28T12:00:00"), 1, cal)[0]).toEqual(ist("2026-12-29T11:00:00"));
  });

  it("monthly: the 3rd, or the next working day (3 Jan 2027 is a Sunday)", () => {
    expect(iso(nextRuns(THIRD, NOW, 3))).toEqual([ist("2027-01-04T11:00:00"), ist("2027-02-03T11:00:00"), ist("2027-03-03T11:00:00")].map((d) => d.toISOString()));
    expect(nextRuns(THIRD, ist("2027-01-03T12:00:00"))[0]).toEqual(ist("2027-01-04T11:00:00"));
    expect(nextRuns(THIRD, ist("2026-12-31T23:00:00"))[0]).toEqual(ist("2027-01-04T11:00:00"));
  });

  it("the last run at or before a moment (for the due check)", () => {
    expect(lastRunAtOrBefore(DAILY, ist("2026-12-21T19:45:00"))).toEqual(ist("2026-12-21T19:45:00"));
    expect(lastRunAtOrBefore(DAILY, ist("2026-12-21T19:44:00"))).toEqual(ist("2026-12-19T19:45:00"));
    expect(lastRunAtOrBefore(THIRD, ist("2027-01-04T12:00:00"))).toEqual(ist("2027-01-04T11:00:00"));
  });

  it("the period a run reports: its own day, or the last complete week or month", () => {
    expect(rangeForRun("daily_activity", ist("2026-12-21T19:45:00")).key).toBe("2026-12-21");
    expect(rangeForRun("weekly_recruitment", ist("2026-12-28T11:00:00")).key).toBe("2026-W52");
    expect(rangeForRun("weekly_recruitment", ist("2026-12-29T11:00:00")).key).toBe("2026-W52");
    expect(rangeForRun("monthly_hr_management", ist("2027-01-04T11:00:00")).key).toBe("2026-12");
    expect(defaultRange("monthly_hr_management", NOW).key).toBe("2026-12");
    expect(defaultRange("weekly_recruitment", NOW).key).toBe("2026-W52");
  });
});

// ------------------------------------------------------------
// Delivery
// ------------------------------------------------------------

describe("delivery", () => {
  it("the message is a title and a link — no figures", () => {
    const m = deliveryMessage("monthly_hr_management", DEC);
    expect(m).toEqual({ title: "Monthly HR management: Dec 2026", link: "/hr-ops/reports/monthly_hr_management?range=MONTH%3A2026-12" });
  });

  it("one key per schedule, period, recipient and channel", () => {
    const base = { scheduleId: "s1", reportKey: "daily_activity" as const, range: dayRange("2026-12-21"), recipientUserId: "u-md", channel: "EMAIL" as const };
    const k = deliveryKey(base);
    expect(k).toBe("report|s1|daily_activity|DAY:2026-12-21|u-md|EMAIL");
    expect(deliveryKey({ ...base, channel: "IN_APP" })).not.toBe(k);
    expect(deliveryKey({ ...base, recipientUserId: "u-ma" })).not.toBe(k);
    expect(deliveryKey({ ...base, range: dayRange("2026-12-22") })).not.toBe(k);
  });

  it("recipients by role: each user once, inactive left out, extras added", () => {
    const holders = [
      { userId: "u-md", role: "CEO" as const },
      { userId: "u-md", role: "MANAGEMENT" as const },
      { userId: "u-ma", role: "MANAGEMENT" as const },
      { userId: "u-old", role: "MANAGEMENT" as const, active: false },
      { userId: "u-hr", role: "HR_HEAD" as const },
    ];
    expect(resolveRecipients(REPORT_BY_KEY.daily_activity.recipients, holders)).toEqual(["u-ma", "u-md"]);
    expect(resolveRecipients(["HR_HEAD"], holders, ["u-md", "u-hr"])).toEqual(["u-hr", "u-md"]);
    expect(resolveRecipients(["AUDITOR"], holders)).toEqual([]);
  });
});

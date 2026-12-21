import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCORECARD,
  INDICATOR_DEFAULTS,
  KPI_KEYS,
  KPI_REGISTRY,
  SCORE_USE_POLICY,
  checkDefinition,
  disciplineIndicators,
  FLAG_KPI_SCOPE,
  excludedMinutes,
  factsForCompanies,
  factsForCompany,
  flagAppliesTo,
  flagScoresAnything,
  isShadowPeriod,
  judgeDeadline,
  kraDueDayKey,
  monthPeriod,
  nextMonthKey,
  previousMonthKey,
  ratingFor,
  recalculationDifferences,
  scoreScorecard,
  scoreWithBreakdown,
  trendOf,
  type DeadlineFact,
  type KpiKey,
  type Ref,
  type ScorecardDefinition,
  type ScorecardFacts,
  type ScorecardResult,
  type TimeExclusion,
} from "./scorecard";

const ist = (s: string) => new Date(`${s}+05:30`);
const ref = (type: string, id: string): Ref => ({ type, id, label: id });
const ASOF = ist("2027-01-01T06:00:00");
const DEF = DEFAULT_SCORECARD;
const C1 = "co-1";

const dl = (id: string, due: string, done: string | null, ex: TimeExclusion[] = [], type = "Rec"): DeadlineFact => ({
  ref: ref(type, id),
  companyId: C1,
  dueAt: ist(due),
  doneAt: done ? ist(done) : null,
  timeExclusions: ex,
});
const mgmt = (id: string, start: string, end: string | null): TimeExclusion => ({
  ref: ref("RecManagementClock", id),
  kind: "MANAGEMENT_DELAY",
  start: ist(start),
  end: end ? ist(end) : null,
  reason: "Interview slot past due",
  confirmedBy: null,
});
const count = (id: string, at: string, type = "Rec") => ({ ref: ref(type, id), companyId: C1, at: ist(at) });
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

const score = (facts: ScorecardFacts, extra: Partial<Parameters<typeof scoreScorecard>[3]> = {}, def: ScorecardDefinition = DEF) => scoreScorecard(facts, "2026-12", def, { asOf: ASOF, ...extra });
const kpi = (res: ScorecardResult, key: KpiKey) => res.kpis.find((k) => k.key === key)!;
const part = (res: ScorecardResult, key: KpiKey, p = "all") => kpi(res, key).parts.find((x) => x.key === p)!;
const ids = (res: ScorecardResult, key: KpiKey, p: string, group: string) => part(res, key, p).groups.find((g) => g.key === group)!.refs.map((r) => r.id);

/** n met and m missed deadlines, all due 10 Dec. */
const positions = (met: number, missed: number): DeadlineFact[] => [
  ...many(met, (i) => dl(`met${i}`, "2026-12-10T23:59:00", "2026-12-09T12:00:00")),
  ...many(missed, (i) => dl(`miss${i}`, "2026-12-10T23:59:00", "2026-12-20T12:00:00")),
];

describe("periods", () => {
  it("an IST calendar month", () => {
    const p = monthPeriod("2026-12");
    expect(p.start).toEqual(ist("2026-12-01T00:00:00"));
    expect(p.end).toEqual(ist("2027-01-01T00:00:00"));
    expect(nextMonthKey("2026-12")).toBe("2027-01");
    expect(previousMonthKey("2027-01")).toBe("2026-12");
    expect(() => monthPeriod("2026-13")).toThrow();
  });
  it("KPI 9's due day is the 5th of the next month; shadow months come before the first live month", () => {
    expect(kraDueDayKey("2026-11")).toBe("2026-12-05");
    expect(isShadowPeriod("2026-12", "2027-01")).toBe(true);
    expect(isShadowPeriod("2027-01", "2027-01")).toBe(false);
    expect(isShadowPeriod("2027-05", null)).toBe(true);
  });
});

describe("the definition is data, checked before use", () => {
  it("the default matches spec 8.1: 13 KPIs, 100 points, two-part KPIs half each", () => {
    expect(checkDefinition(DEF)).toBeNull();
    expect(KPI_REGISTRY.map((k) => k.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(KPI_KEYS.reduce((s, k) => s + DEF.kpis[k].points, 0)).toBe(100);
    expect(KPI_REGISTRY.map((k) => DEF.kpis[k.key].points)).toEqual([20, 15, 5, 5, 5, 10, 5, 5, 5, 5, 5, 5, 10]);
    for (const k of ["shortlist", "offer_conversion", "bench_launch", "payroll_inputs", "attrition"] as KpiKey[]) {
      expect(Object.values(DEF.kpis[k].parts).map((p) => p.share)).toEqual([0.5, 0.5]);
    }
    expect(DEF.kpis.shortlist.parts.b).toMatchObject({ target: 4, halfLimit: 5 });
    expect(DEF.kpis.payroll_inputs.parts.b).toMatchObject({ target: 0, halfLimit: 1 });
    expect(DEF.kpis.attrition.parts.a).toMatchObject({ target: 4, halfLimit: 6 });
    expect(KPI_REGISTRY.filter((k) => k.parts.some((p) => p.kind === "PASS_FAIL")).map((k) => k.number)).toEqual([6, 13]);
  });
  it("every KPI names its sources and its fairness rule", () => {
    for (const k of KPI_REGISTRY) {
      expect(k.sources.length).toBeGreaterThan(0);
      expect(k.fairness.length).toBeGreaterThan(10);
    }
  });
  it("refuses points not adding to 100, bad shares, a half limit under target, bands out of order", () => {
    const clone = () => JSON.parse(JSON.stringify(DEF)) as ScorecardDefinition;
    const a = clone();
    a.kpis.positions_sla.points = 25;
    expect(checkDefinition(a)).toMatch(/add up to 100/);
    const b = clone();
    b.kpis.shortlist.parts.a.share = 0.6;
    expect(checkDefinition(b)).toMatch(/shares/);
    const c = clone();
    c.kpis.attrition.parts.a.halfLimit = 3;
    expect(checkDefinition(c)).toMatch(/half-points limit/);
    const d = clone();
    d.ratingBands = [{ rating: "MEETS", min: 75 }, { rating: "EXCEEDS", min: 90 }, { rating: "UNACCEPTABLE", min: 0 }];
    expect(checkDefinition(d)).toMatch(/highest first/);
    const e = clone();
    e.kpis.kra_closure.parts.all.minSample = 0;
    expect(checkDefinition(e)).toMatch(/minimum sample/);
    expect(() => score({}, {}, a)).toThrow(/invalid/);
  });
  it("a changed definition is a new version and scores with its own numbers", () => {
    const v2 = JSON.parse(JSON.stringify(DEF)) as ScorecardDefinition;
    v2.version = 2;
    v2.kpis.positions_sla.parts.all.target = 80;
    const facts = { positions: positions(8, 2) };
    expect(part(score(facts), "positions_sla").band).toBe("HALF");
    const r2 = score(facts, {}, v2);
    expect(r2.definitionVersion).toBe(2);
    expect(part(r2, "positions_sla").band).toBe("FULL");
  });
});

describe("time taken off the clock (spec 8.3)", () => {
  it("merges overlapping exclusions so an hour counts once, and clips open ones", () => {
    const ex = [mgmt("a", "2026-12-01T10:00:00", "2026-12-01T12:00:00"), mgmt("b", "2026-12-01T11:00:00", "2026-12-01T13:00:00"), mgmt("c", "2026-12-02T10:00:00", null)];
    expect(excludedMinutes(ex, ist("2026-12-02T10:30:00"))).toBe(180 + 30);
    expect(excludedMinutes(ex, ist("2026-12-01T11:30:00"))).toBe(90);
  });
  it("met, missed, rescued by management delay, and not yet due", () => {
    expect(judgeDeadline(dl("x", "2026-12-10T23:59:00", "2026-12-10T23:59:00"), ASOF).verdict).toBe("MET");
    expect(judgeDeadline(dl("x", "2026-12-10T23:59:00", "2026-12-11T00:00:00"), ASOF)).toMatchObject({ verdict: "MISSED", attributableLateMinutes: 1 });
    const rescued = judgeDeadline(dl("x", "2026-12-10T23:59:00", "2026-12-12T23:59:00", [mgmt("c", "2026-12-01T00:00:00", "2026-12-04T00:00:00")]), ASOF);
    expect(rescued).toMatchObject({ verdict: "MET", attributableLateMinutes: 0, excludedMinutes: 2 * 24 * 60 });
    expect(rescued.effectiveDueAt).toEqual(ist("2026-12-12T23:59:00"));
    const partly = judgeDeadline(dl("x", "2026-12-10T23:59:00", "2026-12-12T23:59:00", [mgmt("c", "2026-12-01T00:00:00", "2026-12-02T00:00:00")]), ASOF);
    expect(partly).toMatchObject({ verdict: "MISSED", attributableLateMinutes: 24 * 60, excludedMinutes: 24 * 60 });
    expect(judgeDeadline(dl("x", "2027-01-10T23:59:00", null), ASOF).verdict).toBe("NOT_YET_DUE");
  });
  it("time done early is not moved by an exclusion", () => {
    const j = judgeDeadline(dl("x", "2026-12-10T23:59:00", "2026-12-09T00:00:00", [mgmt("c", "2026-12-01T00:00:00", "2026-12-08T00:00:00")]), ASOF);
    expect(j).toMatchObject({ verdict: "MET", excludedMinutes: 0 });
    expect(j.effectiveDueAt).toEqual(ist("2026-12-10T23:59:00"));
  });
});

describe("KPI 1 — ratio bands (full at target, half within 10 points, inclusive)", () => {
  it.each([
    [17, 3, "FULL", 20], // 85%
    [18, 2, "FULL", 20],
    [16, 4, "HALF", 10], // 80%
    [15, 5, "HALF", 10], // 75% — the half-band edge
    [14, 6, "ZERO", 0], // 70%
  ])("%i of %i+%i", (met, missed, band, pts) => {
    const res = score({ positions: positions(met, missed) });
    expect(part(res, "positions_sla").band).toBe(band);
    expect(kpi(res, "positions_sla").earned).toBe(pts);
  });
  it("an exact share like 85% is never 84.999…% (17 of 20, 34 of 40, 85 of 100)", () => {
    for (const n of [1, 2, 5]) expect(part(score({ positions: positions(17 * n, 3 * n) }), "positions_sla").band).toBe("FULL");
  });
  it("management delay makes a late join on time, listed with what was excluded and who confirmed it", () => {
    const facts = { positions: [dl("p1", "2026-12-10T23:59:00", "2026-12-12T23:59:00", [mgmt("clock-1", "2026-12-01T00:00:00", "2026-12-04T00:00:00")])] };
    const res = score(facts);
    expect(ids(res, "positions_sla", "all", "met")).toEqual(["p1"]);
    const ex = part(res, "positions_sla").excluded[0];
    expect(ex).toMatchObject({ item: { id: "p1" }, kind: "MANAGEMENT_DELAY", minutes: 2880, stillCounted: true, confirmedBy: ["system (measured clock)"] });
    expect(ex.by.map((r) => r.id)).toEqual(["clock-1"]);
  });
  it("a deadline moved into January by excluded time is not counted in December, but is shown", () => {
    const facts = { positions: [dl("p1", "2026-12-30T23:59:00", "2027-01-01T05:00:00", [mgmt("clock-1", "2026-12-20T00:00:00", "2026-12-25T00:00:00")])] };
    const dec = score(facts);
    expect(part(dec, "positions_sla").status).toBe("NO_DATA");
    expect(part(dec, "positions_sla").excluded).toMatchObject([{ item: { id: "p1" }, stillCounted: false }]);
    const jan = scoreScorecard(facts, "2027-01", DEF, { asOf: ist("2027-02-01T06:00:00") });
    expect(ids(jan, "positions_sla", "all", "met")).toEqual(["p1"]);
  });
  it("not yet due mid-month is pending, not missed", () => {
    const res = scoreScorecard({ positions: [dl("p1", "2026-12-28T23:59:00", null)] }, "2026-12", DEF, { asOf: ist("2026-12-15T12:00:00") });
    expect(part(res, "positions_sla").status).toBe("NO_DATA");
    expect(ids(res, "positions_sla", "all", "pending")).toEqual(["p1"]);
  });
  it("no source record → not measured, never 0", () => {
    const res = score({});
    expect(part(res, "positions_sla").status).toBe("NO_SOURCE");
    expect(kpi(res, "positions_sla")).toMatchObject({ status: "NOT_MEASURED", earned: null });
  });
  it("minimum sample: below it the part is left out, not scored 0", () => {
    const def = JSON.parse(JSON.stringify(DEF)) as ScorecardDefinition;
    def.kpis.positions_sla.parts.all.minSample = 3;
    const res = score({ positions: positions(0, 2) }, {}, def);
    expect(part(res, "positions_sla")).toMatchObject({ status: "BELOW_MIN_SAMPLE", band: null });
    expect(kpi(res, "positions_sla").status).toBe("NOT_MEASURED");
  });
});

describe("KPI 2 — quality of hire", () => {
  const hire = (id: string, day90: string, rating: "MEETS" | "EXCEEDS" | "BELOW" | null, left = false) => ({ ref: ref("Employee", id), companyId: C1, day90At: ist(day90), left, rating, reviewRef: rating ? ref("HrHireReview", `rv-${id}`) : null });
  it("employed and meets or better ÷ hires reaching day 90; leaving is a miss; no review yet is left out", () => {
    const res = score({ hiresDay90: [hire("a", "2026-12-05T23:59:00", "MEETS"), hire("b", "2026-12-06T23:59:00", "EXCEEDS"), hire("c", "2026-12-07T23:59:00", "BELOW"), hire("d", "2026-12-08T23:59:00", "MEETS", true), hire("e", "2026-12-09T23:59:00", null)] });
    expect(ids(res, "quality_of_hire", "all", "met")).toEqual(["a", "b"]);
    expect(ids(res, "quality_of_hire", "all", "missed")).toEqual(["c", "d"]);
    expect(part(res, "quality_of_hire").excluded).toMatchObject([{ item: { id: "e" }, kind: "AWAITING_REVIEW" }]);
    expect(part(res, "quality_of_hire")).toMatchObject({ value: 50, band: "ZERO" });
  });
  it("fewer than 3 in the month → the last three months together (spec 8.1 gap default)", () => {
    const facts = { hiresDay90: [hire("dec", "2026-12-05T23:59:00", "MEETS"), hire("nov", "2026-11-05T23:59:00", "MEETS"), hire("oct", "2026-10-05T23:59:00", "BELOW"), hire("sep", "2026-09-05T23:59:00", "BELOW")] };
    const res = score(facts);
    expect(ids(res, "quality_of_hire", "all", "met").sort()).toEqual(["dec", "nov"]);
    expect(ids(res, "quality_of_hire", "all", "missed")).toEqual(["oct"]); // September is outside the window
    expect(part(res, "quality_of_hire").formula).toMatch(/Oct 2026–Dec 2026 are used together \(3\)/);
  });
  it("3 or more in the month → the month alone", () => {
    const res = score({ hiresDay90: [...many(3, (i) => hire(`d${i}`, "2026-12-05T23:59:00", "MEETS")), hire("nov", "2026-11-05T23:59:00", "BELOW")] });
    expect(part(res, "quality_of_hire")).toMatchObject({ denominator: 3, band: "FULL" });
  });
});

describe("KPI 3 — two parts; lower-is-better half band", () => {
  const facts = (interviews: number, offers: number): ScorecardFacts => ({
    firstShortlists: [dl("s1", "2026-12-03T23:59:00", "2026-12-02T10:00:00")],
    interviewsHeld: many(interviews, (i) => count(`i${i}`, "2026-12-10T12:00:00", "RecStageEvent")),
    offersReleased: many(offers, (i) => count(`o${i}`, "2026-12-11T12:00:00", "RecStageEvent")),
  });
  it.each([
    [8, 2, "FULL"], // 4 per offer
    [9, 2, "HALF"], // 4.5
    [10, 2, "HALF"], // 5 — the edge
    [11, 2, "ZERO"], // 5.5
  ])("%i interviews for %i offers → %s", (i, o, band) => {
    const res = score(facts(i, o));
    expect(part(res, "shortlist", "b").band).toBe(band);
    expect(kpi(res, "shortlist").earned).toBe(2.5 + (band === "FULL" ? 2.5 : band === "HALF" ? 1.25 : 0));
  });
  it("interviews and offers keep their ids", () => {
    const res = score(facts(4, 1));
    expect(ids(res, "shortlist", "b", "interviews")).toEqual(["i0", "i1", "i2", "i3"]);
    expect(ids(res, "shortlist", "b", "offers")).toEqual(["o0"]);
  });
  it("no offers → part (b) not measured, and part (a) carries all 5 points", () => {
    const res = score(facts(6, 0));
    expect(part(res, "shortlist", "b").status).toBe("NO_DATA");
    expect(kpi(res, "shortlist").earned).toBe(5);
    expect(kpi(res, "shortlist").note).toMatch(/measured part carries all 5 points/);
  });
});

describe("KPI 4 — each offer counts once, in the month it was decided", () => {
  const out = (id: string, at: string | null, success: boolean) => ({ ref: ref("RecOffer", id), companyId: C1, decidedAt: at ? ist(at) : null, success });
  it("undecided and other months are not counted", () => {
    const res = score({
      offerDecisions: [out("a", "2026-12-02T10:00:00", true), out("b", "2026-12-03T10:00:00", true), out("c", "2026-12-04T10:00:00", true), out("d", "2026-12-05T10:00:00", true), out("e", "2026-12-06T10:00:00", false), out("f", null, false), out("g", "2026-11-30T10:00:00", false)],
      joinOutcomes: [out("j1", "2026-12-20T10:00:00", true), out("j2", "2026-12-21T10:00:00", false)],
    });
    expect(part(res, "offer_conversion", "a")).toMatchObject({ numerator: 4, denominator: 5, value: 80, band: "FULL" });
    expect(part(res, "offer_conversion", "b")).toMatchObject({ value: 50, band: "ZERO" });
    expect(kpi(res, "offer_conversion").earned).toBe(2.5);
  });
});

describe("KPI 5 — bench and launches", () => {
  it("a role holds a full bench at the cut-off; bench candidates are listed", () => {
    const res = score({
      benchRoles: [
        { ref: ref("RecBenchRole", "steward"), companyId: null, target: 3, activeEntries: many(3, (i) => ref("RecBenchEntry", `e${i}`)) },
        { ref: ref("RecBenchRole", "telecaller"), companyId: C1, target: 3, activeEntries: [ref("RecBenchEntry", "t1")] },
      ],
      launchJoins: [dl("launch1", "2026-12-08T23:59:00", "2026-12-07T10:00:00")],
    });
    expect(ids(res, "bench_launch", "a", "met")).toEqual(["steward"]);
    expect(ids(res, "bench_launch", "a", "missed")).toEqual(["telecaller"]);
    expect(ids(res, "bench_launch", "a", "entries")).toEqual(["e0", "e1", "e2", "t1"]);
    expect(part(res, "bench_launch", "a").band).toBe("ZERO"); // 50%, target 100
    expect(kpi(res, "bench_launch").earned).toBe(2.5);
  });
});

describe("KPIs 6 and 13 — pass or fail, no half points", () => {
  const filing = (id: string, filed: string | null, proof = true) => ({ ...dl(id, "2026-12-15T23:59:00", filed, [], "HrStatutoryFiling"), hasProof: proof });
  it("all filed on time with proof and no notice → 10", () => {
    const res = score({ statutoryFilings: [filing("pf", "2026-12-14T10:00:00"), filing("esi", "2026-12-15T10:00:00")], statutoryNotices: [] });
    expect(kpi(res, "statutory").earned).toBe(10);
  });
  it("no proof, late, or a notice → 0, even when 90% passed", () => {
    const nine = many(9, (i) => filing(`f${i}`, "2026-12-14T10:00:00"));
    expect(kpi(score({ statutoryFilings: [...nine, filing("x", "2026-12-14T10:00:00", false)], statutoryNotices: [] }), "statutory").earned).toBe(0);
    expect(kpi(score({ statutoryFilings: [...nine, filing("x", "2026-12-16T10:00:00")], statutoryNotices: [] }), "statutory").earned).toBe(0);
    const withNotice = score({ statutoryFilings: nine, statutoryNotices: [count("n1", "2026-12-20T10:00:00", "HrStatutoryNotice")] });
    expect(kpi(withNotice, "statutory").earned).toBe(0);
    expect(ids(withNotice, "statutory", "all", "missed")).toEqual(["n1"]);
  });
  it("reports: all on time passes; one late fails; a week with no item due counts nothing", () => {
    const weekly = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].map((d) => dl(`w${d}`, `${d}T10:00:00`, `${d}T09:30:00`, [], "HrChecklistInstance"));
    const monthly = dl("m", "2026-12-05T19:00:00", "2026-12-05T18:00:00", [], "HrChecklistInstance");
    expect(kpi(score({ reportSubmissions: [...weekly, monthly] }), "reporting").earned).toBe(10);
    const late = { ...weekly[1], doneAt: ist("2026-12-14T10:01:00") };
    expect(kpi(score({ reportSubmissions: [weekly[0], late, weekly[2], monthly] }), "reporting").earned).toBe(0);
    // Owner on leave all of one week: no instance exists, so three weeklies are all that is due.
    expect(kpi(score({ reportSubmissions: [weekly[0], weekly[2], weekly[3], monthly] }), "reporting").earned).toBe(10);
  });
});

describe("KPI 7 — payroll inputs and corrections", () => {
  const base = { payrollInputs: [dl("in1", "2026-12-25T19:00:00", "2026-12-24T12:00:00", [], "HrPayrollInputSubmission")] };
  it.each([
    [0, 5],
    [1, 3.75], // exactly one correction: half (gap default)
    [2, 2.5],
  ])("%i correction(s) → %s points", (n, pts) => {
    const res = score({ ...base, payrollRuns: [count("run1", "2026-12-28T10:00:00", "HrPayrollRun")], payrollCorrections: many(n, (i) => count(`c${i}`, "2026-12-29T10:00:00", "HrPayrollCorrection")) });
    expect(kpi(res, "payroll_inputs").earned).toBe(pts);
  });
  it("no payroll run in the month → (b) not measured", () => {
    const res = score({ ...base, payrollRuns: [], payrollCorrections: [] });
    expect(part(res, "payroll_inputs", "b").status).toBe("NO_DATA");
    expect(kpi(res, "payroll_inputs").earned).toBe(5);
  });
});

describe("KPIs 8 and 9 — confirmed external dependency and approved leave come off the clock", () => {
  it("a document the employee owed, confirmed by management, keeps the file on time", () => {
    const dep: TimeExclusion = { ref: ref("HrTaskExclusion", "x1"), kind: "EXTERNAL_DEPENDENCY", start: ist("2026-12-03T10:00:00"), end: ist("2026-12-06T10:00:00"), reason: "Employee's degree certificate awaited", confirmedBy: "user-md" };
    const res = score({ joinerFiles: [dl("emp1", "2026-12-08T23:59:00", "2026-12-10T12:00:00", [dep], "Employee")] });
    expect(ids(res, "documentation", "all", "met")).toEqual(["emp1"]);
    expect(part(res, "documentation").excluded[0]).toMatchObject({ kind: "EXTERNAL_DEPENDENCY", confirmedBy: ["user-md"], by: [{ id: "x1" }] });
  });
  it("approved leave over the deadline keeps a KRA closure on time", () => {
    const leave: TimeExclusion = { ref: ref("LeaveRequest", "lv1"), kind: "LEAVE", start: ist("2026-12-05T00:00:00"), end: ist("2026-12-08T00:00:00"), reason: "Approved leave", confirmedBy: "user-mgr" };
    const res = score({ kraClosures: [dl("k1", "2026-12-05T19:00:00", "2026-12-07T12:00:00", [leave], "KraScorecard"), dl("k2", "2026-12-05T19:00:00", "2026-12-07T12:00:00", [], "KraScorecard")] });
    expect(ids(res, "kra_closure", "all", "met")).toEqual(["k1"]);
    expect(ids(res, "kra_closure", "all", "missed")).toEqual(["k2"]);
    expect(part(res, "kra_closure").band).toBe("ZERO"); // 50%
  });
  it("100% targets: half points from 90% inclusive", () => {
    const facts = (met: number, missed: number) => ({ kraClosures: [...many(met, (i) => dl(`m${i}`, "2026-12-05T19:00:00", "2026-12-04T10:00:00")), ...many(missed, (i) => dl(`x${i}`, "2026-12-05T19:00:00", null))] });
    expect(kpi(score(facts(10, 0)), "kra_closure").earned).toBe(5);
    expect(kpi(score(facts(9, 1)), "kra_closure").earned).toBe(2.5);
    expect(kpi(score(facts(17, 3)), "kra_closure").earned).toBe(0); // 85%
  });
});

describe("KPI 10 — documented by the end of the month it fell due", () => {
  it("late within the month counts; after the month or never does not", () => {
    const res = score({
      inductions: [dl("ind1", "2026-12-01T23:59:00", "2026-12-01T15:00:00", [], "JourneyTask")],
      probationReviews: [dl("r30", "2026-12-10T23:59:00", "2026-12-20T10:00:00", [], "HrHireReview"), dl("r60", "2026-12-28T23:59:00", "2027-01-01T03:00:00", [], "HrHireReview"), dl("r90", "2026-12-15T23:59:00", null, [], "HrHireReview")],
    });
    expect(ids(res, "onboarding_reviews", "all", "met")).toEqual(["ind1", "r30"]);
    expect(ids(res, "onboarding_reviews", "all", "missed")).toEqual(["r60", "r90"]);
  });
  it("mid-month, an item not yet documented is pending", () => {
    const res = scoreScorecard({ probationReviews: [dl("r30", "2026-12-10T23:59:00", null, [], "HrHireReview")] }, "2026-12", DEF, { asOf: ist("2026-12-15T10:00:00") });
    expect(ids(res, "onboarding_reviews", "all", "pending")).toEqual(["r30"]);
    expect(part(res, "onboarding_reviews").status).toBe("NO_DATA");
  });
});

describe("KPI 11 — attrition and exit interviews", () => {
  const hc = (n: number, p: string) => many(n, (i) => ({ ref: ref("Employee", `${p}${i}`), companyId: C1 }));
  const exit = (id: string, voluntary: boolean, interview: boolean) => ({ ref: ref("Employee", id), companyId: C1, exitAt: ist("2026-12-15T18:00:00"), voluntary, exitInterview: interview ? ref("ExitInterview", `xi-${id}`) : null });
  it.each([
    [2, 50, 50, "FULL"], // 4%
    [5, 100, 100, "HALF"], // 5%
    [3, 50, 50, "HALF"], // 6% — the edge
    [13, 200, 200, "ZERO"], // 6.5%
  ])("%i resignations, headcount %i→%i → %s", (n, open, close, band) => {
    const res = score({ headcountOpening: hc(open, "o"), headcountClosing: hc(close, "c"), exits: many(n, (i) => exit(`v${i}`, true, true)) });
    expect(part(res, "attrition", "a").band).toBe(band);
  });
  it("involuntary exits are listed, not counted; exit interviews only for resignations", () => {
    const res = score({ headcountOpening: hc(50, "o"), headcountClosing: hc(48, "c"), exits: [exit("v1", true, true), exit("v2", true, false), exit("t1", false, false)] });
    expect(ids(res, "attrition", "a", "voluntary")).toEqual(["v1", "v2"]);
    expect(ids(res, "attrition", "a", "involuntary")).toEqual(["t1"]);
    expect(part(res, "attrition", "a").value).toBe(4.08); // 2 ÷ 49 × 100
    expect(ids(res, "attrition", "b", "met")).toEqual(["v1"]);
    expect(ids(res, "attrition", "b", "interviews")).toEqual(["xi-v1"]);
  });
  it("no resignations → (b) has no data and (a) carries the KPI", () => {
    const res = score({ headcountOpening: hc(10, "o"), headcountClosing: hc(10, "c"), exits: [] });
    expect(part(res, "attrition", "b").status).toBe("NO_DATA");
    expect(kpi(res, "attrition").earned).toBe(5);
  });
});

describe("KPI 12 — grievances and discipline; POSH never counted or named", () => {
  it("counts closure in 7 working days and documented actions; restricted complaints leave no trace", () => {
    const res = score({
      grievances: [dl("g1", "2026-12-10T19:00:00", "2026-12-09T10:00:00", [], "HrGrievance"), dl("g2", "2026-12-11T19:00:00", null, [], "HrGrievance"), { ...dl("posh1", "2026-12-10T19:00:00", null, [], "HrGrievance"), restricted: true }],
      disciplinaryActions: [{ ref: ref("HrGrievance", "d1"), companyId: C1, at: ist("2026-12-12T10:00:00"), documented: true }],
    });
    expect(part(res, "grievance_discipline")).toMatchObject({ numerator: 2, denominator: 3 });
    expect(JSON.stringify(res)).not.toContain("posh1");
  });
});

describe("whole scorecard: missing data, redistribution, insufficient data, ratings", () => {
  it("rating bands (spec 8.4) at their edges", () => {
    expect(ratingFor(90, DEF)).toBe("EXCEEDS");
    expect(ratingFor(89.9, DEF)).toBe("MEETS");
    expect(ratingFor(75, DEF)).toBe("MEETS");
    expect(ratingFor(74.9, DEF)).toBe("BELOW");
    expect(ratingFor(60, DEF)).toBe("BELOW");
    expect(ratingFor(59.9, DEF)).toBe("UNACCEPTABLE");
  });
  it("unmeasured KPIs' points are spread across the rest", () => {
    // Measured: KPI 1 (20, full), KPI 2 (15, zero), KPI 6 (10, pass), KPI 13 (10, pass), KPI 7 (5, full) = 60 points.
    const facts: ScorecardFacts = {
      positions: positions(20, 0),
      hiresDay90: many(3, (i) => ({ ref: ref("Employee", `h${i}`), companyId: C1, day90At: ist("2026-12-05T23:59:00"), left: true, rating: null, reviewRef: null })),
      statutoryFilings: [{ ...dl("pf", "2026-12-15T23:59:00", "2026-12-14T10:00:00"), hasProof: true }],
      statutoryNotices: [],
      reportSubmissions: [dl("m", "2026-12-05T19:00:00", "2026-12-05T10:00:00")],
      payrollInputs: [dl("in", "2026-12-25T19:00:00", "2026-12-24T10:00:00")],
    };
    const res = score(facts);
    expect(res).toMatchObject({ status: "SCORED", measuredPoints: 60, earnedPoints: 45, score: 75, rating: "MEETS" });
    expect(kpi(res, "positions_sla").effectiveWeight).toBe(33.33);
  });
  it("exactly 60 measurable points is enough; under 60 is 'Insufficient data' with no rating", () => {
    const facts: ScorecardFacts = { positions: positions(1, 0), hiresDay90: [{ ref: ref("Employee", "h"), companyId: C1, day90At: ist("2026-12-05T23:59:00"), left: false, rating: "MEETS", reviewRef: null }], reportSubmissions: [dl("m", "2026-12-05T19:00:00", "2026-12-05T10:00:00")], payrollInputs: [dl("in", "2026-12-25T19:00:00", "2026-12-24T10:00:00")] };
    const low = score(facts); // 20 + 15 + 10 + 5 = 50
    expect(low).toMatchObject({ status: "INSUFFICIENT_DATA", measuredPoints: 50, score: null, rating: null, shadowRating: null, needsManagementReview: false });
    const enough = score({ ...facts, statutoryFilings: [{ ...dl("pf", "2026-12-15T23:59:00", "2026-12-14T10:00:00"), hasProof: true }], statutoryNotices: [] });
    expect(enough).toMatchObject({ status: "SCORED", measuredPoints: 60, score: 100, rating: "EXCEEDS" });
  });
  it("a shadow month is calculated but carries no rating; management sees the indicative one", () => {
    const bad: ScorecardFacts = {
      positions: positions(0, 5),
      statutoryFilings: [{ ...dl("pf", "2026-12-15T23:59:00", null), hasProof: false }],
      statutoryNotices: [],
      reportSubmissions: [dl("m", "2026-12-05T19:00:00", null)],
      payrollInputs: [dl("in", "2026-12-25T19:00:00", null)],
      joinerFiles: [dl("j", "2026-12-08T23:59:00", null)],
      kraClosures: [dl("k", "2026-12-05T19:00:00", null)],
      hiresDay90: [{ ref: ref("Employee", "h"), companyId: C1, day90At: ist("2026-12-05T23:59:00"), left: true, rating: null, reviewRef: null }],
    };
    const res = score(bad, { shadow: true });
    expect(res).toMatchObject({ shadow: true, rating: null, shadowRating: "UNACCEPTABLE", needsManagementReview: false, score: 0 });
    const live = score(bad);
    expect(live).toMatchObject({ rating: "UNACCEPTABLE", needsManagementReview: true });
  });
  it("scores never carry pay, payout or disciplinary consequences (spec 0.3, 8.4)", () => {
    const res = score({ positions: positions(1, 0) });
    expect(res.usePolicy).toBe(SCORE_USE_POLICY);
    const keys = JSON.stringify(Object.keys(res)) + JSON.stringify(Object.keys(res.kpis[0])) + JSON.stringify(Object.keys(res.kpis[0].parts[0]));
    expect(keys).not.toMatch(/pay|bonus|incentive|pip|disciplin|terminat|salary|multiplier/i);
  });
});

describe("integrity findings and disputes", () => {
  const facts = { positions: [dl("p1", "2026-12-10T23:59:00", "2026-12-09T10:00:00"), dl("p2", "2026-12-10T23:59:00", "2026-12-09T10:00:00")] };
  it("only a CONFIRMED flag changes a record's outcome", () => {
    for (const status of ["OPEN", "EXPLAINED", "CORRECTED"] as const) {
      const res = score(facts, { integrityFlags: [{ id: "f1", status, recordIds: ["p1"] }] });
      expect(ids(res, "positions_sla", "all", "met")).toEqual(["p1", "p2"]);
      expect(res.integrityApplied).toEqual([]);
    }
    const res = score(facts, { integrityFlags: [{ id: "f1", status: "CONFIRMED", recordIds: ["p1"] }] });
    expect(ids(res, "positions_sla", "all", "missed")).toEqual(["p1"]);
    expect(res.integrityApplied).toEqual([{ flagId: "f1", recordId: "p1", kpiKey: "positions_sla" }]);
    // The missed record says which finding put it there (A3).
    expect(part(res, "positions_sla").excluded).toMatchObject([{ item: { id: "p1" }, kind: "INTEGRITY_CONFIRMED", stillCounted: true, by: [{ type: "HrIntegrityFlag", id: "f1" }] }]);
  });
  it("an upheld dispute takes the record out and says so; a rejected one changes nothing", () => {
    const up = score(facts, { disputes: [{ id: "d1", recordId: "p2", status: "UPHELD", reason: "Position was cancelled by the client", decidedBy: "user-md" }] });
    expect(part(up, "positions_sla").denominator).toBe(1);
    expect(part(up, "positions_sla").excluded).toMatchObject([{ item: { id: "p2" }, kind: "DISPUTE_UPHELD", confirmedBy: ["user-md"], by: [{ id: "d1" }] }]);
    expect(up.disputesApplied).toEqual([{ disputeId: "d1", recordId: "p2", kpiKey: "positions_sla" }]);
    const rej = score(facts, { disputes: [{ id: "d1", recordId: "p2", status: "REJECTED", reason: "x", decidedBy: "user-md" }] });
    expect(part(rej, "positions_sla").denominator).toBe(2);
  });
});

describe("review D3 (D118): a dispute or flag changes only its own KPI's fact, for the person scored", () => {
  // One requisition, two facts: its join deadline (KPI 1) and its first shortlist (KPI 3a).
  const facts: ScorecardFacts = {
    positions: [dl("r1@join", "2026-12-10T23:59:00", "2026-12-09T10:00:00"), dl("r2@join", "2026-12-10T23:59:00", "2026-12-09T10:00:00")],
    firstShortlists: [dl("r1@shortlist", "2026-12-03T23:59:00", "2026-12-02T10:00:00")],
    offerDecisions: [{ ref: ref("RecOffer", "o1"), companyId: C1, decidedAt: ist("2026-12-05T10:00:00"), success: true }],
  };
  it("a dispute matches its KPI and record: the shared requisition's other fact is untouched", () => {
    const up = score(facts, { disputes: [{ id: "d1", kpiKey: "positions_sla", recordId: "r1@join", status: "UPHELD", reason: "Cancelled by the client", decidedBy: "md" }] });
    expect(part(up, "positions_sla").denominator).toBe(1);
    expect(part(up, "shortlist", "a").denominator).toBe(1);
    expect(ids(up, "shortlist", "a", "met")).toEqual(["r1@shortlist"]);
    // Same record id under another KPI's key: applies nowhere.
    const wrongKpi = score(facts, { disputes: [{ id: "d2", kpiKey: "shortlist", recordId: "r1@join", status: "UPHELD", reason: "Wrong KPI named", decidedBy: "md" }] });
    expect(part(wrongKpi, "positions_sla").denominator).toBe(2);
    expect(wrongKpi.disputesApplied).toEqual([]);
    // A legacy stored dispute without a KPI still applies by record (old snapshots recalculate unchanged).
    const legacy = score(facts, { disputes: [{ id: "d3", recordId: "r1@join", status: "UPHELD", reason: "Legacy", decidedBy: "md" }] });
    expect(part(legacy, "positions_sla").denominator).toBe(1);
  });
  it("a flag applies only to the KPIs its kind is about, matching the fact id or the row id", () => {
    const noProgress = score(facts, { integrityFlags: [{ id: "f1", kind: "RECRUITMENT_NO_PROGRESS", status: "CONFIRMED", recordIds: ["r1"] }] });
    expect(ids(noProgress, "positions_sla", "all", "met")).toEqual(["r1@join", "r2@join"]); // filled on time stays on time
    expect(noProgress.integrityApplied).toEqual([]);
    const undeclared = score(facts, { integrityFlags: [{ id: "f2", kind: "UNDECLARED_LINK", status: "CONFIRMED", recordIds: ["r1", "o1"] }] });
    expect(ids(undeclared, "positions_sla", "all", "met")).toEqual(["r1@join", "r2@join"]);
    expect(undeclared.integrityApplied).toEqual([{ flagId: "f2", recordId: "o1", kpiKey: "offer_conversion" }]);
    const bulk = score(facts, { integrityFlags: [{ id: "f3", kind: "BULK_UPDATE", status: "CONFIRMED", recordIds: ["r1"] }] });
    expect(bulk.integrityApplied.map((x) => `${x.kpiKey}:${x.recordId}`).sort()).toEqual(["positions_sla:r1@join", "shortlist:r1@shortlist"]);
  });
  it("the scope table: kinds that score nothing, unknown and legacy kinds", () => {
    expect(flagAppliesTo("BULK_UPDATE", "statutory")).toBe(true);
    expect(flagAppliesTo("UNDECLARED_LINK", "offer_conversion")).toBe(true);
    expect(flagAppliesTo("UNDECLARED_LINK", "positions_sla")).toBe(false);
    expect(flagAppliesTo("MADE_UP_KIND", "positions_sla")).toBe(false);
    expect(flagAppliesTo(undefined, "positions_sla")).toBe(true); // a legacy stored flag
    for (const k of Object.keys(FLAG_KPI_SCOPE)) expect(flagScoresAnything(k)).toBe(k === "BULK_UPDATE" || k === "UNDECLARED_LINK");
  });
  it("D8: the order of flags and disputes doesn't change the result", () => {
    const flags = [{ id: "f2", kind: "BULK_UPDATE", status: "CONFIRMED" as const, recordIds: ["r2"] }, { id: "f1", kind: "BULK_UPDATE", status: "CONFIRMED" as const, recordIds: ["r1"] }];
    const a = score(facts, { integrityFlags: flags });
    const b = score(facts, { integrityFlags: [...flags].reverse() });
    expect(a).toEqual(b);
    expect(a.integrityApplied.map((x) => x.flagId)[0]).toBe("f1");
  });
});

describe("review D2 (D117): leave before a deadline's clock started doesn't extend it", () => {
  const leave = (id: string, start: string, end: string): TimeExclusion => ({ ref: ref("LeaveRequest", id), kind: "LEAVE", start: ist(start), end: ist(end), reason: "Approved leave", confirmedBy: "mgr" });
  it("reproduced: leave 5–10 Oct does not move a 5 Dec KRA deadline (window from 1 Dec)", () => {
    const f: DeadlineFact = { ...dl("k1", "2026-12-05T23:59:00", "2026-12-10T10:00:00", [leave("lv1", "2026-10-05T00:00:00", "2026-10-11T00:00:00")]), windowStart: ist("2026-12-01T00:00:00") };
    expect(judgeDeadline(f, ASOF).verdict).toBe("MISSED");
    // Without a window (old stored facts) the old behaviour stays, so earlier snapshots recalculate unchanged.
    expect(judgeDeadline({ ...f, windowStart: undefined }, ASOF).verdict).toBe("MET");
  });
  it("leave straddling the window's start counts only from the start", () => {
    const ex = [leave("lv2", "2026-11-28T00:00:00", "2026-12-02T00:00:00")];
    expect(excludedMinutes(ex, ist("2026-12-10T00:00:00"), ist("2026-12-01T00:00:00"))).toBe(24 * 60);
    expect(excludedMinutes(ex, ist("2026-12-10T00:00:00"))).toBe(4 * 24 * 60);
  });
});

describe("review D4 (D119): a requisition on hold is not scored as missed", () => {
  it("an open hold (no end) stops the clock until as-of", () => {
    const hold: TimeExclusion = { ref: ref("RecRequisition", "h1"), kind: "ON_HOLD", start: ist("2026-12-05T00:00:00"), end: null, reason: "On hold", confirmedBy: null };
    const f = dl("h1@join", "2026-12-10T23:59:00", null, [hold]);
    expect(judgeDeadline(f, ist("2026-12-20T00:00:00")).verdict).toBe("NOT_YET_DUE");
  });
});

describe("review A4: a viewer holding some of the covered companies", () => {
  it("keeps only their companies' facts (and company-less ones)", () => {
    const f: ScorecardFacts = { positions: [{ ...dl("a", "2026-12-10T23:59:00", null), companyId: "co-1" }, { ...dl("b", "2026-12-10T23:59:00", null), companyId: "co-2" }, { ...dl("c", "2026-12-10T23:59:00", null), companyId: null }] };
    expect(factsForCompanies(f, ["co-1"]).positions!.map((x) => x.ref.id)).toEqual(["a", "c"]);
  });
});

describe("AC 12 — a full month recalculated by hand", () => {
  const hc = (n: number, p: string) => many(n, (i) => ({ ref: ref("Employee", `${p}${i}`), companyId: C1 }));
  const day90 = (id: string, rating: "MEETS" | "EXCEEDS" | "BELOW" | null, left = false) => ({ ref: ref("Employee", id), companyId: C1, day90At: ist("2026-12-12T23:59:00"), left, rating, reviewRef: rating ? ref("HrHireReview", `rv-${id}`) : null });
  const out = (id: string, at: string, success: boolean) => ({ ref: ref("RecOffer", id), companyId: C1, decidedAt: ist(at), success });
  const facts: ScorecardFacts = {
    // K1: 7 on time, p8 late but rescued by 3 days of management delay, p9 late, p10 not joined → 8/10 = 80% → half = 10.
    positions: [
      ...many(7, (i) => dl(`p${i + 1}`, "2026-12-10T23:59:00", "2026-12-09T10:00:00")),
      dl("p8", "2026-12-10T23:59:00", "2026-12-12T23:59:00", [mgmt("clk8", "2026-12-01T00:00:00", "2026-12-04T00:00:00")]),
      dl("p9", "2026-12-10T23:59:00", "2026-12-15T10:00:00"),
      dl("p10", "2026-12-10T23:59:00", null),
    ],
    // K2: 2 of 4 (h5 awaiting review, left out) = 50% → 0.
    hiresDay90: [day90("h1", "MEETS"), day90("h2", "EXCEEDS"), day90("h3", "BELOW"), day90("h4", "MEETS", true), day90("h5", null)],
    // K3: (a) 2/2 → 2.5; (b) 9 interviews ÷ 2 offers = 4.5 → half 1.25 → 3.75.
    firstShortlists: [dl("s1", "2026-12-03T23:59:00", "2026-12-02T10:00:00"), dl("s2", "2026-12-06T23:59:00", "2026-12-06T10:00:00")],
    interviewsHeld: many(9, (i) => count(`int${i}`, "2026-12-10T10:00:00")),
    offersReleased: [count("off1", "2026-12-11T10:00:00"), count("off2", "2026-12-12T10:00:00")],
    // K4: (a) 4/5 = 80% → full; (b) no source → (a) carries 5.
    offerDecisions: [out("oa", "2026-12-02T10:00:00", true), out("ob", "2026-12-03T10:00:00", true), out("oc", "2026-12-04T10:00:00", true), out("od", "2026-12-05T10:00:00", true), out("oe", "2026-12-06T10:00:00", false)],
    // K5: no source (not measured).
    // K6: two filings on time with proof, no notices → 10.
    statutoryFilings: [{ ...dl("pf", "2026-12-15T23:59:00", "2026-12-14T10:00:00"), hasProof: true }, { ...dl("esi", "2026-12-15T23:59:00", "2026-12-15T10:00:00"), hasProof: true }],
    statutoryNotices: [],
    // K7: (a) 1/1 → 2.5; (b) 1 correction → half 1.25 → 3.75.
    payrollInputs: [dl("in1", "2026-12-25T19:00:00", "2026-12-24T10:00:00")],
    payrollRuns: [count("run1", "2026-12-28T10:00:00")],
    payrollCorrections: [count("cor1", "2026-12-29T10:00:00")],
    // K8: 2/3 = 66.7% → 0.
    joinerFiles: [dl("jf1", "2026-12-08T23:59:00", "2026-12-07T10:00:00"), dl("jf2", "2026-12-09T23:59:00", "2026-12-09T10:00:00"), dl("jf3", "2026-12-10T23:59:00", null)],
    // K9: 9/10 = 90% → half 2.5.
    kraClosures: [...many(9, (i) => dl(`kra${i}`, "2026-12-05T19:00:00", "2026-12-04T10:00:00")), dl("kra9", "2026-12-05T19:00:00", null)],
    // K10: induction done, r30 documented in month, r60 not → 2/3 → 0.
    inductions: [dl("ind1", "2026-12-01T23:59:00", "2026-12-01T12:00:00")],
    probationReviews: [dl("r30", "2026-12-10T23:59:00", "2026-12-12T10:00:00"), dl("r60", "2026-12-20T23:59:00", null)],
    // K11: (a) 2 ÷ 50 = 4% → full 2.5; (b) 1/2 → 0 → 2.5.
    headcountOpening: hc(50, "o"),
    headcountClosing: hc(50, "c"),
    exits: [
      { ref: ref("Employee", "x1"), companyId: C1, exitAt: ist("2026-12-10T18:00:00"), voluntary: true, exitInterview: ref("ExitInterview", "xi1") },
      { ref: ref("Employee", "x2"), companyId: C1, exitAt: ist("2026-12-11T18:00:00"), voluntary: true, exitInterview: null },
    ],
    // K12: no source (not measured).
    // K13: all on time → 10.
    reportSubmissions: [
      ...["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].map((d) => dl(`wk${d}`, `${d}T10:00:00`, `${d}T09:00:00`)),
      dl("monthly", "2026-12-05T19:00:00", "2026-12-05T17:00:00"),
    ],
  };
  const expected: Record<KpiKey, number | null> = {
    positions_sla: 10,
    quality_of_hire: 0,
    shortlist: 3.75,
    offer_conversion: 5,
    bench_launch: null,
    statutory: 10,
    payroll_inputs: 3.75,
    documentation: 0,
    kra_closure: 2.5,
    onboarding_reviews: 0,
    attrition: 2.5,
    grievance_discipline: null,
    reporting: 10,
  };

  it("matches the hand calculation: half points, pass/fail, excluded delay, missing data", () => {
    const res = score(facts);
    for (const k of KPI_KEYS) expect([k, kpi(res, k).earned]).toEqual([k, expected[k]]);
    // 100 − 5 (KPI 5) − 5 (KPI 12) = 90 measurable; 47.5 earned; 47.5 ÷ 90 = 52.78 → 52.8.
    expect(res).toMatchObject({ measuredPoints: 90, earnedPoints: 47.5, score: 52.8, rating: "UNACCEPTABLE", needsManagementReview: true });
    expect(part(res, "positions_sla").excluded).toMatchObject([{ item: { id: "p8" }, by: [{ id: "clk8" }], minutes: 2880 }]);
  });

  it("every source record id is reachable from the result (spec 10.5)", () => {
    const res = score(facts);
    const shown = new Set<string>();
    for (const k of res.kpis) for (const p of k.parts) {
      for (const gr of p.groups) for (const r of gr.refs) shown.add(r.id);
      for (const e of p.excluded) [e.item, ...e.by].forEach((r) => shown.add(r.id));
    }
    const all = (Object.values(facts) as { ref: Ref; exitInterview?: Ref | null }[][]).flat().flatMap((f) => [f.ref.id, ...(f.exitInterview ? [f.exitInterview.id] : [])]);
    for (const id of all) expect([id, shown.has(id)]).toEqual([id, true]);
  });

  it("recalculation from the stored inputs gives the same result; a changed record is detected", () => {
    const stored = score(facts);
    const again = score(JSON.parse(JSON.stringify(facts), (_k, v) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v) : v)));
    expect(recalculationDifferences(stored, again)).toEqual([]);
    const changed = score({ ...facts, joinerFiles: facts.joinerFiles!.map((f) => (f.ref.id === "jf3" ? { ...f, doneAt: ist("2026-12-10T10:00:00") } : f)) });
    expect(recalculationDifferences(stored, changed).join("\n")).toMatch(/KPI 8 earned/);
  });

  it("per-company breakdown scores each company on its own records", () => {
    const two: ScorecardFacts = { ...facts, positions: [...facts.positions!, { ...dl("q1", "2026-12-10T23:59:00", null), companyId: "co-2" }] };
    const { overall, byCompany } = scoreWithBreakdown(two, "2026-12", DEF, { asOf: ASOF });
    expect(part(overall, "positions_sla").denominator).toBe(11);
    expect(byCompany.map((r) => r.companyId)).toEqual(["co-1", "co-2"]);
    expect(part(byCompany[0], "positions_sla").denominator).toBe(10);
    expect(part(byCompany[1], "positions_sla")).toMatchObject({ denominator: 1, band: "ZERO" });
    expect(byCompany[1].status).toBe("INSUFFICIENT_DATA");
    expect(factsForCompany(two, "co-2").positions!.map((p) => p.ref.id)).toEqual(["q1"]);
  });
});

describe("operating-discipline indicators (spec 8.2): shown, zero points", () => {
  const facts = {
    tasks: [
      // Due date already moved by an approved extension: judged against the current deadline.
      dl("t1", "2026-12-20T19:00:00", "2026-12-19T10:00:00", [], "HrTask"),
      dl("t2", "2026-12-10T19:00:00", "2026-12-12T10:00:00", [], "HrTask"),
      // Leave over the deadline, then done the next day: on time.
      dl("t3", "2026-12-15T19:00:00", "2026-12-17T11:00:00", [{ ref: ref("LeaveRequest", "lv"), kind: "LEAVE" as const, start: ist("2026-12-15T00:00:00"), end: ist("2026-12-17T00:00:00"), reason: "Approved leave", confirmedBy: "mgr" }], "HrTask"),
    ],
    checklist: [
      { ref: ref("HrChecklistInstance", "c1"), companyId: C1, periodEndsAt: ist("2026-12-02T00:00:00"), status: "DONE" as const },
      { ref: ref("HrChecklistInstance", "c2"), companyId: C1, periodEndsAt: ist("2026-12-03T00:00:00"), status: "AUTO_DONE" as const },
      { ref: ref("HrChecklistInstance", "c3"), companyId: C1, periodEndsAt: ist("2026-12-04T00:00:00"), status: "LATE_DONE" as const },
      { ref: ref("HrChecklistInstance", "c4"), companyId: C1, periodEndsAt: ist("2026-12-05T00:00:00"), status: "MISSED" as const },
      { ref: ref("HrChecklistInstance", "c5"), companyId: C1, periodEndsAt: ist("2026-12-01T00:00:00"), status: "MISSED" as const }, // November's
    ],
    crm: [{ ref: ref("HrTask", "t9"), companyId: C1, fresh: true }, { ref: ref("RecRequisition", "rq"), companyId: C1, fresh: false }],
    eod: [dl("eod1", "2026-12-01T19:00:00", "2026-12-01T18:50:00", [], "HrEodReport"), dl("eod2", "2026-12-02T19:00:00", null, [], "HrEodReport")],
    extensions: [
      { task: ref("HrTask", "t2"), companyId: C1, extensions: [ref("HrTaskExtension", "e1"), ref("HrTaskExtension", "e2")], lastAt: ist("2026-12-05T10:00:00") },
      { task: ref("HrTask", "t1"), companyId: C1, extensions: [ref("HrTaskExtension", "e3")], lastAt: ist("2026-12-06T10:00:00") },
    ],
  };
  it("values, record ids, attention and zero points", () => {
    const ind = disciplineIndicators(facts, "2026-12", ASOF);
    const by = Object.fromEntries(ind.map((i) => [i.key, i]));
    expect(ind.every((i) => i.points === 0)).toBe(true);
    expect(by.on_time_tasks).toMatchObject({ numerator: 2, denominator: 3, value: 66.7, needsAttention: true });
    expect(by.on_time_tasks.groups[0].refs.map((r) => r.id)).toEqual(["t1", "t3"]);
    expect(by.on_time_tasks.excluded).toMatchObject([{ item: { id: "t3" }, kind: "LEAVE", confirmedBy: ["mgr"] }]);
    expect(by.checklist).toMatchObject({ numerator: 2, denominator: 4, value: 50 });
    expect(by.crm).toMatchObject({ value: 50, needsAttention: true });
    expect(by.eod.groups[1].refs.map((r) => r.id)).toEqual(["eod2"]);
    expect(by.repeated_extensions).toMatchObject({ value: 1, needsAttention: true });
    expect(by.repeated_extensions.groups[1].refs.map((r) => r.id)).toEqual(["e1", "e2"]);
  });
  it("thresholds are config", () => {
    const ind = disciplineIndicators(facts, "2026-12", ASOF, { ...INDICATOR_DEFAULTS, on_time_tasks: { attentionBelow: 50 }, repeated_extensions: { minExtensions: 3, attentionAbove: 0 } });
    expect(ind.find((i) => i.key === "on_time_tasks")!.needsAttention).toBe(false);
    expect(ind.find((i) => i.key === "repeated_extensions")!.value).toBe(0);
  });
  it("trend against the last month with a value", () => {
    expect(trendOf(80, [70, null])).toEqual({ trend: "UP", delta: 10 });
    expect(trendOf(60, [70])).toEqual({ trend: "DOWN", delta: -10 });
    expect(trendOf(70.5, [70])).toEqual({ trend: "FLAT", delta: 0.5 });
    expect(trendOf(70, [])).toEqual({ trend: "NEW", delta: null });
  });
});

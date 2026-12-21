import { describe, expect, it } from "vitest";
import {
  FULL_FORM,
  KPI10_MILESTONES,
  NEW_HIRE_FORM,
  REVIEW_MILESTONES,
  SHORT_FORM,
  analyseQualityOfHire,
  checkAnswers,
  checkReviewAnswers,
  day90Fact,
  kpi10Facts,
  qualityMeasures,
  ratingInContext,
  reviewSchedule,
  reviewsToCreate,
  systemFields,
  type HireOutcome,
  type NewHireFeedback,
} from "./quality-of-hire";
import { DEFAULT_SCORECARD, scoreScorecard, type Ref } from "./scorecard";

const ist = (s: string) => new Date(`${s}+05:30`);
const ref = (type: string, id: string): Ref => ({ type, id });
const JOINED = ist("2026-09-01T10:00:00");

describe("AC 11 — reviews scheduled at all six milestones", () => {
  it("7, 15, 30, 60, 90 and 180 days after joining, owned by the reporting manager, due 23:59 IST", () => {
    const { scheduled, skipped } = reviewSchedule({ employeeId: "e1", joinedAt: JOINED, reportingManagerEmployeeId: "mgr" });
    expect(skipped).toEqual([]);
    expect(scheduled.map((r) => r.milestoneDay)).toEqual([...REVIEW_MILESTONES]);
    expect(scheduled.map((r) => r.dueDayKey)).toEqual(["2026-09-08", "2026-09-16", "2026-10-01", "2026-10-31", "2026-11-30", "2027-02-28"]);
    expect(scheduled[0].dueAt).toEqual(ist("2026-09-08T23:59:00"));
    expect(scheduled.every((r) => r.ownerEmployeeId === "mgr" && r.ownerFallback === null)).toBe(true);
    expect(scheduled.map((r) => r.form)).toEqual(["SHORT", "SHORT", "FULL", "FULL", "FULL", "FULL"]);
    expect(scheduled.filter((r) => r.asksNewHire).map((r) => r.milestoneDay)).toEqual([30, 90]);
    expect(new Set(scheduled.map((r) => r.dedupeKey)).size).toBe(6);
  });
  it("a joining date stored as UTC midnight is the same IST day", () => {
    const { scheduled } = reviewSchedule({ employeeId: "e1", joinedAt: new Date("2026-09-01T00:00:00Z"), reportingManagerEmployeeId: "mgr" });
    expect(scheduled[0].dueDayKey).toBe("2026-09-08");
  });
  it("no reporting manager → management owns the reviews", () => {
    const { scheduled } = reviewSchedule({ employeeId: "e1", joinedAt: JOINED, reportingManagerEmployeeId: null });
    expect(scheduled.every((r) => r.ownerEmployeeId === null && r.ownerFallback === "MANAGEMENT")).toBe(true);
  });
  it("nothing after the person left; nothing already past when reviews were switched on", () => {
    const left = reviewSchedule({ employeeId: "e1", joinedAt: JOINED, reportingManagerEmployeeId: "mgr", exitAt: ist("2026-10-20T18:00:00") });
    expect(left.scheduled.map((r) => r.milestoneDay)).toEqual([7, 15, 30]);
    expect(left.skipped.map((s) => [s.milestoneDay, s.reason])).toEqual([[60, "LEFT_BEFORE"], [90, "LEFT_BEFORE"], [180, "LEFT_BEFORE"]]);
    const late = reviewSchedule({ employeeId: "e1", joinedAt: JOINED, reportingManagerEmployeeId: "mgr", notBefore: ist("2026-11-01T00:00:00") });
    expect(late.scheduled.map((r) => r.milestoneDay)).toEqual([90, 180]);
    expect(late.skipped.every((s) => s.reason === "BEFORE_SCHEDULE_START")).toBe(true);
  });
  it("a second run creates nothing", () => {
    const { scheduled } = reviewSchedule({ employeeId: "e1", joinedAt: JOINED, reportingManagerEmployeeId: "mgr" });
    expect(reviewsToCreate(scheduled, []).length).toBe(6);
    expect(reviewsToCreate(scheduled, [7, 15]).map((r) => r.milestoneDay)).toEqual([30, 60, 90, 180]);
    expect(reviewsToCreate(scheduled, [...REVIEW_MILESTONES])).toEqual([]);
  });
});

describe("forms", () => {
  const full = { jobKnowledge: 4, productivity: 3, qualityOfWork: 4, behaviour: 5, reliability: 4, targets: 3, probation: "ON_TRACK", overall: "MEETS" };
  it("short form at 7/15 is a few quick ratings; full form from 30 has the spec's fields", () => {
    expect(SHORT_FORM.filter((f) => f.kind === "RATING").length).toBeLessThanOrEqual(3);
    expect(FULL_FORM.map((f) => f.key)).toEqual(["jobKnowledge", "productivity", "attendance", "qualityOfWork", "behaviour", "reliability", "targets", "trainingNeeds", "probation", "retention", "overall"]);
    expect(checkReviewAnswers(7, { behaviour: 4, reliability: 4, settling: 3 })).toBeNull();
    expect(checkReviewAnswers(30, full)).toBeNull();
  });
  it("attendance and retention come from system data and can't be typed in", () => {
    expect(checkReviewAnswers(30, { ...full, attendance: 100 })).toMatch(/filled from system data/);
    expect(checkReviewAnswers(7, { behaviour: 4, reliability: 4, settling: 3, retention: "EMPLOYED" })).toMatch(/system data/);
  });
  it("refuses missing, out-of-range, unknown and early probation decisions", () => {
    expect(checkReviewAnswers(30, { ...full, overall: undefined })).toMatch(/Overall is required/);
    expect(checkReviewAnswers(30, { ...full, productivity: 6 })).toMatch(/1 to 5/);
    expect(checkReviewAnswers(30, { ...full, productivity: 2.5 })).toMatch(/1 to 5/);
    expect(checkReviewAnswers(30, { ...full, salary: 1 })).toMatch(/Unknown field/);
    expect(checkReviewAnswers(30, { ...full, overall: "GREAT" })).toMatch(/choose one/);
    expect(checkReviewAnswers(30, { ...full, probation: "CONFIRM" })).toMatch(/from day 90/);
    expect(checkReviewAnswers(90, { ...full, probation: "CONFIRM" })).toBeNull();
  });
  it("the new employee's own form", () => {
    expect(checkAnswers(NEW_HIRE_FORM, { onboardingQuality: 4, managementSupport: 2, roleClarity: 5 })).toBeNull();
    expect(checkAnswers(NEW_HIRE_FORM, { onboardingQuality: 4, managementSupport: 2 })).toMatch(/required/);
  });
});

describe("system-filled fields keep their records", () => {
  it("attendance % leaves out leave, holidays and weekly offs; retention from the employee record", () => {
    const days = [
      ...Array.from({ length: 8 }, (_, i) => ({ ref: ref("AttendanceRecord", `p${i}`), status: "PRESENT" as const })),
      { ref: ref("AttendanceRecord", "w1"), status: "WFH" as const },
      { ref: ref("AttendanceRecord", "h1"), status: "HALF_DAY" as const },
      { ref: ref("AttendanceRecord", "a1"), status: "ABSENT" as const },
      { ref: ref("AttendanceRecord", "l1"), status: "ON_LEAVE" as const },
      { ref: ref("AttendanceRecord", "s1"), status: "WEEKEND" as const },
    ];
    const s = systemFields({ employee: ref("Employee", "e1"), days, exitAt: null, at: ist("2026-10-01T23:59:00") });
    expect(s.attendance.value).toBe(86.4); // 9.5 of 11
    expect(s.attendance.groups.find((g) => g.key === "absent")!.refs.map((r) => r.id)).toEqual(["a1"]);
    expect(s.attendance.groups.find((g) => g.key === "excluded")!.refs.map((r) => r.id)).toEqual(["l1", "s1"]);
    expect(s.retention).toEqual({ value: "EMPLOYED", ref: ref("Employee", "e1"), exitAt: null });
    expect(systemFields({ employee: ref("Employee", "e1"), days: [], exitAt: ist("2026-09-20T18:00:00"), at: ist("2026-10-01T23:59:00") }).retention.value).toBe("LEFT");
  });
});

describe("the hire's rating beside the new employee's view", () => {
  const fb = (support: number): NewHireFeedback => ({ ref: ref("HrNewHireFeedback", "f1"), milestoneDay: 30, onboardingQuality: 4, managementSupport: support, roleClarity: 4 });
  it("a poor rating with low support or onboarding gets a neutral context note", () => {
    const r = ratingInContext({ ref: ref("HrHireReview", "r90"), overall: "BELOW" }, [fb(1)]);
    expect(r.lowAreas).toEqual(["management support"]);
    expect(r.note).toMatch(/may not be down to recruitment/);
    expect(r.feedbackRefs.map((x) => x.id)).toEqual(["f1"]);
  });
  it("no note when the rating is fine or the feedback is fine", () => {
    expect(ratingInContext({ ref: ref("HrHireReview", "r90"), overall: "MEETS" }, [fb(1)]).note).toBeNull();
    expect(ratingInContext({ ref: ref("HrHireReview", "r90"), overall: "BELOW" }, [fb(4)]).note).toBeNull();
  });
});

describe("facts for the scorecard", () => {
  it("KPI 10 counts only the day 30, 60 and 90 reviews", () => {
    expect([...KPI10_MILESTONES]).toEqual([30, 60, 90]);
    const rows = REVIEW_MILESTONES.map((d) => ({ ref: ref("HrHireReview", `r${d}`), employeeId: "e1", companyId: "co", milestoneDay: d, dueAt: ist("2026-12-10T23:59:00"), submittedAt: null }));
    expect(kpi10Facts(rows).map((f) => f.ref.id)).toEqual(["r30", "r60", "r90"]);
  });
  it("review D1 (D116): a review due on or after the leaving day, or for a deleted record, is left out as 'Left before day N'", () => {
    const due = ist("2026-12-10T23:59:00");
    const row = (id: string, extra: object) => ({ ref: ref("HrHireReview", id), employeeId: id, companyId: "co", milestoneDay: 60, dueAt: due, submittedAt: null, ...extra });
    const facts = kpi10Facts([
      row("stayed", {}),
      row("left-before", { employeeExitAt: ist("2026-12-01T18:00:00") }),
      row("left-on-day", { employeeExitAt: due }),
      row("left-after", { employeeExitAt: ist("2026-12-20T18:00:00") }),
      row("deleted", { employeeDeleted: true }),
    ]);
    expect(facts.filter((f) => f.omit).map((f) => f.ref.id)).toEqual(["left-before", "left-on-day", "deleted"]);
    expect(facts[1].omit).toEqual({ kind: "LEFT", reason: "Left before day 60" });
    const res = scoreScorecard({ probationReviews: facts, inductions: [] }, "2026-12", DEFAULT_SCORECARD, { asOf: ist("2027-01-01T06:00:00") });
    const part = res.kpis.find((k) => k.key === "onboarding_reviews")!.parts[0];
    expect(part.denominator).toBe(2); // "stayed" and "left-after": both still owed, both missed
    expect(part.excluded.filter((e) => e.kind === "LEFT").map((e) => e.item.id)).toEqual(["left-before", "left-on-day", "deleted"]);
  });
  it("KPI 2: a rating counts only once submitted; leaving before day 90 is recorded", () => {
    const joined = ist("2026-09-12T10:00:00");
    const f = day90Fact({ employee: ref("Employee", "e1"), companyId: "co", joinedAt: joined, exitAt: null, review90: { ref: ref("HrHireReview", "r90"), overall: "MEETS", submittedAt: ist("2026-12-11T10:00:00") } });
    expect(f).toMatchObject({ day90At: ist("2026-12-11T23:59:00"), left: false, rating: "MEETS", reviewRef: { id: "r90" } });
    expect(day90Fact({ employee: ref("Employee", "e1"), companyId: "co", joinedAt: joined, exitAt: null, review90: { ref: ref("HrHireReview", "r90"), overall: "MEETS", submittedAt: null } }).rating).toBeNull();
    expect(day90Fact({ employee: ref("Employee", "e1"), companyId: "co", joinedAt: joined, exitAt: ist("2026-11-01T18:00:00"), review90: null }).left).toBe(true);
    // And it flows into KPI 2.
    const res = scoreScorecard({ hiresDay90: [f] }, "2026-12", DEFAULT_SCORECARD, { asOf: ist("2027-01-01T06:00:00") });
    expect(res.kpis[1].parts[0].groups[0].refs.map((r) => r.id)).toEqual(["e1"]);
  });
});

describe("analysis by recruiter, department, source and role", () => {
  const AS_OF = ist("2027-01-01T06:00:00");
  let n = 0;
  const hire = (p: Partial<HireOutcome> & { overall?: "MEETS" | "BELOW" | null; leftAt?: string }): HireOutcome => {
    n++;
    return {
      employee: ref("Employee", `e${n}`),
      companyId: "co",
      recruiterUserId: "rec-a",
      departmentId: "dep-1",
      source: "Referral",
      role: "Steward",
      joinedAt: ist("2026-08-01T10:00:00"),
      exitAt: p.leftAt ? ist(p.leftAt) : null,
      voluntaryExit: p.leftAt ? true : null,
      review90: p.overall === undefined ? { ref: ref("HrHireReview", `r${n}`), overall: "MEETS", submittedAt: ist("2026-10-30T10:00:00") } : p.overall === null ? null : { ref: ref("HrHireReview", `r${n}`), overall: p.overall, submittedAt: ist("2026-10-30T10:00:00") },
      probation: null,
      feedback: [],
      ...p,
    };
  };
  it("measures carry the ids they counted", () => {
    const hires = [hire({}), hire({ overall: "BELOW" }), hire({ leftAt: "2026-09-15T18:00:00" }), hire({ overall: null }), hire({ joinedAt: ist("2026-12-01T10:00:00") })];
    const m = Object.fromEntries(qualityMeasures(hires, AS_OF).map((x) => [x.key, x]));
    expect(m.meets90).toMatchObject({ numerator: 1, denominator: 3, value: 33.3 });
    expect(m.meets90.groups.find((g) => g.key === "met")!.refs.map((r) => r.id)).toEqual([hires[0].employee.id]);
    expect(m.meets90.groups.find((g) => g.key === "pending")!.refs.map((r) => r.id)).toEqual([hires[3].employee.id, hires[4].employee.id]);
    expect(m.retained90).toMatchObject({ numerator: 3, denominator: 4 });
    expect(m.earlyAttritionVoluntary).toMatchObject({ numerator: 1, denominator: 4 });
  });
  it("ranks only groups with at least 5 hires at day 90; shows the rest with their sample size", () => {
    const a = Array.from({ length: 5 }, (_, i) => hire({ recruiterUserId: "rec-a", overall: i < 4 ? "MEETS" : "BELOW" })); // 80%
    const b = Array.from({ length: 6 }, () => hire({ recruiterUserId: "rec-b" })); // 100%
    const c = Array.from({ length: 4 }, () => hire({ recruiterUserId: "rec-c" })); // 100% but only 4
    const none = [hire({ recruiterUserId: null })];
    const res = analyseQualityOfHire([...a, ...b, ...c, ...none], "recruiter", AS_OF);
    expect(res.groups.map((g) => [g.key, g.sample, g.rank])).toEqual([
      ["rec-b", 6, 1],
      ["rec-a", 5, 2],
      ["rec-c", 4, null],
      ["__none", 1, null],
    ]);
    expect(res.groups[2].note).toMatch(/Fewer than 5 hires/);
    expect(res.groups[3].label).toBe("Not recorded");
  });
  it("ties share a rank; the minimum is configurable; source groups ignore case", () => {
    const hires = [...Array.from({ length: 2 }, () => hire({ source: "LinkedIn" })), ...Array.from({ length: 2 }, () => hire({ source: "linkedin " })), ...Array.from({ length: 4 }, () => hire({ source: "Referral" }))];
    const res = analyseQualityOfHire(hires, "source", AS_OF, 4);
    expect(res.groups.map((g) => [g.key, g.sample, g.rank])).toEqual([
      ["linkedin", 4, 1],
      ["referral", 4, 1],
    ]);
  });
});

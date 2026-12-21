import { describe, expect, it } from "vitest";
import { canSeeGrievances, canSeePosh, hireReviewAccess, integrityAccess, scorecardAccess, type Viewer } from "./access";
import { readStoredInputs, reviveDates, toStored } from "./scorecard-io";
import { DEFAULT_SCORECARD, recalculationDifferences, scoreScorecard, type ScorecardFacts } from "./scorecard";

const ist = (s: string) => new Date(`${s}+05:30`);

describe("stored scorecard inputs", () => {
  it("round-trips facts through JSON with their dates, so a recalculation matches (AC 12)", () => {
    const facts: ScorecardFacts = {
      positions: [{ ref: { type: "RecRequisition", id: "r1" }, companyId: "c1", dueAt: ist("2026-11-20T23:59:00"), doneAt: ist("2026-11-22T10:00:00"), timeExclusions: [{ ref: { type: "RecManagementClock", id: "k1" }, kind: "MANAGEMENT_DELAY", start: ist("2026-11-10T10:00:00"), end: ist("2026-11-13T10:00:00"), reason: "Interview slot", confirmedBy: null }] }],
      statutoryFilings: [{ ref: { type: "HrStatutoryFiling", id: "f1" }, companyId: "c1", dueAt: ist("2026-11-15T23:59:00"), doneAt: ist("2026-11-14T10:00:00"), hasProof: true }],
      reportSubmissions: [{ ref: { type: "HrChecklistInstance", id: "i1" }, companyId: "c1", dueAt: ist("2026-11-05T19:00:00"), doneAt: null }],
    };
    const opts = { asOf: ist("2026-12-03T06:00:00") };
    const a = scoreScorecard(facts, "2026-11", DEFAULT_SCORECARD, opts);
    const stored = readStoredInputs(toStored({ facts, integrityFlags: [], disputes: [], shadow: false, companies: ["c1"], asOf: opts.asOf.toISOString() }));
    expect(stored.facts.positions![0].dueAt).toBeInstanceOf(Date);
    expect(stored.facts.positions![0].timeExclusions![0].end).toBeInstanceOf(Date);
    const b = scoreScorecard(stored.facts, "2026-11", DEFAULT_SCORECARD, { asOf: new Date(stored.asOf) });
    expect(recalculationDifferences(toStored(a) as typeof a, b)).toEqual([]);
  });
  it("leaves non-date strings alone", () => {
    expect(reviveDates<{ label: string; at: unknown }>({ label: "2026-11-05T19:00:00.000Z", at: "not a date" })).toEqual({ label: "2026-11-05T19:00:00.000Z", at: "not a date" });
  });
});

const viewer = (p: Partial<Viewer>): Viewer => ({ userId: "u", employeeId: null, grants: [], isSuperAdmin: false, bootstrapOpen: false, managedEmployeeIds: new Set(), ...p });

describe("Phase 5 access", () => {
  const sc = { subjectEmployeeId: "e-hr", subjectUserId: "u-hr", legalEntityId: "c1" };
  it("the scorecard: the person, their manager, management and auditors; management never on their own", () => {
    expect(scorecardAccess(viewer({ userId: "u-hr", employeeId: "e-hr" }), sc)).toMatchObject({ canView: true, isSubject: true, isManagement: false, canSeeShadowRating: false });
    expect(scorecardAccess(viewer({ userId: "u-hr", employeeId: "e-hr", grants: [{ role: "MANAGEMENT", legalEntityId: null, departmentId: null, location: null }] }), sc).isManagement).toBe(false);
    expect(scorecardAccess(viewer({ userId: "md", grants: [{ role: "MANAGEMENT", legalEntityId: "c1", departmentId: null, location: null }] }), sc)).toMatchObject({ canView: true, isManagement: true, canSeeShadowRating: true });
    expect(scorecardAccess(viewer({ userId: "md2", grants: [{ role: "MANAGEMENT", legalEntityId: "c2", departmentId: null, location: null }] }), sc).canView).toBe(false);
    expect(scorecardAccess(viewer({ userId: "aud", grants: [{ role: "AUDITOR", legalEntityId: null, departmentId: null, location: null }] }), sc)).toMatchObject({ canView: true, isManagement: false });
    expect(scorecardAccess(viewer({ userId: "boss", employeeId: "e-boss", managedEmployeeIds: new Set(["e-hr"]) }), sc)).toMatchObject({ canView: true, isManagement: false });
    for (const role of ["HR_EXECUTIVE", "RECRUITER", "VERIFIER", "DEPARTMENT_HEAD", "POSH_COMMITTEE", "HR_HEAD"] as const) {
      expect(scorecardAccess(viewer({ userId: `x-${role}`, grants: [{ role, legalEntityId: null, departmentId: null, location: null }] }), sc).canView).toBe(false);
    }
  });
  it("integrity flags: the person concerned sees and explains but never reviews", () => {
    const f = { subjectUserId: "u-hr", legalEntityId: "c1" };
    const mgmtSubject = viewer({ userId: "u-hr", grants: [{ role: "MANAGEMENT", legalEntityId: null, departmentId: null, location: null }] });
    expect(integrityAccess(mgmtSubject, f)).toEqual({ canView: true, isSubject: true, canReview: false });
    expect(integrityAccess(viewer({ userId: "md", grants: [{ role: "CEO", legalEntityId: "c1", departmentId: null, location: null }] }), f).canReview).toBe(true);
    expect(integrityAccess(viewer({ userId: "aud", grants: [{ role: "AUDITOR", legalEntityId: "c1", departmentId: null, location: null }] }), f)).toEqual({ canView: true, isSubject: false, canReview: false });
    expect(integrityAccess(viewer({ userId: "hrh", grants: [{ role: "HR_HEAD", legalEntityId: null, departmentId: null, location: null }] }), f).canView).toBe(false);
  });
  it("grievances need their own permission; POSH only the committee", () => {
    const hrh = viewer({ grants: [{ role: "HR_HEAD", legalEntityId: "c1", departmentId: null, location: null }] });
    expect(canSeeGrievances(hrh, "c1")).toBe(true);
    expect(canSeePosh(hrh, "c1")).toBe(false);
    expect(canSeeGrievances(viewer({ grants: [{ role: "HR_EXECUTIVE", legalEntityId: "c1", departmentId: null, location: null }] }), "c1")).toBe(false);
    expect(canSeePosh(viewer({ grants: [{ role: "POSH_COMMITTEE", legalEntityId: "c1", departmentId: null, location: null }] }), "c1")).toBe(true);
    expect(canSeePosh(viewer({ grants: [{ role: "CEO", legalEntityId: null, departmentId: null, location: null }] }), "c1")).toBe(false);
  });
  it("reviews: the reporting manager submits (management when none); the new employee never sees their own", () => {
    const r = { employeeId: "e-new", ownerEmployeeId: "e-mgr", legalEntityId: "c1" };
    expect(hireReviewAccess(viewer({ employeeId: "e-mgr" }), r)).toMatchObject({ canView: true, canSubmit: true, canSeeFeedbackComment: false });
    expect(hireReviewAccess(viewer({ employeeId: "e-new" }), r)).toMatchObject({ canView: false, canSubmit: false });
    const md = viewer({ employeeId: "e-md", grants: [{ role: "MANAGEMENT", legalEntityId: "c1", departmentId: null, location: null }] });
    expect(hireReviewAccess(md, r)).toMatchObject({ canView: true, canSubmit: false, canSeeFeedbackComment: true });
    expect(hireReviewAccess(md, { ...r, ownerEmployeeId: null }).canSubmit).toBe(true);
  });
});

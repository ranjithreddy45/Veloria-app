// HR-ops Phase 5 review fixes (D116–D135) and the Phase 7 security items
// (S-2, S-4, S-6, S-7), pure parts. The scoring-engine parts (D2, D3, D4, D8)
// are in scorecard.test.ts; D1 in quality-of-hire.test.ts. Synthetic data only.
import { describe, expect, it } from "vitest";
import {
  canConfirmHrRecord,
  canDecideProbation,
  canRaiseRequisition,
  canSeeGrievanceRow,
  departmentScopedRecruitCompanies,
  integrityAccess,
  isScorecardManagementFor,
  recruitCompanies,
  requisitionAccess,
  scorecardAccess,
  type Grant,
  type Viewer,
} from "./access";
import { GUARDS_VERSION, HR_OPS_GUARD_SQL } from "./db-guards";
import { dropRepeatedBursts, flagsAboutSubject, type IntegrityFlag } from "./integrity";
import { deliveryModule } from "./outbox";
import { factIds, factsName } from "./scorecard-io";
import { refLink, recordsListLink } from "./scorecard-links";
import { filingDueDate, statutoryDueDayKey } from "./statutory";
import { grievanceFactsOf, offerOutcomes, type GrievanceRow, type OfferEvent } from "./server/scorecard-data";

const ist = (s: string) => new Date(`${s}+05:30`);
const VG = "entity-veloria";
const NE = "entity-nestive";
const g = (role: Grant["role"], legalEntityId: string | null = null, departmentId: string | null = null): Grant => ({ role, legalEntityId, departmentId, location: null });
const viewer = (over: Partial<Viewer>): Viewer => ({ userId: "u-x", employeeId: null, grants: [], isSuperAdmin: false, bootstrapOpen: false, managedEmployeeIds: new Set(), ...over });

describe("A1 (D124): a grievance about the viewer is never theirs to see", () => {
  it("not for HR, management, or a POSH committee member who is its subject", () => {
    const head = viewer({ userId: "u-hr", employeeId: "e-hr", grants: [g("HR_HEAD", VG)] });
    expect(canSeeGrievanceRow(head, { legalEntityId: VG, type: "GENERAL", aboutEmployeeId: null })).toBe(true);
    expect(canSeeGrievanceRow(head, { legalEntityId: VG, type: "GENERAL", aboutEmployeeId: "e-hr" })).toBe(false);
    expect(canSeeGrievanceRow(head, { legalEntityId: VG, type: "DISCIPLINE", aboutEmployeeId: "e-hr" })).toBe(false);
    const ic = viewer({ userId: "u-ic", employeeId: "e-ic", grants: [g("POSH_COMMITTEE", VG)] });
    expect(canSeeGrievanceRow(ic, { legalEntityId: VG, type: "POSH", aboutEmployeeId: "e-other" })).toBe(true);
    expect(canSeeGrievanceRow(ic, { legalEntityId: VG, type: "POSH", aboutEmployeeId: "e-ic" })).toBe(false);
    expect(canSeeGrievanceRow(head, { legalEntityId: VG, type: "POSH", aboutEmployeeId: null })).toBe(false); // POSH stays the committee's
  });
});

describe("A2 (D125): nobody decides their own probation, nor someone above them", () => {
  const head = viewer({ userId: "u-hr", employeeId: "e-hr", grants: [g("HR_HEAD", VG)] });
  it("refuses self and anyone in the viewer's own manager chain; allows others", () => {
    expect(canDecideProbation(head, { employeeId: "e-hr", legalEntityId: VG }, [])).toBe(false);
    expect(canDecideProbation(head, { employeeId: "e-boss", legalEntityId: VG }, ["e-boss", "e-ceo"])).toBe(false);
    expect(canDecideProbation(head, { employeeId: "e-new", legalEntityId: VG }, ["e-boss"])).toBe(true);
    expect(canDecideProbation(head, { employeeId: "e-new", legalEntityId: NE }, [])).toBe(false); // not their company
    expect(canDecideProbation(viewer({ grants: [g("HR_EXECUTIVE", VG)] }), { employeeId: "e-new", legalEntityId: VG }, [])).toBe(false);
  });
  it("the DB guard walks up from the decider (v7)", () => {
    const sql = HR_OPS_GUARD_SQL.join("\n");
    expect(GUARDS_VERSION).toBeGreaterThanOrEqual(7);
    expect(sql).toMatch(/WITH RECURSIVE up AS[\s\S]*"userId" = NEW\."decidedById"[\s\S]*up\."id" = NEW\."employeeId"/);
  });
});

describe("D7/A7 (D121): the HR head's own entries wait for management", () => {
  it("management, not the recorder, not an HR head for the company", () => {
    const md = viewer({ userId: "u-md", grants: [g("CEO", VG)] });
    expect(canConfirmHrRecord(md, { legalEntityId: VG, recordedById: "u-hr" })).toBe(true);
    expect(canConfirmHrRecord(md, { legalEntityId: VG, recordedById: "u-md" })).toBe(false);
    expect(canConfirmHrRecord(md, { legalEntityId: NE, recordedById: "u-hr" })).toBe(false);
    const hrMgmt = viewer({ userId: "u-hr2", grants: [g("MANAGEMENT", VG), g("HR_HEAD", VG)] });
    expect(canConfirmHrRecord(hrMgmt, { legalEntityId: VG, recordedById: "u-hr" })).toBe(false);
  });
  it("the DB keeps the flag fixed and the confirmation to someone else, once", () => {
    const sql = HR_OPS_GUARD_SQL.join("\n");
    for (const t of ["HrGrievance", "HrStatutoryFiling", "HrExitDetail"]) expect(sql).toContain(`ON "${t}" FOR EACH ROW`);
    expect(sql).toMatch(/needsConfirmation" IS DISTINCT FROM OLD\."needsConfirmation"/);
    expect(sql).toMatch(/confirmedById" = NEW\."recordedById"|confirmedById" = NEW\."createdById"/);
  });
  it("statutory due dates come from the filing type and month where the law fixes them", () => {
    expect(statutoryDueDayKey("PF", "2026-12")).toBe("2027-01-15");
    expect(statutoryDueDayKey("ESI", "2026-11")).toBe("2026-12-15");
    expect(statutoryDueDayKey("PT", "2026-11")).toBe("2026-12-20");
    expect(statutoryDueDayKey("LWF", "2026-11")).toBeNull();
    // A typed date never overrides the rule; where there is no rule it is typed (and flagged as typed).
    expect(filingDueDate("PF", "2026-11", "2026-12-31")).toEqual({ dayKey: "2026-12-15", typed: false });
    expect(filingDueDate("SE", "2026-11", "2026-12-31")).toEqual({ dayKey: "2026-12-31", typed: true });
    expect(filingDueDate("LWF", "2026-11", null)).toHaveProperty("error");
    expect(filingDueDate("LWF", "2026-11", "31/12/2026")).toHaveProperty("error");
  });
  it("an unconfirmed disciplinary entry stays on the 7-day grievance clock; confirmed, it is a disciplinary action", () => {
    const row = (id: string, over: Partial<GrievanceRow>): GrievanceRow => ({ id, legalEntityId: VG, type: "DISCIPLINE", raisedAt: ist("2026-12-02T10:00:00"), dueAt: ist("2026-12-11T23:59:00"), closedAt: null, outcomeNote: "Synthetic warning letter issued", needsConfirmation: false, confirmedAt: null, ...over });
    const f = grievanceFactsOf([row("d-plain", {}), row("d-pending", { needsConfirmation: true }), row("d-confirmed", { needsConfirmation: true, confirmedAt: ist("2026-12-03T10:00:00") }), row("g1", { type: "GENERAL" })], ist("2026-12-01T00:00:00"), ist("2027-01-01T00:00:00"), []);
    expect(f.disciplinaryActions!.map((x) => x.ref.id)).toEqual(["d-plain", "d-confirmed"]);
    expect(f.grievances!.map((x) => x.ref.id)).toEqual(["d-pending", "g1"]);
    expect(f.grievances![0].windowStart).toEqual(ist("2026-12-02T10:00:00")); // D117: leave before it was raised never counts
  });
});

describe("D5 (D120): any exit after the offer is released or accepted counts", () => {
  const ev = (id: string, app: string, at: string, toStage: string | null, exitKind: string | null = null): OfferEvent => ({ id, kind: exitKind ? "EXIT" : "STAGE", toStage, exitKind, applicationId: app, requisitionId: "r1", createdAt: ist(at) });
  const run = (events: OfferEvent[]) => offerOutcomes(events, () => VG, () => true);
  it("(a) withdrawn or no-show after release = not accepted; an exit before release is not an offer outcome", () => {
    const r = run([
      ev("1", "a1", "2026-12-01T10:00:00", "OFFER_RELEASED"), ev("2", "a1", "2026-12-02T10:00:00", null, "WITHDRAWN"),
      ev("3", "a2", "2026-12-01T10:00:00", "OFFER_RELEASED"), ev("4", "a2", "2026-12-03T10:00:00", null, "NO_SHOW"),
      ev("5", "a3", "2026-12-01T10:00:00", null, "REJECTED"),
      ev("6", "a4", "2026-12-01T10:00:00", "OFFER_RELEASED"), ev("7", "a4", "2026-12-02T10:00:00", "OFFER_ACCEPTED"),
    ]);
    expect(r.offerDecisions.map((x) => [x.ref.id, x.success])).toEqual([["2", false], ["7", true], ["4", false]]); // in time order
  });
  it("(b) any exit after acceptance = failed to join; joining = joined; decided once", () => {
    const r = run([
      ev("1", "a1", "2026-12-01T10:00:00", "OFFER_ACCEPTED"), ev("2", "a1", "2026-12-05T10:00:00", null, "WITHDRAWN"), ev("3", "a1", "2026-12-06T10:00:00", "JOINED"),
      ev("4", "a2", "2026-12-01T10:00:00", "OFFER_ACCEPTED"), ev("5", "a2", "2026-12-04T10:00:00", "JOINED"),
    ]);
    expect(r.joinOutcomes.map((x) => [x.ref.id, x.success])).toEqual([["5", true], ["2", false]]);
  });
  it("the order the rows arrive in doesn't matter", () => {
    const events = [ev("1", "a1", "2026-12-01T10:00:00", "OFFER_RELEASED"), ev("2", "a1", "2026-12-02T10:00:00", null, "OFFER_DECLINED")];
    expect(run([...events].reverse())).toEqual(run(events));
  });
});

describe("D6 (D122): a bulk burst is flagged once even as the lookback window slides", () => {
  const flag = (key: string, actor: string, events: string[], records: string[]): IntegrityFlag => ({
    kind: "BULK_UPDATE", dedupeKey: key, severity: "MEDIUM", subjectUserId: actor, subjectEmployeeId: null, companyId: null, title: "Needs review", detail: "x",
    evidence: [...events.map((id) => ({ type: "HrOpsAuditEvent", id })), ...records.map((id) => ({ type: "HrTask", id }))], recordIds: records,
  });
  it("drops a burst sharing an event with an existing flag for the same person; keeps new bursts and other people", () => {
    const existing = [{ subjectUserId: "u1", evidence: flag("k1", "u1", ["e1", "e2", "e3"], ["t1"]).evidence, recordIds: ["t1"] }];
    const found = [flag("k2", "u1", ["e2", "e3", "e4"], ["t1"]), flag("k3", "u1", ["e9", "e10"], ["t1"]), flag("k4", "u2", ["e2"], ["t1"])];
    expect(dropRepeatedBursts(found, existing).map((f) => f.dedupeKey)).toEqual(["k3", "k4"]);
    // Two overlapping finds in one scan: the first stands.
    expect(dropRepeatedBursts([flag("a", "u3", ["x1", "x2"], []), flag("b", "u3", ["x2", "x3"], [])], []).map((f) => f.dedupeKey)).toEqual(["a"]);
  });
});

describe("D3/A3 (D118, D126): flags count only for the person they are about, who can always see them", () => {
  it("flagsAboutSubject matches login or employee record", () => {
    const flags = [{ id: "1", subjectUserId: "u-hr", subjectEmployeeId: null }, { id: "2", subjectUserId: null, subjectEmployeeId: "e-hr" }, { id: "3", subjectUserId: "u-other", subjectEmployeeId: "e-other" }];
    expect(flagsAboutSubject(flags, { userId: "u-hr", employeeId: "e-hr" }).map((f) => f.id)).toEqual(["1", "2"]);
  });
  it("the subject (by employee record) sees it and never reviews it, even holding Management", () => {
    const hrMgmt = viewer({ userId: "u-hr", employeeId: "e-hr", grants: [g("HR_HEAD", VG), g("MANAGEMENT", VG)] });
    const a = integrityAccess(hrMgmt, { subjectUserId: null, subjectEmployeeId: "e-hr", legalEntityId: VG });
    expect(a).toEqual({ canView: true, isSubject: true, canReview: false });
    expect(integrityAccess(hrMgmt, { subjectUserId: "u-other", subjectEmployeeId: "e-other", legalEntityId: VG }).canReview).toBe(true);
  });
  it("fact ids: a flag's row id names each fact from that row", () => {
    const facts = { positions: [{ ref: { type: "RecRequisition", id: "r1@join" }, companyId: VG, dueAt: new Date(), doneAt: null }] };
    expect([...factIds(facts)]).toEqual(["r1@join"]);
    expect(factsName(facts, ["r1"])).toBe(true);
    expect(factsName(facts, ["r1@join"])).toBe(true);
    expect(factsName(facts, ["r2"])).toBe(false);
  });
});

describe("A4 (D127): scorecard access over every covered company", () => {
  const ref = { subjectEmployeeId: "e-hr", subjectUserId: "u-hr", legalEntityId: VG, companies: [VG, NE] };
  it("management of any covered company sees it, limited to the companies they hold", () => {
    const neMgmt = viewer({ userId: "u-ne", grants: [g("MANAGEMENT", NE)] });
    expect(scorecardAccess(neMgmt, ref)).toMatchObject({ canView: true, isManagement: true, companies: [NE] });
    expect(scorecardAccess(viewer({ grants: [g("MANAGEMENT")] }), ref).companies).toBe("all");
    expect(scorecardAccess(viewer({ userId: "u-hr", employeeId: "e-hr" }), ref)).toMatchObject({ canView: true, isSubject: true, companies: "all" });
    expect(scorecardAccess(viewer({ grants: [g("MANAGEMENT", "entity-elsewhere")] }), ref).canView).toBe(false);
  });
  it("A8: the snapshot button follows the server's check (management for the subject's company, never the subject)", () => {
    expect(isScorecardManagementFor(viewer({ grants: [g("CEO", VG)] }), ref, VG)).toBe(true);
    expect(isScorecardManagementFor(viewer({ userId: "u-hr", grants: [g("CEO", VG)] }), ref, VG)).toBe(false);
  });
});

describe("S-7 (D134): Department Heads raise and read their own department's requisitions", () => {
  const dh = viewer({ userId: "u-dh", grants: [g("DEPARTMENT_HEAD", VG, "dep-fnb")] });
  const req = (departmentId: string | null) => ({ legalEntityId: VG, departmentId, ownerUserId: "u-rec", raisedById: "u-rec" });
  it("matches the requisition's department", () => {
    expect(canRaiseRequisition(dh, VG, "dep-fnb")).toBe(true);
    expect(canRaiseRequisition(dh, VG, "dep-hk")).toBe(false);
    expect(canRaiseRequisition(dh, VG)).toBe(false); // an opening with no department isn't theirs
    expect(requisitionAccess(dh, req("dep-fnb")).canView).toBe(true);
    expect(requisitionAccess(dh, req("dep-hk")).canView).toBe(false);
  });
  it("their companies are listed for a department-level check, not company-wide", () => {
    expect(recruitCompanies(dh)).toEqual([]);
    expect(departmentScopedRecruitCompanies(dh)).toEqual([VG]);
    // A company-wide recruiter is unaffected.
    expect(canRaiseRequisition(viewer({ grants: [g("RECRUITER", VG)] }), VG, "dep-hk")).toBe(true);
  });
});

describe("A5 (D128): every counted record opens exactly", () => {
  it("records-page types open filtered to the id; others resolve through /hr-ops/open", () => {
    expect(refLink({ type: "HrStatutoryNotice", id: "n1" })).toBe("/hr-ops/records?ids=n1");
    expect(refLink({ type: "HrGrievance", id: "g1" })).toBe("/hr-ops/records?ids=g1");
    expect(recordsListLink(["a@x", "b"])).toBe("/hr-ops/records?ids=a,b");
    for (const t of ["RecStageEvent", "RecBenchRole", "JourneyTask", "HrPayrollRun", "HrKraDocument", "ExitInterview", "LeaveRequest", "HrChecklistInstance"]) {
      expect(refLink({ type: t, id: "x1@join" })).toBe(`/hr-ops/open?type=${t}&id=x1`);
    }
    expect(refLink({ type: "RecRequisition", id: "r1@join" })).toBe("/hr-ops/recruitment/r1");
    expect(refLink({ type: "HrIntegrityFlag", id: "f1" })).toBe("/hr-ops/integrity?flag=f1");
  });
});

describe("module switch off: queued messages are skipped (D135)", () => {
  it("each message maps to its module's switch; digests to none", () => {
    expect(deliveryModule("HrTask")).toBe("tasks");
    expect(deliveryModule("HrTaskExtension")).toBe("tasks");
    expect(deliveryModule("HrChecklistInstance")).toBe("checklists");
    expect(deliveryModule("HrEodDue")).toBe("eod");
    expect(deliveryModule("HrEodSummary")).toBe("eod");
    expect(deliveryModule("RecRequisition")).toBe("recruitment");
    expect(deliveryModule("HrHireReview")).toBe("hire_reviews");
    expect(deliveryModule("HrNewHireFeedbackAsk")).toBe("hire_reviews");
    expect(deliveryModule("HrScoreDispute")).toBe("scorecard");
    expect(deliveryModule("HrIntegrityFlag")).toBe("integrity");
    expect(deliveryModule("HrReportRun")).toBe("reports");
    expect(deliveryModule("HrOpsDigest")).toBeNull();
  });
});

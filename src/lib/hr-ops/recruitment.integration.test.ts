// HR-ops Phase 4 (recruitment) against a real Postgres. AC 9: a breached
// deadline and an inactive requisition are flagged and messaged, and running
// the job twice creates nothing twice. AC 10: a conflicted person is refused
// when they evaluate or approve — founders included; the approver must be
// unconflicted; when the MD is conflicted another Management holder approves,
// and with nobody left the approval stays blocked (open item 1). The stage
// history is append-only and an application's stage can't change without it.
// The review fixes (S1–S5, M1–M7, L2, L6) are covered too. A breached
// requisition is one signed in the past (its clock starts at the signing date,
// as the guard allows); a fresh one starts now with deadlines weeks ahead, and
// "later" is three weeks on — before those deadlines. Synthetic data only.
// *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { prisma } from "@/lib/prisma";
import { installHrOpsGuards } from "./db-guards";
import { enqueue } from "./server/engine-runner";
import { approversFor, evaluateRecruitmentAll, recordAdded } from "./server/recruitment";
import {
  assignEvaluator,
  changeRequisitionState,
  declareRelationship,
  decideRecApproval,
  decideRequisition,
  explainDelay,
  getMyHiringWaiting,
  getMyRecruitmentPart,
  getMyRecruitmentPartCount,
  getRecruitmentQueue,
  getRecruitmentQueueCount,
  getRequisitionDetail,
  getRequisitions,
  moveCandidateStage,
  raiseRequisition,
  requestOfferApprovals,
  setOfferSelectionReason,
  setRequisitionStep,
  submitScorecard,
} from "@/actions/hr-ops-recruitment.actions";
import { createOffer, scheduleInterview, setInterviewOutcome } from "@/actions/recruit-candidate.actions";
import { setCandidateStage } from "@/actions/recruit.actions";
import { createEmployeeFromCandidate } from "@/actions/recruit-hire.actions";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
const IS_TEST_DB = dbName.endsWith("_test");
const describe = vitestDescribe.skipIf(!IS_TEST_DB);
const U = Date.now();
const T = 60_000;
const ist = (s: string) => new Date(`${s}+05:30`);
const DAY = 86_400_000;
const ids = { entity: "", code: "", md: "", mgmt2: "", hr: "", recruiter: "", mgr: "", interviewer: "", dh: "", dhAll: "", dept: "" };
const as = (userId: string) => { session.user = { id: userId, role: "HR_MANAGER", name: "Test" }; };

async function opening(title: string, department?: string) {
  return prisma.recJobOpening.create({ data: { entityId: ids.code, postingTitle: `${title} ${U}`, numberOfPositions: 1, department } });
}
async function candidate(first: string, extra: object = {}) {
  return prisma.recCandidate.create({ data: { entityId: ids.code, firstName: first, lastName: `Test${U}`, source: "LinkedIn", ...extra } });
}
/**
 * A requisition approved by the MD (the DB stamps the approval time itself).
 * "late": signed years ago, so its clock and deadlines are long past.
 * "fresh": the clock starts now and the deadlines are 60/70/80 days ahead.
 */
async function approvedRequisition(title: string, mode: "late" | "fresh", department?: string) {
  const o = await opening(title, department);
  const signingDate = mode === "late" ? ist("2020-01-01T10:00:00") : null;
  const r = await prisma.recRequisition.create({ data: { jobOpeningId: o.id, legalEntityId: ids.entity, band: "A", ownerUserId: ids.hr, reason: "Synthetic test requisition", raisedById: ids.hr, signingDate } });
  const start = signingDate ?? new Date();
  const dues = mode === "late"
    ? { shortlistDueAt: ist("2020-01-02T23:59:00"), offerDueAt: ist("2020-01-05T23:59:00"), joinDueAt: ist("2020-01-07T23:59:00") }
    : { shortlistDueAt: new Date(start.getTime() + 60 * DAY), offerDueAt: new Date(start.getTime() + 70 * DAY), joinDueAt: new Date(start.getTime() + 80 * DAY) };
  await prisma.recRequisition.update({ where: { id: r.id }, data: { status: "APPROVED", approvedAt: new Date(), decidedById: ids.md, policyKey: "A|*|*", shortlistDays: 2, offerDays: 5, joinDays: 7, clockStartAt: start, ...dues } });
  return { opening: o, requisition: r };
}

/** Put an application at a stage the way the app does: the history entry and the stage in one transaction (the guard checks both). */
async function placeAt(applicationId: string, candidateId: string, stage: string) {
  await prisma.$transaction(async (tx) => {
    await tx.recStageEvent.create({ data: { candidateId, applicationId, kind: "STAGE", toStage: stage, meaningful: true, reason: "Synthetic test placement" } });
    await tx.recApplication.update({ where: { id: applicationId }, data: { hrStage: stage } });
  });
}

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  ids.code = `R${U}`;
  ids.entity = (await prisma.legalEntity.create({ data: { name: `Recruit Co ${U}`, shortCode: ids.code } })).id;
  const users = await Promise.all(["md", "mgmt2", "hr", "recruiter", "mgr", "interviewer", "dh", "dhall"].map((t) => prisma.user.create({ data: { email: `recruit-${t}-${U}@test.local`, name: `Recruit ${t}`, role: "HR_MANAGER" } })));
  [ids.md, ids.mgmt2, ids.hr, ids.recruiter, ids.mgr, ids.interviewer, ids.dh, ids.dhAll] = users.map((u) => u.id);
  ids.dept = (await prisma.department.create({ data: { name: `Kitchen ${U}` } })).id;
  const mgrEmp = await prisma.employee.create({ data: { empCode: `RM-${U}`, firstName: "Mira", lastName: "Manager", legalEntityId: ids.entity, userId: ids.mgr } });
  await prisma.employee.create({ data: { empCode: `RH-${U}`, firstName: "Hema", lastName: "Owner", legalEntityId: ids.entity, userId: ids.hr, reportingManagerId: mgrEmp.id, phone: "+91 90000 11111" } });
  await prisma.hrOpsRoleGrant.createMany({
    data: [
      { userId: ids.md, role: "CEO", legalEntityId: ids.entity },
      { userId: ids.mgmt2, role: "MANAGEMENT", legalEntityId: ids.entity },
      { userId: ids.hr, role: "HR_HEAD", legalEntityId: ids.entity },
      { userId: ids.recruiter, role: "RECRUITER", legalEntityId: ids.entity },
      { userId: ids.dh, role: "DEPARTMENT_HEAD", legalEntityId: ids.entity, departmentId: ids.dept },
      { userId: ids.dhAll, role: "DEPARTMENT_HEAD", legalEntityId: ids.entity },
    ],
  });
  await prisma.hrOpsFlag.upsert({ where: { key: "recruitment" }, create: { key: "recruitment", enabled: true }, update: { enabled: true } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  session.user = null;
  await prisma.$disconnect();
});

describe("HR-ops recruitment (real DB)", () => {
  it("a requisition is approved by management — never by the person who raised it — and the band's deadlines start", async () => {
    const o = await opening("Banquet captain");
    as(ids.hr);
    const raised = await raiseRequisition({ jobOpeningId: o.id, band: "A", urgency: "NORMAL", complexity: "STANDARD", ownerUserId: ids.hr, reason: "Two weddings a week need a second captain" });
    expect(raised.success).toBe(true);
    const id = raised.success ? raised.data.id : "";
    expect(await decideRequisition({ id, decision: "APPROVE" })).toMatchObject({ success: false });
    as(ids.recruiter);
    expect(await decideRequisition({ id, decision: "APPROVE" })).toMatchObject({ success: false }); // not management
    as(ids.md);
    expect(await decideRequisition({ id, decision: "APPROVE", note: "Go" })).toMatchObject({ success: true });
    const r = await prisma.recRequisition.findUniqueOrThrow({ where: { id } });
    expect(r).toMatchObject({ status: "APPROVED", decidedById: ids.md, policyKey: "A|*|*", shortlistDays: 2, offerDays: 5, joinDays: 7 });
    expect(r.joinDueAt!.getTime() - r.shortlistDueAt!.getTime()).toBe(5 * 86_400_000); // calendar days
    const clock = await prisma.recManagementClock.findUniqueOrThrow({ where: { kind_subjectId: { kind: "REQUISITION_DECISION", subjectId: id } } });
    expect(clock.metAt).not.toBeNull();
    // Deadlines are fixed at approval: the DB refuses a moved deadline.
    await expect(prisma.recRequisition.update({ where: { id }, data: { joinDueAt: ist("2099-12-31T23:59:00") } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.recRequisition.delete({ where: { id } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("AC 9: a breached deadline and an inactive requisition are flagged and messaged; running twice creates nothing twice", async () => {
    const late = await approvedRequisition("Steward late", "late");
    const fresh = await approvedRequisition("Steward fresh", "fresh");

    const now = new Date();
    const first = await evaluateRecruitmentAll(now);
    const second = await evaluateRecruitmentAll(now);
    const lateFlags = await prisma.recDelayFlag.findMany({ where: { requisitionId: late.requisition.id } });
    expect(lateFlags.map((f) => f.kind).sort()).toEqual(["JOIN_DUE", "OFFER_DUE", "SHORTLIST_DUE"]);
    expect(await prisma.recDelayFlag.count({ where: { requisitionId: fresh.requisition.id } })).toBe(0); // not yet due, just approved
    expect(second.flagsRaised).toBe(0);
    // The owner is messaged, and the ladder (manager, management, CEO) runs — years past due.
    const forLate = first.messages.filter((m) => m.entityType === "RecDelayFlag" && lateFlags.some((f) => f.id === m.entityId));
    expect(forLate.some((m) => m.userId === ids.hr && m.ruleKey === "rec-shortlist_due")).toBe(true);
    expect(forLate.some((m) => m.userId === ids.mgr && m.ruleKey === "rec-escalate-manager")).toBe(true);
    expect(forLate.some((m) => m.userId === ids.mgmt2 && m.ruleKey === "rec-escalate-management")).toBe(true);
    expect(forLate.some((m) => m.userId === ids.md && m.ruleKey === "rec-escalate-ceo")).toBe(true);
    // L2: only the owner explains a delay.
    as(ids.recruiter);
    expect(await explainDelay({ flagId: lateFlags[0].id, reason: "Candidates dropped out after the first round" })).toMatchObject({ success: false, error: expect.stringMatching(/owner/) });
    const k1 = await enqueue(first.messages, now);
    const before = await prisma.hrOpsDelivery.count({ where: { dedupeKey: { in: k1 } } });
    await enqueue(second.messages, now);
    expect(await prisma.hrOpsDelivery.count({ where: { dedupeKey: { in: k1 } } })).toBe(before);

    // Inactivity: nothing meaningful for 3 working days → flagged (seen three weeks on, before the fresh deadlines).
    const future = new Date(now.getTime() + 21 * DAY);
    await evaluateRecruitmentAll(future);
    await evaluateRecruitmentAll(future);
    const inactive = await prisma.recDelayFlag.findMany({ where: { requisitionId: fresh.requisition.id, kind: "INACTIVE" } });
    expect(inactive).toHaveLength(1);
    // A candidate added is meaningful activity: the old inactivity closes (a new one starts from the activity).
    const c = await candidate("Arun");
    const app = await prisma.recApplication.create({ data: { candidateId: c.id, jobOpeningId: fresh.opening.id } });
    await recordAdded(app.id, ids.recruiter, "LEGACY");
    await evaluateRecruitmentAll(future);
    expect((await prisma.recDelayFlag.findUniqueOrThrow({ where: { id: inactive[0].id } })).resolvedAt).not.toBeNull();
    expect((await prisma.recRequisition.findUniqueOrThrow({ where: { id: fresh.requisition.id } })).status).toBe("SOURCING");
  }, T);

  it("the stage history is append-only, and an application's stage never changes without it", async () => {
    const { opening: o } = await approvedRequisition("Cashier", "fresh");
    const c = await candidate("Bala");
    const app = await prisma.recApplication.create({ data: { candidateId: c.id, jobOpeningId: o.id } });
    await recordAdded(app.id, ids.recruiter, "LEGACY");
    const ev = await prisma.recStageEvent.findFirstOrThrow({ where: { applicationId: app.id } });
    await expect(prisma.recStageEvent.update({ where: { id: ev.id }, data: { reason: "rewritten" } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.recStageEvent.delete({ where: { id: ev.id } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.recApplication.update({ where: { id: app.id }, data: { hrStage: "SHORTLISTED" } })).rejects.toThrow(/HROPS_GUARD/);
    expect((await prisma.recApplication.findUniqueOrThrow({ where: { id: app.id } })).hrStage).toBe("SOURCED");
  }, T);

  it("AC 10: a conflicted person is refused when evaluating — and must declare before evaluating at all", async () => {
    const { opening: o } = await approvedRequisition("Chef", "fresh");
    const c = await candidate("Chitra");
    const app = await prisma.recApplication.create({ data: { candidateId: c.id, jobOpeningId: o.id } });
    await recordAdded(app.id, ids.hr, "LEGACY");
    as(ids.hr);
    // The candidate's own declaration is mandatory before they move on.
    expect(await moveCandidateStage({ applicationId: app.id, to: "RESUME_SCREENING" })).toMatchObject({ success: false });
    expect(await declareRelationship({ candidateId: c.id, context: "CANDIDATE", relationship: "NONE" })).toMatchObject({ success: true });
    // The mover's own declaration too.
    expect(await moveCandidateStage({ applicationId: app.id, to: "RESUME_SCREENING" })).toMatchObject({ success: false, error: expect.stringMatching(/Declare/) });
    expect(await declareRelationship({ candidateId: c.id, context: "EVALUATION", relationship: "NONE" })).toMatchObject({ success: true });
    expect(await moveCandidateStage({ applicationId: app.id, to: "RESUME_SCREENING" })).toMatchObject({ success: true });
    // Skipping a mandatory stage needs approval.
    expect(await moveCandidateStage({ applicationId: app.id, to: "INTERVIEW_SCHEDULED" })).toMatchObject({ success: false });

    // The recruiter declares a family relationship: refused everywhere they would evaluate.
    as(ids.recruiter);
    expect(await declareRelationship({ candidateId: c.id, context: "EVALUATION", relationship: "FAMILY", detail: "Cousin" })).toMatchObject({ success: true });
    expect(await moveCandidateStage({ applicationId: app.id, to: "HR_SCREENING" })).toMatchObject({ success: false, error: expect.stringMatching(/relationship/) });
    // M4: scheduling an interview moves the candidate on, so a conflicted person can't schedule one either.
    expect(await scheduleInterview({ candidateId: c.id, applicationId: app.id, round: "HR", mode: "VIDEO", scheduledAt: new Date(Date.now() + DAY).toISOString() })).toMatchObject({ success: false, error: expect.stringMatching(/relationship/) });
    // S1: the pool stages that mean an offer or a hire can't be set by hand.
    as(ids.hr);
    expect(await setCandidateStage(c.id, "HIRED")).toMatchObject({ success: false, error: expect.stringMatching(/Create employee/) });
    expect(await setCandidateStage(c.id, "OFFERED")).toMatchObject({ success: false });
    as(ids.recruiter);
    const iv = await prisma.recInterview.create({ data: { candidateId: c.id, applicationId: app.id, round: "HR", scheduledAt: new Date(Date.now() - 3_600_000), interviewerId: ids.recruiter } });
    expect(await submitScorecard({ interviewId: iv.id, ratings: { "Role knowledge": 5, Communication: 5, "Problem solving": 5, "Attitude and reliability": 5, "Culture fit": 5 }, overall: 5, recommendation: "STRONG_YES" })).toMatchObject({ success: false });
    // The ATS's own interview action is gated too (and its open rating box is replaced by blind scorecards).
    expect(await setInterviewOutcome(iv.id, { status: "COMPLETED" })).toMatchObject({ success: false });
    as(ids.hr);
    expect(await setInterviewOutcome(iv.id, { status: "COMPLETED", rating: 4, feedback: "Good" })).toMatchObject({ success: false, error: expect.stringMatching(/scorecard/) });
    // A declared conflict can't be lifted.
    const conflict = await prisma.recConflict.findFirstOrThrow({ where: { candidateId: c.id, userId: ids.recruiter } });
    expect(conflict.status).toBe("CONFIRMED");
    await expect(prisma.recConflict.update({ where: { id: conflict.id }, data: { status: "DISMISSED", reviewedById: ids.md } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("AC 10 / open item 1: an unconflicted approver is required; a conflicted MD falls back to another Management holder, else it stays blocked", async () => {
    const { opening: o } = await approvedRequisition("Sous chef", "fresh");
    const c = await candidate("Divya");
    const app = await prisma.recApplication.create({ data: { candidateId: c.id, jobOpeningId: o.id } });
    await placeAt(app.id, c.id, "SHORTLISTED");
    const offer = await prisma.recOffer.create({ data: { candidateId: c.id, jobOpeningId: o.id, ctc: 480000 } });
    as(ids.hr);
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "NONE" });
    expect(await setOfferSelectionReason({ offerId: offer.id, reason: "Strongest tasting round and venue experience" })).toMatchObject({ success: true });
    // The MD declares a relationship: conflicted — and can't shape the "independent" part (M3).
    as(ids.md);
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "PERSONAL", detail: "Family friend" });
    expect(await assignEvaluator({ candidateId: c.id, userId: ids.interviewer, reason: "Independent of the MD" })).toMatchObject({ success: false, error: expect.stringMatching(/relationship/) });
    // With a conflict and no independent evaluator, no offer approvals can be asked for (S2).
    as(ids.hr);
    expect(await requestOfferApprovals(offer.id)).toMatchObject({ success: false, error: expect.stringMatching(/independent evaluator/) });
    as(ids.mgmt2);
    expect(await assignEvaluator({ candidateId: c.id, userId: ids.interviewer, reason: "Independent of the MD" })).toMatchObject({ success: true });
    as(ids.hr);
    expect(await requestOfferApprovals(offer.id)).toMatchObject({ success: true });
    const budget = await prisma.recApproval.findFirstOrThrow({ where: { offerId: offer.id, kind: "OFFER_BUDGET" } });
    // The founder is refused; the other Management holder decides.
    as(ids.md);
    expect(await decideRecApproval({ id: budget.id, decision: "APPROVE" })).toMatchObject({ success: false, error: expect.stringMatching(/relationship/) });
    as(ids.mgmt2);
    expect(await decideRecApproval({ id: budget.id, decision: "APPROVE", note: "Within budget" })).toMatchObject({ success: false, error: expect.stringMatching(/offer stage/) }); // approvers declare too
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "NONE" });
    expect(await decideRecApproval({ id: budget.id, decision: "APPROVE", note: "Within budget" })).toMatchObject({ success: true });
    // The requester never approves their own request (the DB refuses it too).
    const letter = await prisma.recApproval.findFirstOrThrow({ where: { offerId: offer.id, kind: "OFFER_LETTER" } });
    await expect(prisma.recApproval.update({ where: { id: letter.id }, data: { status: "APPROVED", decidedById: ids.hr } })).rejects.toThrow(/HROPS_GUARD/);
    // When the other Management holder is conflicted too, nobody may decide: it stays blocked.
    as(ids.mgmt2);
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "PERSONAL", detail: "Neighbour" });
    const aboveBand = await prisma.recApproval.findFirstOrThrow({ where: { offerId: offer.id, kind: "OFFER_ABOVE_BAND" } }); // no band top set → above band
    expect(await decideRecApproval({ id: aboveBand.id, decision: "APPROVE" })).toMatchObject({ success: false });
    as(ids.md);
    expect(await decideRecApproval({ id: aboveBand.id, decision: "APPROVE" })).toMatchObject({ success: false });
    expect((await prisma.recApproval.findUniqueOrThrow({ where: { id: aboveBand.id } })).status).toBe("PENDING");
  }, T);

  it("S1/S2: offers only inside the candidate's own running process, and a hire only from an accepted offer", async () => {
    const mine = await approvedRequisition("Front office", "fresh");
    const other = await approvedRequisition("General manager", "fresh");
    const c = await candidate("Esha");
    const app = await prisma.recApplication.create({ data: { candidateId: c.id, jobOpeningId: mine.opening.id } });
    await recordAdded(app.id, ids.hr, "LEGACY");
    as(ids.hr);
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "NONE" });
    // Against an opening the candidate never applied to (a higher band top): refused.
    expect(await createOffer({ candidateId: c.id, jobOpeningId: other.opening.id, ctc: 1_800_000 })).toMatchObject({ success: false, error: expect.stringMatching(/applied/) });
    // Not shortlisted yet: refused.
    expect(await createOffer({ candidateId: c.id, jobOpeningId: mine.opening.id, ctc: 420000 })).toMatchObject({ success: false, error: expect.stringMatching(/shortlisted/) });
    // Hiring without an accepted offer is refused, even with the pool stage set to Hired before the switch.
    await prisma.recCandidate.update({ where: { id: c.id }, data: { stage: "HIRED" } });
    expect(await createEmployeeFromCandidate(c.id)).toMatchObject({ success: false, error: expect.stringMatching(/accepted/) });
    // Shortlisted on a running requisition: the offer is allowed.
    await placeAt(app.id, c.id, "SHORTLISTED");
    expect(await createOffer({ candidateId: c.id, jobOpeningId: mine.opening.id, ctc: 420000 })).toMatchObject({ success: true });
    // On hold, no offer approvals.
    const offer = await prisma.recOffer.findFirstOrThrow({ where: { candidateId: c.id } });
    await setOfferSelectionReason({ offerId: offer.id, reason: "Best guest-handling round of the shortlist" });
    as(ids.md);
    expect(await changeRequisitionState({ id: mine.requisition.id, action: "HOLD", reason: "Budget review this month" })).toMatchObject({ success: true });
    as(ids.hr);
    expect(await requestOfferApprovals(offer.id)).toMatchObject({ success: false, error: expect.stringMatching(/on hold/) });
  }, T);

  it("L6/M7: the DB refuses a jump back in status; cancelling closes the open clocks", async () => {
    const { requisition } = await approvedRequisition("Housekeeping", "fresh");
    await expect(prisma.recRequisition.update({ where: { id: requisition.id }, data: { status: "RAISED" } })).rejects.toThrow(/HROPS_GUARD/);
    // A clock started now, whatever start time the app gives (the DB stamps it).
    const clock = await prisma.recManagementClock.create({ data: { requisitionId: requisition.id, kind: "FEEDBACK", subjectId: `iv-${U}`, ownerUserId: ids.mgr, startedAt: ist("2020-01-01T00:00:00"), dueAt: ist("2020-01-02T00:00:00") } });
    expect(Math.abs(clock.startedAt.getTime() - Date.now())).toBeLessThan(10 * 60_000);
    expect(clock.dueAt.getTime() - clock.startedAt.getTime()).toBe(DAY);
    as(ids.md);
    expect(await changeRequisitionState({ id: requisition.id, action: "CANCEL", reason: "Position merged into another" })).toMatchObject({ success: true });
    const closed = await prisma.recManagementClock.findUniqueOrThrow({ where: { id: clock.id } });
    expect(closed.closedAt).not.toBeNull();
    expect(closed.metAt).toBeNull();
    await expect(prisma.recManagementClock.update({ where: { id: clock.id }, data: { metAt: new Date() } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("M2/M1: a department-head approval goes to the head of the position's department, who decides on My part in hiring", async () => {
    const { opening: o } = await approvedRequisition("Commis", "fresh", `kitchen ${U}`);
    const c = await candidate("Farid");
    const app = await prisma.recApplication.create({ data: { candidateId: c.id, jobOpeningId: o.id } });
    await placeAt(app.id, c.id, "SHORTLISTED");
    const offer = await prisma.recOffer.create({ data: { candidateId: c.id, jobOpeningId: o.id, ctc: 300000 } });
    const forDept = await approversFor("OFFER_DEPT_HEAD", { legalEntityId: ids.entity, candidateId: c.id, requesterId: ids.hr, departmentId: ids.dept });
    expect(forDept.approvers).toEqual([ids.dh]); // not the head with no department
    const unknown = await approversFor("OFFER_DEPT_HEAD", { legalEntityId: ids.entity, candidateId: c.id, requesterId: ids.hr, departmentId: null });
    expect(unknown.fellBack).toBe(true);
    expect(unknown.approvers.sort()).toEqual([ids.md, ids.mgmt2].sort());
    as(ids.hr);
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "NONE" });
    await setOfferSelectionReason({ offerId: offer.id, reason: "Clean knife skills in the trial shift" });
    expect(await requestOfferApprovals(offer.id)).toMatchObject({ success: true });
    const dept = await prisma.recApproval.findFirstOrThrow({ where: { offerId: offer.id, kind: "OFFER_DEPT_HEAD" } });
    // The department head has no ATS access, yet sees the approval and declares there.
    as(ids.dh);
    const part = await getMyRecruitmentPart();
    expect(part.success && part.data.approvals.some((a) => a.id === dept.id)).toBe(true);
    expect(await declareRelationship({ candidateId: c.id, context: "EVALUATION", relationship: "NONE" })).toMatchObject({ success: true });
    expect(await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "NONE" })).toMatchObject({ success: true });
    expect(await decideRecApproval({ id: dept.id, decision: "APPROVE", note: "Fits the kitchen roster" })).toMatchObject({ success: true });
    as(ids.dhAll);
    const none = await getMyRecruitmentPart();
    expect(none.success && none.data.approvals.some((a) => a.id === dept.id)).toBe(false);
  }, T);

  it("first weeks: with no HR named, the raiser owns it; the only Management person may approve their own request, and the history says so", async () => {
    // A second company where the MD is the only Management holder and nobody holds a recruiting role.
    const solo = await prisma.legalEntity.create({ data: { name: `Solo Co ${U}`, shortCode: `S${U}` } });
    await prisma.hrOpsRoleGrant.create({ data: { userId: ids.md, role: "CEO", legalEntityId: solo.id } });
    as(ids.md);
    const raised = await raiseRequisition({ role: `Telecaller ${U}`, departmentId: ids.dept, legalEntityId: solo.id, positions: 1, band: "B", urgency: "URGENT", complexity: "COMPLEX", reason: "Sales needs a telecaller for the new venue" });
    expect(raised).toMatchObject({ success: true });
    if (!raised.success) return;
    const id = raised.data.id;
    expect((await prisma.recRequisition.findUniqueOrThrow({ where: { id }, select: { ownerUserId: true } })).ownerUserId).toBe(ids.md);
    // Naming someone without a recruiting role as owner is still refused.
    expect(await raiseRequisition({ role: `Telecaller two ${U}`, departmentId: ids.dept, legalEntityId: solo.id, positions: 1, band: "B", urgency: "NORMAL", complexity: "STANDARD", ownerUserId: ids.mgr, reason: "Sales needs a second telecaller" })).toMatchObject({ success: false, error: expect.stringMatching(/recruiting role/i) });
    expect(await decideRequisition({ id, decision: "APPROVE" })).toMatchObject({ success: true });
    const ev = await prisma.recRequisitionEvent.findFirstOrThrow({ where: { requisitionId: id, kind: "APPROVED" }, select: { note: true } });
    expect(ev.note).toMatch(/person who raised it/i);
    // In the main company another Management holder exists, so the raiser still may not decide (see the first test).
  });

  it("go-live: a Department Head raises a hiring request without an ATS opening; it routes for approval and its department is the chosen id", async () => {
    // A Department Head on a CRM role without recruit:read or hr:read.
    const asHead = () => { session.user = { id: ids.dh, role: "OPERATIONS_HEAD", name: "Test" }; };
    const other = (await prisma.department.create({ data: { name: `Front office ${U}` } })).id;
    const request = { role: `Commis chef ${U}`, departmentId: ids.dept, legalEntityId: ids.entity, positions: 2, band: "B" as const, urgency: "NORMAL" as const, complexity: "STANDARD" as const, ownerUserId: ids.hr, reason: "The new banquet kitchen needs two more hands" };
    asHead();
    // Validation: the department is required, and only their own department.
    expect(await raiseRequisition({ ...request, departmentId: null })).toMatchObject({ success: false, error: expect.stringMatching(/department/i) });
    expect(await raiseRequisition({ ...request, departmentId: other })).toMatchObject({ success: false, error: expect.stringMatching(/own department/i) });
    expect(await raiseRequisition({ ...request, positions: 0 })).toMatchObject({ success: false, error: expect.stringMatching(/number of people/i) });
    const raised = await raiseRequisition(request);
    expect(raised).toMatchObject({ success: true });
    const id = raised.success ? raised.data.id : "";
    const r = await prisma.recRequisition.findUniqueOrThrow({ where: { id }, include: { jobOpening: true, events: true } });
    expect(r).toMatchObject({ status: "RAISED", departmentId: ids.dept, raisedById: ids.dh, ownerUserId: ids.hr, legalEntityId: ids.entity });
    // The opening was made for it: on hold (off the careers page), under the department's name, with the headcount.
    expect(r.jobOpening).toMatchObject({ status: "ON_HOLD", department: `Kitchen ${U}`, numberOfPositions: 2, entityId: ids.code, postingTitle: request.role, assignedRecruiterId: ids.hr });
    expect(r.events.map((e) => e.kind).sort()).toEqual(["OPENING_CREATED", "RAISED"]);
    // Routed for approval: the decision clock runs, and management sees it in their queue and in the one shared count.
    const clock = await prisma.recManagementClock.findUniqueOrThrow({ where: { kind_subjectId: { kind: "REQUISITION_DECISION", subjectId: id } } });
    expect(clock.metAt).toBeNull();
    as(ids.md);
    const q = await getRecruitmentQueue();
    expect(q.success && q.data.requisitions.some((x) => x.id === id)).toBe(true);
    const waiting = await getMyHiringWaiting();
    expect(waiting?.requisitions).toBeGreaterThanOrEqual(1);
    expect(await getRecruitmentQueueCount()).toBe(waiting?.total);
    expect(await getMyRecruitmentPartCount()).toBe(waiting?.total);
    expect(q.success && q.data.waiting?.total).toBe(waiting?.total);
    // The Department Head finds it in their list without the hiring team's tools or ATS links.
    asHead();
    const list = await getRequisitions();
    expect(list.success && list.data.rows.some((x) => x.id === id)).toBe(true);
    expect(list.success && list.data.viewer).toEqual({ isHiringTeam: false, canOpenAts: false });
    expect(list.success && list.data.raise?.departments.map((d) => d.id)).toEqual([ids.dept]);
    // HR edits the opening's department text in the ATS: the requisition's chosen department still wins.
    await prisma.recJobOpening.update({ where: { id: r.jobOpeningId }, data: { department: `Front office ${U}` } });
    const detail = await getRequisitionDetail(id);
    expect(detail).toMatchObject({ success: true, data: { department: `Kitchen ${U}`, openingMadeForRequest: true, links: { candidates: false, opening: false } } });
    // Approved by management; the opening stays off the careers page until HR publishes.
    as(ids.md);
    expect(await decideRequisition({ id, decision: "APPROVE", note: "Go" })).toMatchObject({ success: true });
    expect((await prisma.recJobOpening.findUniqueOrThrow({ where: { id: r.jobOpeningId } })).status).toBe("ON_HOLD");
    const raiserNotice = await prisma.hrOpsDelivery.findFirst({ where: { userId: ids.dh, entityType: "RecRequisitionRaiser", entityId: id } });
    expect(raiserNotice).not.toBeNull();
    as(ids.hr);
    expect(await setRequisitionStep({ id, step: "JD_FINALISED" })).toMatchObject({ success: true });
    expect(await setRequisitionStep({ id, step: "PUBLISHED" })).toMatchObject({ success: true });
    expect((await prisma.recJobOpening.findUniqueOrThrow({ where: { id: r.jobOpeningId } })).status).toBe("IN_PROGRESS");
    // HR sees ATS links on the same page.
    expect(await getRequisitionDetail(id)).toMatchObject({ success: true, data: { links: { candidates: true, opening: true } } });

    // A declined request closes the opening made for it.
    asHead();
    const second = await raiseRequisition({ ...request, role: `Kitchen steward ${U}`, positions: 1 });
    const sid = second.success ? second.data.id : "";
    as(ids.mgmt2);
    expect(await decideRequisition({ id: sid, decision: "DECLINE", note: "Not this quarter" })).toMatchObject({ success: true });
    const declined = await prisma.recRequisition.findUniqueOrThrow({ where: { id: sid }, include: { jobOpening: true } });
    expect(declined.status).toBe("CANCELLED");
    expect(declined.jobOpening.status).toBe("CANCELLED");

    // Raising from an existing opening still works; its department text is matched ignoring case and spacing.
    const o = await opening("Tandoor chef", `  kitchen   ${U} `);
    asHead();
    const fromOpening = await raiseRequisition({ jobOpeningId: o.id, band: "B", urgency: "NORMAL", complexity: "STANDARD", ownerUserId: ids.hr, reason: "The tandoor station has no cover on weekends" });
    expect(fromOpening).toMatchObject({ success: true });
    const fo = await prisma.recRequisition.findUniqueOrThrow({ where: { id: fromOpening.success ? fromOpening.data.id : "" }, include: { events: true } });
    expect(fo.departmentId).toBe(ids.dept);
    expect(fo.events.some((e) => e.kind === "OPENING_CREATED")).toBe(false);
  }, T);
});

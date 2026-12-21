// HR-ops Phase 4 (recruitment) against a real Postgres. AC 9: a breached
// deadline and an inactive requisition are flagged and messaged, and running
// the job twice creates nothing twice. AC 10: a conflicted person is refused
// when they evaluate or approve — founders included; the approver must be
// unconflicted; when the MD is conflicted another Management holder approves,
// and with nobody left the approval stays blocked (open item 1). The stage
// history is append-only and an application's stage can't change without it.
// Far-past dates stand for "breached", far-future for "not yet", because the
// guards stamp times from the database's real clock. Synthetic data only.
// *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { prisma } from "@/lib/prisma";
import { installHrOpsGuards } from "./db-guards";
import { enqueue } from "./server/engine-runner";
import { evaluateRecruitmentAll, recordAdded } from "./server/recruitment";
import {
  declareRelationship,
  decideRecApproval,
  decideRequisition,
  moveCandidateStage,
  raiseRequisition,
  requestOfferApprovals,
  setOfferSelectionReason,
  submitScorecard,
} from "@/actions/hr-ops-recruitment.actions";
import { setInterviewOutcome } from "@/actions/recruit-candidate.actions";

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
const ids = { entity: "", code: "", md: "", mgmt2: "", hr: "", recruiter: "", mgr: "", interviewer: "" };
const as = (userId: string) => { session.user = { id: userId, role: "HR_MANAGER", name: "Test" }; };

async function opening(title: string) {
  return prisma.recJobOpening.create({ data: { entityId: ids.code, postingTitle: `${title} ${U}`, numberOfPositions: 1 } });
}
async function candidate(first: string, extra: object = {}) {
  return prisma.recCandidate.create({ data: { entityId: ids.code, firstName: first, lastName: `Test${U}`, source: "LinkedIn", ...extra } });
}
/** A requisition approved by the MD with the deadlines given (the DB stamps the approval time itself). */
async function approvedRequisition(title: string, dues: { shortlistDueAt: Date; offerDueAt: Date; joinDueAt: Date }) {
  const o = await opening(title);
  const r = await prisma.recRequisition.create({ data: { jobOpeningId: o.id, legalEntityId: ids.entity, band: "A", ownerUserId: ids.hr, reason: "Synthetic test requisition", raisedById: ids.hr } });
  await prisma.recRequisition.update({ where: { id: r.id }, data: { status: "APPROVED", approvedAt: new Date(), decidedById: ids.md, policyKey: "A|*|*", shortlistDays: 2, offerDays: 5, joinDays: 7, clockStartAt: new Date(), ...dues } });
  return { opening: o, requisition: r };
}

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  ids.code = `R${U}`;
  ids.entity = (await prisma.legalEntity.create({ data: { name: `Recruit Co ${U}`, shortCode: ids.code } })).id;
  const users = await Promise.all(["md", "mgmt2", "hr", "recruiter", "mgr", "interviewer"].map((t) => prisma.user.create({ data: { email: `recruit-${t}-${U}@test.local`, name: `Recruit ${t}`, role: "HR_MANAGER" } })));
  [ids.md, ids.mgmt2, ids.hr, ids.recruiter, ids.mgr, ids.interviewer] = users.map((u) => u.id);
  const mgrEmp = await prisma.employee.create({ data: { empCode: `RM-${U}`, firstName: "Mira", lastName: "Manager", legalEntityId: ids.entity, userId: ids.mgr } });
  await prisma.employee.create({ data: { empCode: `RH-${U}`, firstName: "Hema", lastName: "Owner", legalEntityId: ids.entity, userId: ids.hr, reportingManagerId: mgrEmp.id, phone: "+91 90000 11111" } });
  await prisma.hrOpsRoleGrant.createMany({
    data: [
      { userId: ids.md, role: "CEO", legalEntityId: ids.entity },
      { userId: ids.mgmt2, role: "MANAGEMENT", legalEntityId: ids.entity },
      { userId: ids.hr, role: "HR_HEAD", legalEntityId: ids.entity },
      { userId: ids.recruiter, role: "RECRUITER", legalEntityId: ids.entity },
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
    const late = await approvedRequisition("Steward late", { shortlistDueAt: ist("2020-01-02T23:59:00"), offerDueAt: ist("2020-01-05T23:59:00"), joinDueAt: ist("2020-01-07T23:59:00") });
    const fresh = await approvedRequisition("Steward fresh", { shortlistDueAt: ist("2099-01-02T23:59:00"), offerDueAt: ist("2099-01-05T23:59:00"), joinDueAt: ist("2099-01-07T23:59:00") });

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
    const k1 = await enqueue(first.messages, now);
    const before = await prisma.hrOpsDelivery.count({ where: { dedupeKey: { in: k1 } } });
    await enqueue(second.messages, now);
    expect(await prisma.hrOpsDelivery.count({ where: { dedupeKey: { in: k1 } } })).toBe(before);

    // Inactivity: nothing meaningful for 3 working days → flagged (seen from the far future).
    const future = ist("2099-03-02T12:00:00");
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
    const { opening: o } = await approvedRequisition("Cashier", { shortlistDueAt: ist("2099-01-02T23:59:00"), offerDueAt: ist("2099-01-05T23:59:00"), joinDueAt: ist("2099-01-07T23:59:00") });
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
    const { opening: o } = await approvedRequisition("Chef", { shortlistDueAt: ist("2099-01-02T23:59:00"), offerDueAt: ist("2099-01-05T23:59:00"), joinDueAt: ist("2099-01-07T23:59:00") });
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
    const { opening: o } = await approvedRequisition("Sous chef", { shortlistDueAt: ist("2099-01-02T23:59:00"), offerDueAt: ist("2099-01-05T23:59:00"), joinDueAt: ist("2099-01-07T23:59:00") });
    const c = await candidate("Divya");
    await prisma.recApplication.create({ data: { candidateId: c.id, jobOpeningId: o.id } });
    const offer = await prisma.recOffer.create({ data: { candidateId: c.id, jobOpeningId: o.id, ctc: 480000 } });
    as(ids.hr);
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "NONE" });
    expect(await setOfferSelectionReason({ offerId: offer.id, reason: "Strongest tasting round and venue experience" })).toMatchObject({ success: true });
    // The MD declares a relationship: conflicted.
    as(ids.md);
    await declareRelationship({ candidateId: c.id, context: "OFFER", relationship: "PERSONAL", detail: "Family friend" });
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
});

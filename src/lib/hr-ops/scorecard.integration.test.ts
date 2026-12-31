// HR-ops Phase 5 (quality of hire, scorecard, integrity) against a real
// Postgres. AC 11: a hire from a candidate gets its link and all six review
// milestones at once; running the sweep again creates nothing; an overdue
// review reminds its owner; attendance and retention fill in from the system;
// the new employee never sees their own review; a submitted review is locked.
// AC 12: a seeded month is stored as a snapshot and recalculated two ways —
// from its stored inputs and from the source records again — and both match,
// with half points, a pass/fail KPI, a management delay taken off the clock
// and KPIs with no data; every record behind a number exists. An upheld
// dispute and a confirmed flag each make a new revision; the old stays.
// Snapshots are idempotent and the Phase 5 records are append-only or locked.
// Review D3 (D118): a dispute or a flag changes only its own KPI's fact, and a
// flag only about the person scored; a flag kind that scores nothing makes no
// revision. Review A1/A2/D7: a grievance about the viewer is hidden from them,
// nobody decides their own probation, and the HR head's own entries wait for
// management.
//
// The AC 12 month is the current one, scored "as of" 90 minutes ahead,
// because management clocks always start at the database's time. Run within
// 90 minutes of a month's end, the seeded deadlines can straddle two months.
// Synthetic data only. *_test databases only.
import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session: { user: { id: string; role: string; name: string } | null } = { user: null };
vi.mock("@/../auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { prisma } from "@/lib/prisma";
import { installHrOpsGuards } from "./db-guards";
import { istDayKey } from "./calendar";
import { REVIEW_MILESTONES, reviewDueAt } from "./quality-of-hire";
import type { Ref, ScorecardResult } from "./scorecard";
import { readStoredInputs } from "./scorecard-io";
import { hookEmployeeFromCandidate } from "./server/recruit-hooks";
import { hireReviewMessages, scheduleHireReviews } from "./server/hire-reviews";
import { rowIdOf, scorecardSubject } from "./server/scorecard-data";
import { recalculateAndCompare, takeSnapshot } from "./server/scorecard-jobs";
import { SETTING_KEYS } from "./server/settings";
import { decideScoreDispute, getScorecard, raiseScoreDispute, recalculateScorecard } from "@/actions/hr-ops-scorecard.actions";
import { explainIntegrityFlag, reviewIntegrityFlag } from "@/actions/hr-ops-integrity.actions";
import { addReviewCorrection, getHireReview, submitHireReview } from "@/actions/hr-ops-reviews.actions";
import { markFilingFiled } from "@/actions/hr-ops-records.actions";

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
const T = 90_000;
const MIN = 60_000;
const DAY = 86_400_000;
const ids = { entity: "", code: "", md: "", hr: "", mgr: "", newbie: "", other: "", hrEmp: "", mgrEmp: "", otherEmp: "" };
const as = (userId: string) => { session.user = { id: userId, role: "HR_MANAGER", name: "Test" }; };

async function opening(title: string) {
  return prisma.recJobOpening.create({ data: { entityId: ids.code, postingTitle: `${title} ${U}`, numberOfPositions: 1 } });
}

/** An approved band-A requisition whose clock starts now; deadlines minutes ahead. */
async function requisition(title: string, joinInMin: number) {
  const o = await opening(title);
  const r = await prisma.recRequisition.create({ data: { jobOpeningId: o.id, legalEntityId: ids.entity, band: "A", ownerUserId: ids.hr, reason: "Synthetic scorecard requisition", raisedById: ids.hr } });
  const start = new Date();
  await prisma.recRequisition.update({
    where: { id: r.id },
    data: { status: "APPROVED", approvedAt: new Date(), decidedById: ids.md, policyKey: "A|*|*", shortlistDays: 1, offerDays: 1, joinDays: 1, clockStartAt: start, shortlistDueAt: new Date(start.getTime() + 5 * MIN), offerDueAt: new Date(start.getTime() + 10 * MIN), joinDueAt: new Date(start.getTime() + joinInMin * MIN) },
  });
  return { opening: o, id: r.id, start };
}

type Delegate = { findUnique: (a: { where: { id: string } }) => Promise<unknown> };
function collectRefs(x: unknown, out: Ref[] = []): Ref[] {
  if (Array.isArray(x)) x.forEach((y) => collectRefs(y, out));
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.type === "string" && typeof o.id === "string" && Object.keys(o).every((k) => ["type", "id", "label"].includes(k))) out.push(o as unknown as Ref);
    else Object.values(o).forEach((y) => collectRefs(y, out));
  }
  return out;
}

beforeAll(async () => {
  if (!IS_TEST_DB) return;
  await installHrOpsGuards(prisma);
  ids.code = `S${U}`;
  ids.entity = (await prisma.legalEntity.create({ data: { name: `Score Co ${U}`, shortCode: ids.code } })).id;
  const users = await Promise.all(["md", "hr", "mgr", "newbie", "other"].map((t) => prisma.user.create({ data: { email: `score-${t}-${U}@test.local`, name: `Score ${t}`, role: "HR_MANAGER" } })));
  [ids.md, ids.hr, ids.mgr, ids.newbie, ids.other] = users.map((u) => u.id);
  ids.mgrEmp = (await prisma.employee.create({ data: { empCode: `SM-${U}`, firstName: "Maya", lastName: "Lead", legalEntityId: ids.entity, userId: ids.mgr } })).id;
  ids.hrEmp = (await prisma.employee.create({ data: { empCode: `SH-${U}`, firstName: "Hari", lastName: "Head", legalEntityId: ids.entity, userId: ids.hr } })).id;
  ids.otherEmp = (await prisma.employee.create({ data: { empCode: `SO-${U}`, firstName: "Omar", lastName: "Other", legalEntityId: ids.entity, userId: ids.other } })).id;
  await prisma.hrOpsRoleGrant.createMany({
    data: [
      { userId: ids.md, role: "CEO", legalEntityId: ids.entity },
      { userId: ids.hr, role: "HR_HEAD", legalEntityId: ids.entity },
    ],
  });
  for (const key of ["hire_reviews", "scorecard", "integrity"]) await prisma.hrOpsFlag.upsert({ where: { key }, create: { key, enabled: true }, update: { enabled: true } });
  // Reviews "switched on" a month ago, so a joiner from ten days ago gets every milestone (D102).
  const started = new Date(Date.now() - 30 * DAY).toISOString();
  await prisma.hrOpsSetting.upsert({ where: { key: SETTING_KEYS.reviewsStartedAt }, create: { key: SETTING_KEYS.reviewsStartedAt, value: started }, update: { value: started } });
}, T);

afterAll(async () => {
  if (!IS_TEST_DB) return;
  session.user = null;
  await prisma.$disconnect();
});

describe("HR-ops quality of hire (AC 11, real DB)", () => {
  it("a hire from a candidate is linked and gets all six reviews at once; a second run creates nothing", async () => {
    const req = await requisition("Banquet steward", 60 * 24 * 30);
    const cand = await prisma.recCandidate.create({ data: { entityId: ids.code, firstName: "Nila", lastName: `Hire${U}`, source: "Referral" } });
    const app = await prisma.recApplication.create({ data: { candidateId: cand.id, jobOpeningId: req.opening.id } });
    const offer = await prisma.recOffer.create({ data: { candidateId: cand.id, jobOpeningId: req.opening.id, ctc: 300000, status: "ACCEPTED" } });
    const joined = new Date(`${istDayKey(new Date())}T00:00:00Z`);
    const emp = await prisma.employee.create({ data: { empCode: `SN-${U}`, firstName: "Nila", lastName: "Hire", legalEntityId: ids.entity, userId: ids.newbie, reportingManagerId: ids.mgrEmp, dateOfJoining: joined } });

    await hookEmployeeFromCandidate(emp.id, cand.id, ids.hr);
    const link = await prisma.hrHireLink.findUniqueOrThrow({ where: { employeeId: emp.id } });
    expect(link).toMatchObject({ candidateId: cand.id, applicationId: app.id, requisitionId: req.id, offerId: offer.id, recruiterUserId: ids.hr, source: "Referral" });
    const reviews = await prisma.hrHireReview.findMany({ where: { employeeId: emp.id }, orderBy: { milestoneDay: "asc" } });
    expect(reviews.map((r) => r.milestoneDay)).toEqual([...REVIEW_MILESTONES]);
    expect(reviews.every((r) => r.ownerEmployeeId === ids.mgrEmp)).toBe(true);
    expect(reviews.map((r) => r.form)).toEqual(["SHORT", "SHORT", "FULL", "FULL", "FULL", "FULL"]);
    for (const r of reviews) expect(r.dueAt.getTime()).toBe(reviewDueAt(joined, r.milestoneDay).getTime());

    // Idempotent: the hook and the sweep again create nothing.
    await hookEmployeeFromCandidate(emp.id, cand.id, ids.hr);
    expect(await scheduleHireReviews(new Date(), [emp.id])).toBe(0);
    expect(await prisma.hrHireReview.count({ where: { employeeId: emp.id } })).toBe(6);
    expect(await prisma.hrHireLink.count({ where: { employeeId: emp.id } })).toBe(1);
    // The milestones are fixed; reviews and links are never deleted.
    await expect(prisma.hrHireReview.update({ where: { id: reviews[0].id }, data: { dueAt: new Date() } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrHireReview.delete({ where: { id: reviews[0].id } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrHireLink.delete({ where: { id: link.id } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("an overdue review reminds its owner; attendance and retention fill in; the new employee never sees it; submitted = locked", async () => {
    const joined = new Date(`${istDayKey(new Date(Date.now() - 10 * DAY))}T00:00:00Z`);
    const emp = await prisma.employee.create({ data: { empCode: `SL-${U}`, firstName: "Lata", lastName: "Late", legalEntityId: ids.entity, reportingManagerId: ids.mgrEmp, dateOfJoining: joined } });
    expect(await scheduleHireReviews(new Date(), [emp.id])).toBe(6);
    const day7 = await prisma.hrHireReview.findUniqueOrThrow({ where: { employeeId_milestoneDay: { employeeId: emp.id, milestoneDay: 7 } } });
    expect(day7.dueAt.getTime()).toBeLessThan(Date.now());

    const msgs = await hireReviewMessages(new Date());
    expect(msgs.some((m) => m.entityId === day7.id && m.userId === ids.mgr && m.kind === "REMINDER")).toBe(true);

    // Attendance: 3 present, 1 absent, 1 weekly off (not counted) → 75%.
    const days = [1, 2, 3, 4, 5].map((n) => new Date(joined.getTime() + n * DAY));
    const statuses = ["PRESENT", "PRESENT", "ABSENT", "WEEKEND", "PRESENT"] as const;
    await prisma.attendanceRecord.createMany({ data: days.map((date, n) => ({ employeeId: emp.id, date, status: statuses[n] })) });

    as(ids.other);
    expect(await getHireReview(day7.id)).toMatchObject({ success: false });
    expect(await submitHireReview({ id: day7.id, answers: { behaviour: 4, reliability: 4, settling: 3 } })).toMatchObject({ success: false });
    as(ids.mgr);
    expect(await submitHireReview({ id: day7.id, answers: { behaviour: 4, reliability: 4, settling: 3, attendance: 100 } })).toMatchObject({ success: false, error: expect.stringMatching(/system data/) });
    expect(await submitHireReview({ id: day7.id, answers: { behaviour: 4, reliability: 4, settling: 3 } })).toMatchObject({ success: true });
    const done = await prisma.hrHireReview.findUniqueOrThrow({ where: { id: day7.id } });
    expect(done.submittedById).toBe(ids.mgr);
    expect((done.system as { attendance: { value: number }; retention: { value: string } }).attendance.value).toBe(75);
    expect((done.system as { retention: { value: string } }).retention.value).toBe("EMPLOYED");
    // Locked: a second submission and a direct edit are refused; a correction is added beside it.
    expect(await submitHireReview({ id: day7.id, answers: { behaviour: 5, reliability: 5, settling: 5 } })).toMatchObject({ success: false });
    await expect(prisma.hrHireReview.update({ where: { id: day7.id }, data: { overall: "MEETS" } })).rejects.toThrow(/locked/);
    expect(await addReviewCorrection({ id: day7.id, note: "Settling score meant 4, typed 3 by mistake" })).toMatchObject({ success: true });
    const appendix = await prisma.hrHireReviewAppendix.findFirstOrThrow({ where: { reviewId: day7.id } });
    await expect(prisma.hrHireReviewAppendix.update({ where: { id: appendix.id }, data: { note: "changed" } })).rejects.toThrow(/HROPS_GUARD/);

    // The day-30 review may not be answered before its own form allows: "Confirm" only from day 90.
    const day30 = await prisma.hrHireReview.findUniqueOrThrow({ where: { employeeId_milestoneDay: { employeeId: emp.id, milestoneDay: 30 } } });
    const full = { jobKnowledge: 3, productivity: 3, qualityOfWork: 3, behaviour: 3, reliability: 3, targets: 3, overall: "MEETS" };
    expect(await submitHireReview({ id: day30.id, answers: { ...full, probation: "CONFIRM" } })).toMatchObject({ success: false, error: expect.stringMatching(/day 90/) });
  }, T);

  it("the new employee never sees their own review", async () => {
    const emp = await prisma.employee.findFirstOrThrow({ where: { userId: ids.newbie } });
    const r = await prisma.hrHireReview.findFirstOrThrow({ where: { employeeId: emp.id } });
    as(ids.newbie);
    expect(await getHireReview(r.id)).toMatchObject({ success: false });
  }, T);
});

describe("HR-ops scorecard (AC 12, real DB)", () => {
  const t0 = new Date();
  const asOf = new Date(t0.getTime() + 90 * MIN);
  const period = istDayKey(asOf).slice(0, 7);
  const state = { snap1: "", missedReq: "", metReq: "", delayedReq: "", clock: "", filing: "" };

  it("a seeded month is snapshotted once, and recalculating it from the stored inputs and from the source records matches", async () => {
    // KPI 1: five positions due this month — three on time, one late only by management delay (taken off), one missed → 80% → half points.
    for (let n = 0; n < 3; n++) {
      const r = await requisition(`Waiter ${n}`, 30);
      await prisma.recRequisition.update({ where: { id: r.id }, data: { joinedAt: new Date(r.start.getTime() + 20 * MIN) } });
      if (n === 0) state.metReq = r.id;
    }
    const delayed = await requisition("Chef de partie", 65);
    state.delayedReq = delayed.id;
    // A management clock (owner: management) due an hour from now and never met: its overdue time is not HR's.
    const clock = await prisma.recManagementClock.create({ data: { requisitionId: delayed.id, kind: "INTERVIEW_SLOT", subjectId: `slot-${U}`, ownerUserId: null, startedAt: new Date(), dueAt: new Date(Date.now() + 60 * MIN) } });
    state.clock = clock.id;
    await prisma.recRequisition.update({ where: { id: delayed.id }, data: { joinedAt: new Date(delayed.start.getTime() + 80 * MIN) } });
    state.missedReq = (await requisition("Housekeeper", 30)).id;

    // KPI 6 (pass/fail): a filing due today, filed with proof.
    const filing = await prisma.hrStatutoryFiling.create({ data: { legalEntityId: ids.entity, kind: "PF", periodKey: period, dueDate: new Date(`${istDayKey(t0)}T00:00:00Z`), createdById: ids.hr } });
    state.filing = filing.id;
    as(ids.hr);
    // S-4: the proof's type is checked against its bytes — a page claiming to be a PDF is refused.
    expect(await markFilingFiled({ id: filing.id, file: { fileName: "pf-challan.pdf", mimeType: "application/pdf", data: `data:application/pdf;base64,${Buffer.from("<html>synthetic</html>").toString("base64")}` } })).toMatchObject({ success: false });
    expect(await markFilingFiled({ id: filing.id, file: { fileName: "pf-challan.pdf", mimeType: "application/pdf", data: "data:application/pdf;base64,JVBERi0xLjQKc3ludGhldGlj" } })).toMatchObject({ success: true });
    // Once filed it is locked; marking filed without proof is refused by the DB.
    await expect(prisma.hrStatutoryFiling.update({ where: { id: filing.id }, data: { note: "edit" } })).rejects.toThrow(/locked/);
    const bare = await prisma.hrStatutoryFiling.create({ data: { legalEntityId: ids.entity, kind: "ESI", periodKey: `1999-01`, dueDate: new Date("1999-01-15T00:00:00Z"), createdById: ids.hr } });
    await expect(prisma.hrStatutoryFiling.update({ where: { id: bare.id }, data: { filedAt: new Date(), filedById: ids.hr } })).rejects.toThrow(/HROPS_GUARD/);

    const subject = await scorecardSubject(ids.hrEmp);
    expect(subject?.companies).toEqual([ids.entity]);
    const snap = await takeSnapshot(subject!, period, asOf, ids.md);
    expect(snap).not.toBeNull();
    state.snap1 = snap!.id;
    // Idempotent: a second run stores nothing more.
    expect(await takeSnapshot(subject!, period, asOf, ids.md)).toBeNull();
    expect(await prisma.hrScorecardSnapshot.count({ where: { subjectEmployeeId: ids.hrEmp, periodKey: period } })).toBe(1);

    const result = snap!.result as unknown as ScorecardResult;
    const kpi = (k: string) => result.kpis.find((x) => x.key === k)!;
    const positions = kpi("positions_sla").parts[0];
    expect(positions).toMatchObject({ status: "MEASURED", value: 80, band: "HALF" });
    // D118: each fact has its own id — the join deadline is "<req>@join", the first shortlist "<req>@shortlist".
    expect(positions.excluded.some((e) => e.kind === "MANAGEMENT_DELAY" && e.item.id === `${delayed.id}@join` && e.by.some((b) => b.id === clock.id))).toBe(true);
    expect(positions.groups.flatMap((g) => g.refs).map((r) => r.id)).toEqual(expect.arrayContaining([`${state.metReq}@join`, `${state.delayedReq}@join`, `${state.missedReq}@join`]));
    const shortlistIds = kpi("shortlist").parts[0].groups.flatMap((g) => g.refs).map((r) => r.id);
    expect(shortlistIds).toEqual(expect.arrayContaining([`${state.missedReq}@shortlist`]));
    const statutory = kpi("statutory");
    expect(statutory.parts[0]).toMatchObject({ kind: "PASS_FAIL", status: "MEASURED", band: "FULL" });
    expect(statutory.earned).toBe(10);
    expect(kpi("reporting").status).toBe("NOT_MEASURED"); // no data: left out, its points spread
    expect(result.shadow).toBe(true); // no first live month set → shadow: no rating
    expect(result.rating).toBeNull();

    // AC 12: independent recalculation — from the stored inputs and from the source records — matches.
    const cmp = await recalculateAndCompare(snap!.id);
    expect(cmp).toEqual({ stored: [], sources: [] });

    // Every record behind a number exists.
    const refs = collectRefs(readStoredInputs(snap!.inputs).facts);
    expect(refs.length).toBeGreaterThan(5);
    const db = prisma as unknown as Record<string, Delegate>;
    for (const r of refs) {
      const d = db[r.type[0].toLowerCase() + r.type.slice(1)];
      expect(d, `no table for ${r.type}`).toBeDefined();
      expect(await d.findUnique({ where: { id: rowIdOf(r.id) } }), `${r.type} ${r.id}`).not.toBeNull();
    }

    // Snapshots and versions are append-only.
    await expect(prisma.hrScorecardSnapshot.update({ where: { id: snap!.id }, data: { score: 100 } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrScorecardSnapshot.delete({ where: { id: snap!.id } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrScorecardVersion.update({ where: { id: snap!.versionId }, data: { note: "edited" } })).rejects.toThrow(/HROPS_GUARD/);
  }, T);

  it("access: the subject and management see it, someone else doesn't; only the subject sees no shadow rating", async () => {
    as(ids.other);
    expect(await getScorecard({ employeeId: ids.hrEmp, periodKey: period })).toMatchObject({ success: false });
    as(ids.hr);
    const mine = await getScorecard({ employeeId: ids.hrEmp, periodKey: period });
    expect(mine.success && mine.data?.mode).toBe("STORED");
    expect(mine.success && mine.data?.result.shadowRating).toBeNull();
    expect(await recalculateScorecard(state.snap1)).toMatchObject({ success: true, data: { stored: [], sources: [] } });
  }, T);

  it("an upheld dispute makes a new revision (the old stays); the person scored can't decide it", async () => {
    as(ids.hr);
    expect(await raiseScoreDispute({ snapshotId: state.snap1, kind: "DISPUTE", kpiKey: "positions_sla", recordType: "RecRequisition", recordId: "not-in-this-month", reason: "This position isn't mine to fill" })).toMatchObject({ success: false });
    // The bare row id is not a fact of this month: a dispute names the fact (D118).
    expect(await raiseScoreDispute({ snapshotId: state.snap1, kind: "DISPUTE", kpiKey: "positions_sla", recordType: "RecRequisition", recordId: state.missedReq, reason: "This position isn't mine to fill" })).toMatchObject({ success: false });
    const raised = await raiseScoreDispute({ snapshotId: state.snap1, kind: "DISPUTE", kpiKey: "positions_sla", recordType: "RecRequisition", recordId: `${state.missedReq}@join`, reason: "The department withdrew this position before its deadline" });
    expect(raised.success).toBe(true);
    const disputeId = raised.success ? raised.data.id : "";
    expect(await raiseScoreDispute({ snapshotId: state.snap1, kind: "EXPLANATION", kpiKey: "statutory", reason: "Filed on the portal the day the challan opened" })).toMatchObject({ success: true });
    expect((await prisma.hrScoreDispute.findFirstOrThrow({ where: { kind: "EXPLANATION", snapshotId: state.snap1 } })).status).toBe("NOTED");
    // The person scored can't decide their own dispute — in the action or in the DB.
    expect(await decideScoreDispute({ disputeId, outcome: "UPHELD", note: "Deciding my own dispute" })).toMatchObject({ success: false });
    await expect(prisma.hrScoreDispute.update({ where: { id: disputeId }, data: { status: "UPHELD", decidedById: ids.hr, decisionNote: "Own decision attempt" } })).rejects.toThrow(/HROPS_GUARD/);

    as(ids.md);
    const decided = await decideScoreDispute({ disputeId, outcome: "UPHELD", note: "Withdrawal confirmed by the department head" });
    expect(decided.success && decided.data.newSnapshotId).toBeTruthy();
    const rev2 = await prisma.hrScorecardSnapshot.findUniqueOrThrow({ where: { id: (decided as { data: { newSnapshotId: string } }).data.newSnapshotId } });
    expect(rev2).toMatchObject({ revision: 2, supersedesId: state.snap1 });
    const r2 = rev2.result as unknown as ScorecardResult;
    expect(r2.kpis.find((k) => k.key === "positions_sla")!.parts[0]).toMatchObject({ value: 100, band: "FULL" });
    expect(r2.disputesApplied).toEqual([expect.objectContaining({ disputeId, recordId: `${state.missedReq}@join`, kpiKey: "positions_sla" })]);
    // Revision 1 is untouched; the dispute is decided once.
    const r1 = (await prisma.hrScorecardSnapshot.findUniqueOrThrow({ where: { id: state.snap1 } })).result as unknown as ScorecardResult;
    expect(r1.kpis.find((k) => k.key === "positions_sla")!.parts[0].value).toBe(80);
    // D3: the upheld positions dispute does not touch KPI 3a, which counts the same requisition's first shortlist.
    const shortlist = (r: ScorecardResult) => r.kpis.find((k) => k.key === "shortlist")!.parts[0];
    expect(shortlist(r2)).toMatchObject({ value: shortlist(r1).value, numerator: shortlist(r1).numerator, denominator: shortlist(r1).denominator });
    expect(shortlist(r2).groups.flatMap((g) => g.refs).map((x) => x.id)).toEqual(shortlist(r1).groups.flatMap((g) => g.refs).map((x) => x.id));
    expect(await decideScoreDispute({ disputeId, outcome: "REJECTED", note: "Changing my mind later" })).toMatchObject({ success: false });
    await expect(prisma.hrScoreDispute.delete({ where: { id: disputeId } })).rejects.toThrow(/HROPS_GUARD/);
    expect(await recalculateAndCompare(rev2.id)).toEqual({ stored: [], sources: [] });
  }, T);

  it("D3: a confirmed flag about someone else, or of a kind that scores nothing, changes nothing", async () => {
    const before = await prisma.hrScorecardSnapshot.count({ where: { subjectEmployeeId: ids.hrEmp, periodKey: period } });
    // A bulk change by another person that touched the HR head's requisition: not about the HR head.
    const aboutOther = await prisma.hrIntegrityFlag.create({
      data: { dedupeKey: `TEST-OTHER:${U}`, kind: "BULK_UPDATE", severity: "LOW", subjectUserId: ids.other, subjectEmployeeId: ids.otherEmp, legalEntityId: ids.entity, title: "Needs review: synthetic", detail: "Synthetic test flag", evidence: [], recordIds: [state.metReq] },
    });
    // "No progress" on a requisition is about the work, not the HR head's records: it scores no KPI (FLAG_KPI_SCOPE).
    const noProgress = await prisma.hrIntegrityFlag.create({
      data: { dedupeKey: `TEST-NOPROG:${U}`, kind: "RECRUITMENT_NO_PROGRESS", severity: "LOW", subjectUserId: ids.hr, subjectEmployeeId: ids.hrEmp, legalEntityId: ids.entity, title: "Needs review: synthetic", detail: "Synthetic test flag", evidence: [], recordIds: [state.metReq] },
    });
    as(ids.md);
    expect(await reviewIntegrityFlag({ flagId: aboutOther.id, outcome: "CONFIRMED", note: "Synthetic: confirmed bulk change by someone else" })).toMatchObject({ success: true, data: { revisedSnapshots: 0 } });
    expect(await reviewIntegrityFlag({ flagId: noProgress.id, outcome: "CONFIRMED", note: "Synthetic: confirmed slow requisition" })).toMatchObject({ success: true, data: { revisedSnapshots: 0 } });
    expect(await prisma.hrScorecardSnapshot.count({ where: { subjectEmployeeId: ids.hrEmp, periodKey: period } })).toBe(before);
    // A3: the person a flag is about sees it, by their employee record as well as their login.
    as(ids.hr);
    const { listIntegrityFlags } = await import("@/actions/hr-ops-integrity.actions");
    const mine = await listIntegrityFlags({ flagId: noProgress.id });
    expect(mine.success && mine.data.map((f) => f.id)).toEqual([noProgress.id]);
    const notMine = await listIntegrityFlags({ flagId: aboutOther.id });
    expect(notMine.success && notMine.data).toEqual([]);
  }, T);

  it("only a confirmed integrity flag changes the score, through a new revision; the person concerned explains but never reviews", async () => {
    const flag = await prisma.hrIntegrityFlag.create({
      data: { dedupeKey: `TEST:${U}`, kind: "BULK_UPDATE", severity: "LOW", subjectUserId: ids.hr, subjectEmployeeId: ids.hrEmp, legalEntityId: ids.entity, title: "Needs review: synthetic", detail: "Synthetic test flag", evidence: [], recordIds: [state.metReq] },
    });
    as(ids.hr);
    expect(await reviewIntegrityFlag({ flagId: flag.id, outcome: "EXPLAINED", note: "Reviewing my own flag" })).toMatchObject({ success: false });
    expect(await explainIntegrityFlag({ flagId: flag.id, note: "The joining date was entered from the signed letter" })).toMatchObject({ success: true });
    expect(await explainIntegrityFlag({ flagId: flag.id, note: "A second explanation" })).toMatchObject({ success: false });
    await expect(prisma.hrIntegrityFlag.update({ where: { id: flag.id }, data: { detail: "rewritten" } })).rejects.toThrow(/HROPS_GUARD/);

    as(ids.md);
    const before = await prisma.hrScorecardSnapshot.count({ where: { subjectEmployeeId: ids.hrEmp, periodKey: period } });
    const reviewed = await reviewIntegrityFlag({ flagId: flag.id, outcome: "CONFIRMED", note: "Joining date did not match the attendance record" });
    expect(reviewed).toMatchObject({ success: true, data: { revisedSnapshots: 1 } });
    expect(await prisma.hrScorecardSnapshot.count({ where: { subjectEmployeeId: ids.hrEmp, periodKey: period } })).toBe(before + 1);
    const rev3 = await prisma.hrScorecardSnapshot.findFirstOrThrow({ where: { subjectEmployeeId: ids.hrEmp, periodKey: period }, orderBy: { revision: "desc" } });
    const r3 = rev3.result as unknown as ScorecardResult;
    // The row id matches each of that requisition's facts, in the KPIs this kind applies to (all, for a bulk change).
    expect(r3.integrityApplied).toEqual(expect.arrayContaining([expect.objectContaining({ flagId: flag.id, recordId: `${state.metReq}@join`, kpiKey: "positions_sla" })]));
    expect(r3.integrityApplied.every((x) => x.flagId === flag.id)).toBe(true); // the two flags above never apply
    const flagged = r3.kpis.find((k) => k.key === "positions_sla")!.parts[0].excluded.find((e) => e.kind === "INTEGRITY_CONFIRMED");
    expect(flagged?.by).toEqual([{ type: "HrIntegrityFlag", id: flag.id, label: expect.any(String) }]);
    expect(r3.disputesApplied.length).toBeGreaterThan(0); // the upheld dispute carries into every later revision
    expect(await reviewIntegrityFlag({ flagId: flag.id, outcome: "EXPLAINED", note: "Second review attempt" })).toMatchObject({ success: false });
    await expect(prisma.hrIntegrityFlag.delete({ where: { id: flag.id } })).rejects.toThrow(/HROPS_GUARD/);
    expect(await recalculateAndCompare(rev3.id)).toEqual({ stored: [], sources: [] });
  }, T);

  it("a recorded grievance never changes what was raised and closes once; POSH is the committee's only", async () => {
    const g = await prisma.hrGrievance.create({ data: { legalEntityId: ids.entity, type: "GENERAL", summary: "Synthetic: shift roster concern", dueAt: new Date(Date.now() + 7 * DAY), recordedById: ids.hr } });
    await expect(prisma.hrGrievance.update({ where: { id: g.id }, data: { summary: "softened" } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrGrievance.update({ where: { id: g.id }, data: { type: "POSH" } })).rejects.toThrow(/HROPS_GUARD/);
    await prisma.hrGrievance.update({ where: { id: g.id }, data: { closedAt: new Date(), closedById: ids.hr, outcomeNote: "Roster changed after a meeting" } });
    await expect(prisma.hrGrievance.update({ where: { id: g.id }, data: { outcomeNote: "rewritten" } })).rejects.toThrow(/HROPS_GUARD/);
    const { recordGrievance } = await import("@/actions/hr-ops-records.actions");
    as(ids.md); // CEO: grievances yes, POSH no
    expect(await recordGrievance({ legalEntityId: ids.entity, type: "POSH", summary: "Synthetic complaint text" })).toMatchObject({ success: false });
  }, T);

  it("A1: a grievance about the viewer is neither listed for them nor closable by them; the view is logged", async () => {
    const { closeGrievance, getRecordsPage } = await import("@/actions/hr-ops-records.actions");
    const about = await prisma.hrGrievance.create({ data: { legalEntityId: ids.entity, type: "GENERAL", summary: "Synthetic: about the HR head", aboutEmployeeId: ids.hrEmp, dueAt: new Date(Date.now() + 7 * DAY), recordedById: ids.md } });
    as(ids.hr);
    const page = await getRecordsPage();
    expect(page.success).toBe(true);
    expect(page.success && page.data.grievances.some((g) => g.id === about.id)).toBe(false);
    expect(await closeGrievance({ id: about.id, outcomeNote: "Closing my own grievance" })).toMatchObject({ success: false });
    as(ids.md);
    const seen = await getRecordsPage({ ids: [about.id] });
    expect(seen.success && seen.data.grievances.map((g) => g.id)).toEqual([about.id]);
    const log = await prisma.hrOpsAuditEvent.findFirst({ where: { actorId: ids.md, action: "VIEWED", entityType: "HrGrievance" }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(log?.newValue)).toContain(about.id);
    expect(JSON.stringify(log?.newValue)).not.toContain("Synthetic: about"); // ids only, never the text
  }, T);

  it("A2: nobody decides their own probation, nor someone above them — in the action and in the DB", async () => {
    const { decideProbation } = await import("@/actions/hr-ops-records.actions");
    const prob = await prisma.hrEmployeeProbation.create({ data: { employeeId: ids.hrEmp, legalEntityId: ids.entity, probationEndDate: new Date(Date.now() - DAY), createdById: ids.md } });
    as(ids.hr);
    expect(await decideProbation({ employeeId: ids.hrEmp, outcome: "CONFIRMED", note: "Confirming myself" })).toMatchObject({ success: false });
    await expect(prisma.hrEmployeeProbation.update({ where: { id: prob.id }, data: { outcome: "CONFIRMED", decidedById: ids.hr } })).rejects.toThrow(/reporting line/);
    // Someone who reports to the employee can't either.
    await prisma.employee.update({ where: { id: ids.otherEmp }, data: { reportingManagerId: ids.hrEmp } });
    await expect(prisma.hrEmployeeProbation.update({ where: { id: prob.id }, data: { outcome: "CONFIRMED", decidedById: ids.other } })).rejects.toThrow(/reporting line/);
    await prisma.hrEmployeeProbation.update({ where: { id: prob.id }, data: { outcome: "CONFIRMED", decidedById: ids.md } });
  }, T);

  it("D7: the HR head's own disciplinary entry waits for management; only someone else confirms it, once", async () => {
    const { confirmHrRecord, recordGrievance } = await import("@/actions/hr-ops-records.actions");
    as(ids.hr);
    const r = await recordGrievance({ legalEntityId: ids.entity, type: "DISCIPLINE", summary: "Synthetic: late arrival pattern" });
    expect(r.success).toBe(true);
    const g = await prisma.hrGrievance.findFirstOrThrow({ where: { recordedById: ids.hr, type: "DISCIPLINE", summary: "Synthetic: late arrival pattern" } });
    expect(g).toMatchObject({ needsConfirmation: true, confirmedAt: null });
    expect(await confirmHrRecord({ kind: "GRIEVANCE", id: g.id })).toMatchObject({ success: false });
    await expect(prisma.hrGrievance.update({ where: { id: g.id }, data: { confirmedById: ids.hr } })).rejects.toThrow(/HROPS_GUARD/);
    await expect(prisma.hrGrievance.update({ where: { id: g.id }, data: { needsConfirmation: false } })).rejects.toThrow(/HROPS_GUARD/);
    as(ids.md);
    expect(await confirmHrRecord({ kind: "GRIEVANCE", id: g.id })).toMatchObject({ success: true });
    expect((await prisma.hrGrievance.findUniqueOrThrow({ where: { id: g.id } })).confirmedAt).not.toBeNull();
    expect(await confirmHrRecord({ kind: "GRIEVANCE", id: g.id })).toMatchObject({ success: false });
  }, T);
});

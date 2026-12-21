// ============================================================
// Hooks from the existing recruitment (ATS) actions into HR-ops Phase 4.
// With the "recruitment" switch off every hook does nothing and every gate
// allows — the ATS behaves exactly as before (spec 0.3). With it on:
//   • gates refuse a conflicted or undeclared person (spec 6.3), blind
//     scorecards replace the ATS's open rating box, and an offer is released
//     only when its prerequisites are met;
//   • hooks record the stage history and meaningful activity (spec 6.2) and
//     run the management clocks.
// Not a server-action module: nothing here is callable from a browser.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { ensureHrOpsGuards } from "../db-guards";
import { currentStage, isAboveBand, isExitStage, offerPrerequisites, scorecardVisibility, targetForLegacyPick, type LegacyAppStage, type OfferApprovalKind } from "../recruitment";
import { isHrOpsFlagOn } from "./flags";
import { recordHireLink, scheduleHireReviews } from "./hire-reviews";
import { applicationFor, autoAdvance, conflictedSet, fairHiringCheck, hireCheck, meetClock, moveStage, offerContext, offerFrameCheck, recordActivity, recordAdded, recordReferralConflict, recruitmentOn, scanHardMatches, startClock } from "./recruitment";

const safe = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    console.error(`[HR_OPS_RECRUIT] ${label}`, e);
    return fallback;
  }
};

async function on(): Promise<boolean> {
  if (!(await recruitmentOn())) return false;
  await ensureHrOpsGuards(prisma);
  return true;
}

/** A candidate was created (staff or public form): look for undeclared links; record a referral by an employee. */
export async function hookCandidateCreated(candidateId: string): Promise<void> {
  if (!(await on())) return;
  await safe("candidateCreated", async () => {
    await scanHardMatches([candidateId]);
    const c = await prisma.recCandidate.findUnique({ where: { id: candidateId }, select: { referredByEmployeeId: true } });
    if (c?.referredByEmployeeId) await recordReferralConflict(candidateId, c.referredByEmployeeId);
  }, undefined);
}

/** An application was created: the "candidate added" history row (meaningful activity). */
export async function hookApplicationCreated(applicationId: string, actorId: string | null, source: "LEGACY" | "PUBLIC"): Promise<void> {
  if (!(await on())) return;
  await recordAdded(applicationId, actorId, source);
}

/**
 * The ATS's stage menu on an application. Returns null when the ATS should do
 * its own update (switch off), or the outcome when HR-ops made the move.
 */
export async function hookLegacyAppStage(applicationId: string, picked: LegacyAppStage, actorId: string): Promise<{ ok: true } | { ok: false; error: string } | null> {
  if (!(await on())) return null;
  const app = await prisma.recApplication.findUnique({ where: { id: applicationId }, select: { stage: true, hrStage: true } });
  if (!app) return { ok: false, error: "Application not found." };
  const to = targetForLegacyPick(currentStage(app.hrStage, app.stage), picked);
  if (!to) return { ok: true };
  if (isExitStage(to)) return { ok: false, error: "Rejecting or archiving needs the reason — use the HR panel on the candidate's page." };
  const r = await moveStage({ applicationId, to, actorId, source: "LEGACY" });
  return r.ok ? { ok: true } : { ok: false, error: r.needsApproval ? `${r.error} (HR panel on the candidate's page)` : r.error };
}

/** Talent-pool stages that mean an offer or a hire: with the switch on they follow the offer and the hire, never a menu pick (S1). */
const POOL_STAGES_FROM_OFFER = ["OFFERED", "HIRED"];

/** The talent-pool stage on a candidate: a decision about them, so the fair-hiring check applies. */
export async function gateCandidatePoolStage(candidateId: string, actorId: string, stage: string): Promise<string | null> {
  if (!(await on())) return null;
  if (POOL_STAGES_FROM_OFFER.includes(stage)) {
    return "With recruitment accountability on, Offered and Hired follow the offer itself and the hire (Create employee) — they can't be set by hand.";
  }
  const err = await fairHiringCheck(actorId, candidateId, "EVALUATION");
  if (err) return err;
  await recordActivity({ candidateId, applicationId: null, kind: "POOL_STAGE", actorId, source: "LEGACY", note: `Talent-pool stage → ${stage}` });
  return null;
}

/** Scheduling an interview moves the candidate on: the scheduler must be free to evaluate (M4), and the interviewer must not be conflicted. */
export async function gateInterviewSchedule(candidateId: string, interviewerId: string | null, actorId: string): Promise<string | null> {
  if (!(await on())) return null;
  const own = await fairHiringCheck(actorId, candidateId, "EVALUATION");
  if (own) return own;
  if (interviewerId && (await conflictedSet(candidateId)).has(interviewerId)) {
    return "That interviewer has a declared or possible relationship with this candidate — pick someone independent.";
  }
  return null;
}

export async function hookInterviewScheduled(p: { candidateId: string; applicationId: string | null }): Promise<void> {
  if (!(await on())) return;
  await safe("interviewScheduled", async () => {
    const applicationId = p.applicationId ?? (await applicationFor(p.candidateId, null));
    if (!applicationId) return;
    await meetClock("INTERVIEW_SLOT", applicationId);
    await autoAdvance(applicationId, "INTERVIEW_SCHEDULED");
  }, undefined);
}

/** Recording an interview outcome: blind scorecards replace the ATS's rating and feedback; the person must be free to evaluate. */
export async function gateInterviewOutcome(p: { interviewId: string; actorId: string; rating?: number; feedback?: string }): Promise<string | null> {
  if (!(await on())) return null;
  const iv = await prisma.recInterview.findUnique({ where: { id: p.interviewId }, select: { candidateId: true, rating: true, feedback: true } });
  if (!iv) return "Interview not found.";
  // Only a new or changed rating/feedback is refused; one saved before the switch went on doesn't block a status change (L4).
  const newRating = typeof p.rating === "number" && p.rating > 0 && p.rating !== iv.rating;
  const newFeedback = p.feedback !== undefined && (p.feedback ?? "").trim() !== "" && (p.feedback ?? "").trim() !== (iv.feedback ?? "").trim();
  if (newRating || newFeedback) {
    return "Ratings and feedback now go on the interviewer's own scorecard (HR accountability → My part in hiring), so nobody sees others' scores first.";
  }
  return fairHiringCheck(p.actorId, iv.candidateId, "EVALUATION");
}

export async function hookInterviewOutcome(interviewId: string, status: string, actorId: string): Promise<void> {
  if (!(await on()) || status !== "COMPLETED") return;
  await safe("interviewOutcome", async () => {
    const iv = await prisma.recInterview.findUnique({ where: { id: interviewId }, select: { id: true, candidateId: true, applicationId: true, interviewerId: true } });
    if (!iv) return;
    // An interview booked without an application counts for the candidate's latest one, as when it was scheduled (L5).
    const applicationId = iv.applicationId ?? (await applicationFor(iv.candidateId, null));
    await recordActivity({ candidateId: iv.candidateId, applicationId, kind: "INTERVIEW_HELD", actorId, source: "LEGACY" });
    if (!applicationId) return;
    const req = (await prisma.recApplication.findUnique({ where: { id: applicationId }, select: { jobOpening: { select: { requisition: { select: { id: true } } } } } }))?.jobOpening.requisition;
    if (req && iv.interviewerId) {
      const written = await prisma.recScorecard.count({ where: { interviewId: iv.id, interviewerUserId: iv.interviewerId } });
      if (!written) await startClock({ requisitionId: req.id, kind: "FEEDBACK", subjectId: iv.id, ownerUserId: iv.interviewerId });
    }
    await autoAdvance(applicationId, "INTERVIEW_COMPLETED");
  }, undefined);
}

/**
 * Making an offer is negotiating: the person must be free and have re-declared
 * at the offer stage, and the offer must sit in a running hiring process for a
 * position the candidate applied to (S2) — so an offer can't borrow another
 * opening's higher band top.
 */
export async function gateOfferCreate(candidateId: string, jobOpeningId: string | null, actorId: string): Promise<string | null> {
  if (!(await on())) return null;
  return (await fairHiringCheck(actorId, candidateId, "OFFER")) ?? (await offerFrameCheck(candidateId, jobOpeningId));
}

export async function hookOfferCreated(p: { offerId: string; candidateId: string; jobOpeningId: string | null; actorId: string }): Promise<void> {
  if (!(await on())) return;
  await safe("offerCreated", async () => {
    await recordActivity({ candidateId: p.candidateId, applicationId: null, jobOpeningId: p.jobOpeningId, kind: "OFFER", actorId: p.actorId, source: "LEGACY", note: "Offer drafted" });
    const app = p.jobOpeningId ? await prisma.recApplication.findFirst({ where: { candidateId: p.candidateId, jobOpeningId: p.jobOpeningId }, select: { id: true } }) : null;
    if (app) await autoAdvance(app.id, "SALARY_NEGOTIATION");
  }, undefined);
}

/** What still stands between this offer and its release (spec 6.3). */
export async function offerReleaseGaps(offerId: string): Promise<{ missing: string[]; aboveBand: boolean } | null> {
  const ctx = await offerContext(offerId);
  if (!ctx) return null;
  const bandMax = ctx.requisition?.ctcBandMax != null ? Number(ctx.requisition.ctcBandMax) : null;
  const aboveBand = isAboveBand(Number(ctx.offer.ctc), bandMax);
  // Oldest first: the latest request's decision per kind wins (L3).
  const approvals: Partial<Record<OfferApprovalKind, string>> = {};
  for (const a of ctx.approvals) if (a.kind !== "SKIP_STAGE") approvals[a.kind] = a.status;
  const r = offerPrerequisites({ selectionReason: ctx.offer.selectionReason, approvals, aboveBand });
  return { missing: r.missing, aboveBand };
}

/** Changing an offer's status: deciding for the candidate. Releasing it (SENT) needs every prerequisite. */
export async function gateOfferStatus(offerId: string, next: string, actorId: string): Promise<string | null> {
  if (!(await on())) return null;
  const o = await prisma.recOffer.findUnique({ where: { id: offerId }, select: { candidateId: true, jobOpeningId: true } });
  if (!o) return "Offer not found.";
  const err = await fairHiringCheck(actorId, o.candidateId, "OFFER");
  if (err) return err;
  if (next === "SENT" || next === "ACCEPTED") {
    const frame = await offerFrameCheck(o.candidateId, o.jobOpeningId);
    if (frame) return frame;
  }
  if (next === "SENT") {
    const gaps = await offerReleaseGaps(offerId);
    if (gaps && gaps.missing.length) return `The offer can't be released yet. Still needed: ${gaps.missing.join(", ")}.`;
  }
  return null;
}

export async function hookOfferStatus(offerId: string, next: string, actorId: string): Promise<void> {
  if (!(await on())) return;
  await safe("offerStatus", async () => {
    const o = await prisma.recOffer.findUnique({ where: { id: offerId }, select: { candidateId: true, jobOpeningId: true } });
    if (!o) return;
    const app = o.jobOpeningId ? await prisma.recApplication.findFirst({ where: { candidateId: o.candidateId, jobOpeningId: o.jobOpeningId }, select: { id: true } }) : null;
    if (next === "SENT") {
      await recordActivity({ candidateId: o.candidateId, applicationId: app?.id ?? null, kind: "OFFER", actorId, source: "LEGACY", note: "Offer released" });
      if (app) await autoAdvance(app.id, "OFFER_RELEASED");
    }
    if (next === "ACCEPTED" && app) await autoAdvance(app.id, "OFFER_ACCEPTED");
  }, undefined);
}

/** Creating the employee: a decision (fair-hiring check), and only from an accepted offer inside a running hiring process (S1, S2). */
export async function gateHire(candidateId: string, actorId: string): Promise<string | null> {
  if (!(await on())) return null;
  return (await fairHiringCheck(actorId, candidateId, "OFFER")) ?? (await hireCheck(candidateId));
}

/**
 * The offer letter (L1): with the switch on, a letter whose offer-letter
 * approval isn't in yet prints as a draft. Null = the normal letter.
 */
export async function offerLetterDraftReason(offerId: string): Promise<string | null> {
  if (!(await recruitmentOn())) return null;
  const ctx = await offerContext(offerId);
  if (!ctx) return null;
  if (ctx.offer.status !== "DRAFT") return null;
  const letter = ctx.approvals.filter((a) => a.kind === "OFFER_LETTER").at(-1);
  return letter?.status === "APPROVED" ? "Not yet released to the candidate." : "The offer-letter approval isn't in yet — a preview for HR, not to be sent.";
}

/** Background checks and creating the employee are decisions about the candidate. */
export async function gateCandidateDecision(candidateId: string, actorId: string, context: "EVALUATION" | "OFFER"): Promise<string | null> {
  if (!(await on())) return null;
  return fairHiringCheck(actorId, candidateId, context);
}

/** Creating the employee record: the candidate joined — move every accepted application to JOINED. */
export async function hookHired(candidateId: string, actorId: string): Promise<void> {
  if (!(await on())) return;
  await safe("hired", async () => {
    const accepted = await prisma.recOffer.findMany({ where: { candidateId, status: "ACCEPTED", jobOpeningId: { not: null } }, select: { jobOpeningId: true } });
    for (const o of accepted) {
      const app = await prisma.recApplication.findFirst({ where: { candidateId, jobOpeningId: o.jobOpeningId! }, select: { id: true, stage: true, hrStage: true } });
      if (!app) continue;
      const from = currentStage(app.hrStage, app.stage);
      if (from === "OFFER_ACCEPTED") await moveStage({ applicationId: app.id, to: "JOINING_CONFIRMED", actorId, source: "LEGACY" });
      await moveStage({ applicationId: app.id, to: "JOINED", actorId, source: "LEGACY" });
    }
  }, undefined);
}

/**
 * Phase 5: an employee record was created from a candidate. With any of the
 * recruitment, reviews or scorecard switches on, record which recruitment
 * brought them in (HrHireLink, D106); with reviews on, schedule the six
 * review milestones at once (AC 11). Never fails the hire.
 */
export async function hookEmployeeFromCandidate(employeeId: string, candidateId: string, actorId: string): Promise<void> {
  const [rec, reviews, score] = await Promise.all([recruitmentOn(), isHrOpsFlagOn("hire_reviews"), isHrOpsFlagOn("scorecard")]);
  if (!rec && !reviews && !score) return;
  await safe("hire-link", async () => {
    await ensureHrOpsGuards(prisma);
    await recordHireLink({ employeeId, candidateId, actorId });
    if (reviews) await scheduleHireReviews(new Date(), [employeeId]);
  }, undefined);
}

/** Blind scorecards on the ATS's candidate page: interviews whose rating and feedback this viewer may not see yet. */
export async function hiddenInterviewScores(candidateId: string, viewerId: string): Promise<Set<string>> {
  if (!(await recruitmentOn())) return new Set();
  const [interviews, cards] = await Promise.all([
    prisma.recInterview.findMany({ where: { candidateId }, select: { id: true, interviewerId: true, status: true } }),
    prisma.recScorecard.findMany({ where: { candidateId, interviewerUserId: viewerId }, select: { interviewId: true, interviewerUserId: true } }),
  ]);
  const v = scorecardVisibility({ viewerUserId: viewerId, interviews, scorecards: cards });
  return v.seeOthers ? new Set() : new Set(interviews.filter((i) => i.interviewerId !== viewerId).map((i) => i.id));
}

/** A position with a requisition is held, cancelled or filled through it (with the reason and approval it needs). */
export async function gateJobStatus(jobOpeningId: string, status: string): Promise<string | null> {
  if (!(await on())) return null;
  if (!["ON_HOLD", "CANCELLED", "FILLED"].includes(status)) return null;
  const req = await prisma.recRequisition.findUnique({ where: { jobOpeningId }, select: { id: true } });
  return req ? "This position has a requisition — hold, cancel or fill it from HR accountability → Recruitment, where the reason and approval are recorded." : null;
}

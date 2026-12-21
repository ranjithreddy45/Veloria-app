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
import { autoAdvance, conflictedSet, fairHiringCheck, meetClock, moveStage, offerContext, recordActivity, recordAdded, recordReferralConflict, recruitmentOn, scanHardMatches, startClock } from "./recruitment";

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

/** The talent-pool stage on a candidate: a decision about them, so the fair-hiring check applies. */
export async function gateCandidatePoolStage(candidateId: string, actorId: string, stage: string): Promise<string | null> {
  if (!(await on())) return null;
  const err = await fairHiringCheck(actorId, candidateId, "EVALUATION");
  if (err) return err;
  await recordActivity({ candidateId, applicationId: null, kind: "POOL_STAGE", actorId, source: "LEGACY", note: `Talent-pool stage → ${stage}` });
  return null;
}

/** Scheduling an interview: the interviewer must not be conflicted. */
export async function gateInterviewSchedule(candidateId: string, interviewerId: string | null): Promise<string | null> {
  if (!(await on())) return null;
  if (interviewerId && (await conflictedSet(candidateId)).has(interviewerId)) {
    return "That interviewer has a declared or possible relationship with this candidate — pick someone independent.";
  }
  return null;
}

export async function hookInterviewScheduled(p: { candidateId: string; applicationId: string | null }): Promise<void> {
  if (!(await on())) return;
  await safe("interviewScheduled", async () => {
    const applicationId = p.applicationId ?? (await prisma.recApplication.findFirst({ where: { candidateId: p.candidateId }, orderBy: { updatedAt: "desc" }, select: { id: true } }))?.id ?? null;
    if (!applicationId) return;
    await meetClock("INTERVIEW_SLOT", applicationId);
    await autoAdvance(applicationId, "INTERVIEW_SCHEDULED");
  }, undefined);
}

/** Recording an interview outcome: blind scorecards replace the ATS's rating and feedback; the person must be free to evaluate. */
export async function gateInterviewOutcome(p: { interviewId: string; actorId: string; rating?: number; feedback?: string }): Promise<string | null> {
  if (!(await on())) return null;
  if ((typeof p.rating === "number" && p.rating > 0) || (p.feedback ?? "").trim()) {
    return "Ratings and feedback now go on the interviewer's own scorecard (HR panel on the candidate's page), so nobody sees others' scores first.";
  }
  const iv = await prisma.recInterview.findUnique({ where: { id: p.interviewId }, select: { candidateId: true } });
  if (!iv) return "Interview not found.";
  return fairHiringCheck(p.actorId, iv.candidateId, "EVALUATION");
}

export async function hookInterviewOutcome(interviewId: string, status: string, actorId: string): Promise<void> {
  if (!(await on()) || status !== "COMPLETED") return;
  await safe("interviewOutcome", async () => {
    const iv = await prisma.recInterview.findUnique({ where: { id: interviewId }, select: { id: true, candidateId: true, applicationId: true, interviewerId: true } });
    if (!iv) return;
    await recordActivity({ candidateId: iv.candidateId, applicationId: iv.applicationId, kind: "INTERVIEW_HELD", actorId, source: "LEGACY" });
    if (!iv.applicationId) return;
    const req = (await prisma.recApplication.findUnique({ where: { id: iv.applicationId }, select: { jobOpening: { select: { requisition: { select: { id: true } } } } } }))?.jobOpening.requisition;
    if (req && iv.interviewerId) {
      const written = await prisma.recScorecard.count({ where: { interviewId: iv.id, interviewerUserId: iv.interviewerId } });
      if (!written) await startClock({ requisitionId: req.id, kind: "FEEDBACK", subjectId: iv.id, ownerUserId: iv.interviewerId });
    }
    await autoAdvance(iv.applicationId, "INTERVIEW_COMPLETED");
  }, undefined);
}

/** Making an offer is negotiating: the person must be free and have re-declared at the offer stage. */
export async function gateOfferCreate(candidateId: string, actorId: string): Promise<string | null> {
  if (!(await on())) return null;
  return fairHiringCheck(actorId, candidateId, "OFFER");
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
  const approvals: Partial<Record<OfferApprovalKind, string>> = {};
  for (const a of ctx.approvals) if (a.kind !== "SKIP_STAGE") approvals[a.kind] = a.status;
  const r = offerPrerequisites({ selectionReason: ctx.offer.selectionReason, approvals, aboveBand });
  return { missing: r.missing, aboveBand };
}

/** Changing an offer's status: deciding for the candidate. Releasing it (SENT) needs every prerequisite. */
export async function gateOfferStatus(offerId: string, next: string, actorId: string): Promise<string | null> {
  if (!(await on())) return null;
  const o = await prisma.recOffer.findUnique({ where: { id: offerId }, select: { candidateId: true } });
  if (!o) return "Offer not found.";
  const err = await fairHiringCheck(actorId, o.candidateId, "OFFER");
  if (err) return err;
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

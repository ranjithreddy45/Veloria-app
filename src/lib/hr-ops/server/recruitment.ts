// ============================================================
// HR-ops recruitment, server side (spec 6). The one place that:
//   • moves a candidate between stages (history row + stage in one
//     transaction — the DB refuses a stage change without its history);
//   • records meaningful activity (added, moved, interviewed, offered);
//   • enforces fair hiring: conflicts, declarations, the independent
//     evaluator, offer prerequisites — for everyone, founders included;
//   • keeps the requisition's milestones, status and management clocks;
//   • detects delays and inactivity and turns them into messages (AC 9).
// Pure rules live in ../recruitment.ts; this file reads and writes.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { grantCovers, type HrOpsRole } from "../access";
import { HR_DEFAULT_CALENDAR, type WorkCalendar } from "../calendar";
import { ensureHrOpsGuards } from "../db-guards";
import { escalationRecipients, evaluateApproval, type EscalationLevel } from "../engine";
import {
  ACTIVE_REQ,
  APPROVAL_LABEL,
  CLOCK_DEFAULT_HOURS,
  CLOCK_LABEL,
  DEFAULT_BAND_POLICIES,
  DELAY_LABEL,
  SPEC_STAGES,
  canAutoAdvance,
  candidateDeclarationGaps,
  canHireFrom,
  checkMove,
  clockDueAt,
  currentStage,
  deadlineStates,
  departmentHeadsFor,
  escalationReached,
  hardMatches,
  inactivityState,
  isActiveReq,
  isConflicted,
  isExitStage,
  isMeaningful,
  legacyStageFor,
  matchDepartment,
  milestonesFromHistory,
  normaliseEmail,
  normalisePhone,
  offerFrameGap,
  requisitionDepartment,
  resolveApprovers,
  stageRank,
  type AnyStage,
  type ApprovalKind,
  type BandPolicy,
  type ClockKind,
  type ConflictRow,
  type EmployeeContact,
  type SpecStage,
} from "../recruitment";
import { loadUserCalendars } from "./calendars";
import { loadRules, type Message } from "./engine-runner";
import { isHrOpsFlagOn } from "./flags";

type Tx = Prisma.TransactionClient;
export type MoveSource = "UI" | "LEGACY" | "PUBLIC" | "SYSTEM";

export const recruitmentOn = () => isHrOpsFlagOn("recruitment");

// ------------------------------------------------------------
// Settings and policies
// ------------------------------------------------------------
export const REC_SETTING_KEYS = { inactivityDays: "recruitment.inactivityDays", clockHours: "recruitment.clockHours" } as const;
export const INACTIVITY_DAYS_DEFAULT = 3;

export interface RecruitSettings {
  inactivityDays: number;
  clockHours: Record<ClockKind, number>;
}

export async function loadRecruitSettings(): Promise<RecruitSettings> {
  const rows = await prisma.hrOpsSetting.findMany({ where: { key: { in: Object.values(REC_SETTING_KEYS) } }, select: { key: true, value: true } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const n = Number(get(REC_SETTING_KEYS.inactivityDays));
  const hours = (get(REC_SETTING_KEYS.clockHours) ?? {}) as Partial<Record<ClockKind, unknown>>;
  const clockHours = { ...CLOCK_DEFAULT_HOURS };
  for (const k of Object.keys(CLOCK_DEFAULT_HOURS) as ClockKind[]) {
    const h = Number(hours[k]);
    if (Number.isFinite(h) && h > 0 && h <= 720) clockHours[k] = h;
  }
  return { inactivityDays: Number.isInteger(n) && n >= 1 && n <= 30 ? n : INACTIVITY_DAYS_DEFAULT, clockHours };
}

/** The band policies, with the spec's defaults inserted if missing (never overwriting an edited row). */
export async function loadBandPolicies(): Promise<(BandPolicy & { id: string; version: number })[]> {
  let rows = await prisma.recBandPolicy.findMany({ orderBy: { key: "asc" } });
  if (!DEFAULT_BAND_POLICIES.every((d) => rows.some((r) => r.key === d.key))) {
    await prisma.recBandPolicy.createMany({
      data: DEFAULT_BAND_POLICIES.map((p) => ({ key: p.key, band: p.band, urgency: null, complexity: null, shortlistDays: p.shortlistDays, offerDays: p.offerDays, joinDays: p.joinDays, countFrom: p.countFrom, optionalStages: p.optionalStages })),
      skipDuplicates: true,
    });
    rows = await prisma.recBandPolicy.findMany({ orderBy: { key: "asc" } });
  }
  return rows.map((r) => ({
    id: r.id, key: r.key, band: r.band, urgency: r.urgency, complexity: r.complexity, shortlistDays: r.shortlistDays, offerDays: r.offerDays,
    joinDays: r.joinDays, countFrom: r.countFrom === "SIGNING" ? "SIGNING" : "APPROVAL", optionalStages: r.optionalStages, active: r.active, version: r.version,
  }));
}

/** The optional stages that apply to an application: its requisition's policy; with no requisition, no skip rule applies (D53). */
async function optionalStagesFor(policyKey: string | null | undefined, hasRequisition: boolean): Promise<string[]> {
  if (!hasRequisition) return [...SPEC_STAGES];
  if (!policyKey) return [];
  const p = await prisma.recBandPolicy.findUnique({ where: { key: policyKey }, select: { optionalStages: true } });
  return p?.optionalStages ?? [];
}

// ------------------------------------------------------------
// The company behind an ATS row (RecJobOpening.entityId is a LegalEntity short code, D4)
// ------------------------------------------------------------
export async function legalEntityForCode(code: string): Promise<string | null> {
  const le = await prisma.legalEntity.findFirst({ where: { OR: [{ shortCode: code }, { id: code }] }, select: { id: true } });
  return le?.id ?? null;
}

// ------------------------------------------------------------
// Role holders (live grants), for approvers and escalations
// ------------------------------------------------------------
export interface Holder {
  userId: string;
  role: HrOpsRole;
  legalEntityId: string | null;
  departmentId: string | null;
  location: string | null;
}

export async function liveGrants(roles: HrOpsRole[]): Promise<Holder[]> {
  const g = await prisma.hrOpsRoleGrant.findMany({
    where: { revokedAt: null, role: { in: roles }, user: { isActive: true } },
    select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true },
  });
  return g.map((x) => ({ ...x, role: x.role as HrOpsRole }));
}

/** Holders whose grant covers the company (a department or location grant only counts for the company as a whole when unscoped below it). */
export function holdersFor(grants: Holder[], legalEntityId: string, roles?: HrOpsRole[]): { userId: string; role: HrOpsRole }[] {
  return grants.filter((g) => (!roles || roles.includes(g.role)) && grantCovers(g, { legalEntityId })).map((g) => ({ userId: g.userId, role: g.role }));
}

// ------------------------------------------------------------
// Fair hiring: conflicts and declarations
// ------------------------------------------------------------
export async function conflictsFor(candidateId: string, db: Tx | typeof prisma = prisma): Promise<ConflictRow[]> {
  const rows = await db.recConflict.findMany({ where: { candidateId }, select: { userId: true, status: true } });
  return rows.map((r) => ({ userId: r.userId, status: r.status }));
}

export async function conflictedSet(candidateId: string): Promise<Set<string>> {
  return new Set((await conflictsFor(candidateId)).filter((c) => c.status !== "DISMISSED" && c.userId).map((c) => c.userId!));
}

const CONFLICT_REFUSAL = "You have a declared or possible relationship with this candidate, so you can't evaluate, approve, negotiate or decide for them. Management assigns an independent evaluator.";

/**
 * Spec 6.3: before anyone evaluates, approves, negotiates or decides for a
 * candidate — no conflict, and their own declaration for that stage made.
 * Null = allowed. Applies to every person, founders included.
 */
export async function fairHiringCheck(userId: string, candidateId: string, context: "EVALUATION" | "OFFER"): Promise<string | null> {
  if (isConflicted(await conflictsFor(candidateId), userId)) return CONFLICT_REFUSAL;
  const declared = await prisma.recDeclaration.count({ where: { candidateId, declarerUserId: userId, context: context === "OFFER" ? "OFFER" : { in: ["EVALUATION", "OFFER"] } } });
  if (!declared) {
    return context === "OFFER"
      ? "Declare any relationship with this candidate again for the offer stage first (HR panel on the candidate's page, or My part in hiring)."
      : "Declare any relationship with this candidate first (HR panel on the candidate's page, or My part in hiring) — a one-click \"no relationship\" is enough.";
  }
  return null;
}

/** When anyone is conflicted on a candidate, decisions from the shortlist on need an independent evaluator assigned by management. */
export async function evaluatorGap(candidateId: string): Promise<string | null> {
  const conflicts = (await conflictsFor(candidateId)).filter((c) => c.status !== "DISMISSED");
  if (!conflicts.length) return null;
  const assigned = await prisma.recEvaluatorAssignment.count({ where: { candidateId, revokedAt: null } });
  return assigned ? null : "This candidate has a declared or possible relationship with someone here: management must assign an independent evaluator before the shortlist and offer decisions.";
}

/** Record a declaration and, when it names a relationship, the conflict it creates (confirmed at once, never lifted — D57). */
export async function recordDeclaration(p: {
  candidateId: string;
  context: "CANDIDATE" | "EVALUATION" | "OFFER";
  declarerUserId: string;
  relationship: "NONE" | "FAMILY" | "PERSONAL";
  relatedEmployeeId?: string | null;
  detail?: string | null;
}): Promise<{ conflictFor: string | null }> {
  let conflictUser: string | null = null;
  let conflictEmployee: string | null = null;
  if (p.relationship !== "NONE") {
    if (p.context === "CANDIDATE") {
      if (p.relatedEmployeeId) {
        const e = await prisma.employee.findUnique({ where: { id: p.relatedEmployeeId }, select: { id: true, userId: true } });
        conflictEmployee = e?.id ?? null;
        conflictUser = e?.userId ?? null;
      }
    } else {
      conflictUser = p.declarerUserId;
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.recDeclaration.create({
      data: { candidateId: p.candidateId, context: p.context, declarerUserId: p.declarerUserId, relationship: p.relationship, relatedEmployeeId: p.relatedEmployeeId ?? null, detail: p.detail?.trim() || null },
    });
    if (p.relationship !== "NONE") {
      const who = conflictUser ?? conflictEmployee ?? "unnamed";
      await tx.recConflict.createMany({
        data: [{
          candidateId: p.candidateId,
          dedupeKey: `DECL|${p.candidateId}|${p.context === "CANDIDATE" ? "cand" : p.declarerUserId}|${who}`,
          userId: conflictUser,
          employeeId: conflictEmployee,
          source: "DECLARED",
          status: "CONFIRMED",
          detail: `${p.relationship === "FAMILY" ? "Family" : "Personal"} relationship declared (${p.context.toLowerCase()} stage)${p.detail?.trim() ? `: ${p.detail.trim().slice(0, 300)}` : ""}`,
        }],
        skipDuplicates: true,
      });
    }
  });
  return { conflictFor: conflictUser };
}

/** A referral by an employee who works here: that person is conflicted on this candidate (spec 6.3). */
export async function recordReferralConflict(candidateId: string, employeeId: string): Promise<void> {
  const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, userId: true, firstName: true, lastName: true } });
  if (!e) return;
  await prisma.recConflict.createMany({
    data: [{ candidateId, dedupeKey: `REF|${candidateId}|${e.id}`, userId: e.userId, employeeId: e.id, source: "REFERRAL", status: "CONFIRMED", detail: "Referred this candidate" }],
    skipDuplicates: true,
  });
}

/** Employees' phones (their own and emergency contacts') and emails — the only fields a hard match uses (never surnames, D58). */
export async function employeeContacts(): Promise<EmployeeContact[]> {
  const emps = await prisma.employee.findMany({
    where: { deletedAt: null, status: { not: "EXITED" } },
    select: { id: true, userId: true, phone: true, personalEmail: true, workEmail: true, user: { select: { email: true } }, emergencyContacts: { select: { phone: true } } },
  });
  return emps.map((e) => ({
    employeeId: e.id,
    userId: e.userId,
    phones: [e.phone, ...e.emergencyContacts.map((c) => c.phone)],
    emails: [e.personalEmail, e.workEmail, e.user?.email ?? null],
  }));
}

/** Flag possible undeclared links (open until management reviews them). Returns how many are new. */
export async function scanHardMatches(candidateIds: string[], contacts?: EmployeeContact[]): Promise<number> {
  if (!candidateIds.length) return 0;
  const cands = await prisma.recCandidate.findMany({ where: { id: { in: candidateIds } }, select: { id: true, phone: true, email: true } });
  const usable = cands.filter((c) => normalisePhone(c.phone) || normaliseEmail(c.email));
  if (!usable.length) return 0;
  const emps = contacts ?? (await employeeContacts());
  const data: Prisma.RecConflictCreateManyInput[] = [];
  for (const c of usable) {
    for (const m of hardMatches(c, emps)) {
      data.push({
        candidateId: c.id,
        dedupeKey: `HARD|${c.id}|${m.employeeId}|${m.field}`,
        userId: m.userId,
        employeeId: m.employeeId,
        source: "HARD_MATCH",
        status: "OPEN",
        detail: m.field === "phone" ? "Candidate's phone matches an employee's or their emergency contact's phone" : "Candidate's email matches an employee's email",
      });
    }
  }
  if (!data.length) return 0;
  return (await prisma.recConflict.createMany({ data, skipDuplicates: true })).count;
}

// ------------------------------------------------------------
// Stage moves and activity
// ------------------------------------------------------------
async function appWithContext(applicationId: string) {
  return prisma.recApplication.findUnique({
    where: { id: applicationId },
    select: {
      id: true, candidateId: true, jobOpeningId: true, stage: true, hrStage: true,
      candidate: { select: { source: true, referralName: true } },
      jobOpening: { select: { id: true, numberOfPositions: true, hiringManagerId: true, requisition: { select: { id: true, status: true, policyKey: true, legalEntityId: true, ownerUserId: true } } } },
    },
  });
}

export type MoveResult = { ok: true; from: AnyStage; to: AnyStage; changed: boolean } | { ok: false; error: string; needsApproval?: boolean; skipped?: SpecStage[] };

/**
 * Move an application to a spec stage. With `actorId` set the move is a
 * person's decision: fair-hiring checks apply. A system move (auto-advance)
 * passes `actorId: null` and `system: true` and never skips a mandatory stage.
 */
export async function moveStage(p: {
  applicationId: string;
  to: AnyStage;
  reason?: string | null;
  actorId: string | null;
  source: MoveSource;
  approvalId?: string | null;
  system?: boolean;
}): Promise<MoveResult> {
  const app = await appWithContext(p.applicationId);
  if (!app) return { ok: false, error: "Application not found." };
  const req = app.jobOpening.requisition;
  const from = currentStage(app.hrStage, app.stage);
  if (from === p.to) return { ok: true, from, to: p.to, changed: false };

  let approvedSkip = false;
  if (p.approvalId) {
    const a = await prisma.recApproval.findUnique({ where: { id: p.approvalId }, select: { status: true, kind: true, applicationId: true, detail: true } });
    const d = (a?.detail ?? {}) as { from?: string; to?: string };
    approvedSkip = !!a && a.status === "APPROVED" && a.kind === "SKIP_STAGE" && a.applicationId === app.id && d.from === from && d.to === p.to;
    if (!approvedSkip) return { ok: false, error: "That skip approval doesn't match this move (the candidate's stage may have changed since)." };
  }
  const optional = await optionalStagesFor(req?.policyKey, !!req);
  const check = checkMove({ from, to: p.to, optionalStages: optional, reason: p.reason, approvedSkip });
  if (!check.ok) return { ok: false, error: check.error!, needsApproval: check.needsApproval, skipped: check.skipped };
  if (p.system && check.skipped.length) return { ok: false, error: "System moves never skip a mandatory stage." };

  if (req && !isActiveReq(req.status) && !isExitStage(p.to) && !check.backward) {
    return { ok: false, error: req.status === "RAISED" ? "The requisition for this position isn't approved yet — candidates move once management approves it." : `The requisition is ${req.status.toLowerCase().replace("_", " ")} — candidates can't move forward.` };
  }

  if (p.actorId && !p.system) {
    const gate = await fairHiringCheck(p.actorId, app.candidateId, stageRank(p.to as SpecStage) >= stageRank("SALARY_NEGOTIATION") && !isExitStage(p.to) ? "OFFER" : "EVALUATION");
    if (gate) return { ok: false, error: gate };
  }
  if (!isExitStage(p.to) && !check.backward) {
    if (stageRank(p.to as SpecStage) > stageRank("SOURCED")) {
      const declared = await prisma.recDeclaration.count({ where: { candidateId: app.candidateId, context: "CANDIDATE" } });
      const gaps = candidateDeclarationGaps({ source: app.candidate.source, referralName: app.candidate.referralName, hasDeclaration: declared > 0 });
      if (gaps.length) return { ok: false, error: `Complete the candidate's record first: ${gaps.join(", ")}.` };
    }
    if (stageRank(p.to as SpecStage) >= stageRank("SHORTLISTED")) {
      const gap = await evaluatorGap(app.candidateId);
      if (gap) return { ok: false, error: gap };
    }
    // The offer stages follow the offer itself, so its prerequisites can't be stepped around (D60).
    if (p.to === "OFFER_RELEASED" || p.to === "OFFER_ACCEPTED" || p.to === "JOINING_CONFIRMED" || p.to === "JOINED") {
      const need = p.to === "OFFER_RELEASED" ? ["SENT", "ACCEPTED"] : ["ACCEPTED"];
      const offer = await prisma.recOffer.count({ where: { candidateId: app.candidateId, jobOpeningId: app.jobOpeningId, status: { in: need as ("SENT" | "ACCEPTED")[] } } });
      if (!offer) return { ok: false, error: p.to === "OFFER_RELEASED" ? "Release the offer itself (Offers on the candidate's page) — the stage follows it." : "The offer must be accepted first." };
    }
  }

  const exit = isExitStage(p.to);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.recStageEvent.create({
        data: {
          candidateId: app.candidateId, applicationId: app.id, requisitionId: req?.id ?? null,
          kind: exit ? "EXIT" : "STAGE", fromStage: from, toStage: p.to, exitKind: exit ? p.to : null,
          reason: p.reason?.trim() || null, meaningful: isMeaningful(exit ? "EXIT" : "STAGE"),
          approvalId: p.approvalId ?? null, actorId: p.actorId, source: p.source,
        },
      });
      const n = await tx.recApplication.updateMany({
        where: { id: app.id, hrStage: app.hrStage, stage: app.stage },
        data: { hrStage: p.to, stage: legacyStageFor(p.to) },
      });
      if (n.count !== 1) throw new StageRace();
    });
  } catch (e) {
    if (e instanceof StageRace) return { ok: false, error: "Someone moved this candidate meanwhile — reload and try again." };
    throw e;
  }
  await afterMove(app.id, p.to, from);
  return { ok: true, from, to: p.to, changed: true };
}

class StageRace extends Error {}

/** "The system ticks it itself": advance when nothing mandatory lies between. Never throws. */
export async function autoAdvance(applicationId: string, to: SpecStage, source: MoveSource = "SYSTEM"): Promise<void> {
  try {
    const app = await prisma.recApplication.findUnique({ where: { id: applicationId }, select: { stage: true, hrStage: true, jobOpening: { select: { requisition: { select: { policyKey: true } } } } } });
    if (!app) return;
    const from = currentStage(app.hrStage, app.stage);
    const req = app.jobOpening.requisition;
    const optional = await optionalStagesFor(req?.policyKey, !!req);
    if (!canAutoAdvance(from, to, optional)) return;
    await moveStage({ applicationId, to, actorId: null, source, system: true });
  } catch (e) {
    console.error("[HR_OPS_RECRUIT] autoAdvance", applicationId, to, e);
  }
}

/** A new application: the "candidate added" history row and the first recorded stage. Never throws. */
export async function recordAdded(applicationId: string, actorId: string | null, source: MoveSource): Promise<void> {
  try {
    const app = await prisma.recApplication.findUnique({ where: { id: applicationId }, select: { id: true, candidateId: true, hrStage: true, jobOpening: { select: { requisition: { select: { id: true } } } } } });
    if (!app || app.hrStage) return;
    await prisma.$transaction(async (tx) => {
      await tx.recStageEvent.create({
        data: { candidateId: app.candidateId, applicationId: app.id, requisitionId: app.jobOpening.requisition?.id ?? null, kind: "ADDED", toStage: "SOURCED", meaningful: true, actorId, source },
      });
      await tx.recApplication.updateMany({ where: { id: app.id, hrStage: null }, data: { hrStage: "SOURCED" } });
    });
    await scanHardMatches([app.candidateId]);
    await afterMove(app.id, "SOURCED", null);
  } catch (e) {
    console.error("[HR_OPS_RECRUIT] recordAdded", applicationId, e);
  }
}

/**
 * The application an activity belongs to when the ATS didn't say: the one for
 * the given position, else the candidate's most recently updated one — the
 * same fallback as scheduling an interview (L5).
 */
export async function applicationFor(candidateId: string, jobOpeningId: string | null): Promise<string | null> {
  const where = jobOpeningId ? { candidateId, jobOpeningId } : { candidateId };
  return (await prisma.recApplication.findFirst({ where, orderBy: { updatedAt: "desc" }, select: { id: true } }))?.id ?? null;
}

/** Meaningful activity without a stage change: an interview held, an offer made. Never throws. */
export async function recordActivity(p: { candidateId: string; applicationId: string | null; kind: "INTERVIEW_HELD" | "OFFER" | "POOL_STAGE"; actorId: string | null; source: MoveSource; note?: string | null; jobOpeningId?: string | null }): Promise<void> {
  try {
    const applicationId = p.applicationId ?? (await applicationFor(p.candidateId, p.jobOpeningId ?? null));
    const app = applicationId ? await prisma.recApplication.findUnique({ where: { id: applicationId }, select: { jobOpening: { select: { requisition: { select: { id: true } } } } } }) : null;
    await prisma.recStageEvent.create({
      data: { candidateId: p.candidateId, applicationId, requisitionId: app?.jobOpening.requisition?.id ?? null, kind: p.kind, reason: p.note?.slice(0, 500) ?? null, meaningful: isMeaningful(p.kind), actorId: p.actorId, source: p.source },
    });
  } catch (e) {
    console.error("[HR_OPS_RECRUIT] recordActivity", p.kind, p.candidateId, e);
  }
}

/** After a stage change: milestones, status, the interview-slot clock, filling the position. */
async function afterMove(applicationId: string, to: AnyStage, from: AnyStage | null): Promise<void> {
  const app = await prisma.recApplication.findUnique({
    where: { id: applicationId },
    select: { id: true, jobOpening: { select: { id: true, hiringManagerId: true, requisition: { select: { id: true, status: true, legalEntityId: true } } } } },
  });
  const req = app?.jobOpening.requisition;
  if (!app || !req) return;
  const settings = await loadRecruitSettings();
  if (to === "SHORTLISTED" && isActiveReq(req.status)) {
    const startedAt = new Date();
    await prisma.recManagementClock.createMany({
      data: [{ requisitionId: req.id, kind: "INTERVIEW_SLOT", subjectId: app.id, ownerUserId: app.jobOpening.hiringManagerId, startedAt, dueAt: clockDueAt(startedAt, settings.clockHours.INTERVIEW_SLOT) }],
      skipDuplicates: true,
    });
  }
  // The slot clock is met once the candidate goes past the shortlist (or leaves) — the interview happened or was decided.
  if (from === "SHORTLISTED" || (isExitStage(to) && from && !isExitStage(from) && stageRank(from as SpecStage) >= stageRank("SHORTLISTED"))) await meetClock("INTERVIEW_SLOT", app.id);
  if (to === "SOURCED" && (req.status === "PUBLISHED" || req.status === "JD_FINALISED" || req.status === "APPROVED")) {
    await prisma.recRequisition.updateMany({ where: { id: req.id, status: req.status }, data: { status: "SOURCING" } });
    await prisma.recRequisitionEvent.create({ data: { requisitionId: req.id, kind: "STATUS", fromStatus: req.status, toStatus: "SOURCING", note: "First candidate added", source: "SYSTEM" } });
  }
  await refreshMilestones(req.id);
}

/** Set the requisition's milestones from its stage history (each once), and fill it when enough have joined. */
export async function refreshMilestones(requisitionId: string): Promise<void> {
  const r = await prisma.recRequisition.findUnique({
    where: { id: requisitionId },
    select: { id: true, status: true, firstShortlistAt: true, offersAcceptedAt: true, joinedAt: true, jobOpeningId: true, jobOpening: { select: { numberOfPositions: true } } },
  });
  if (!r || r.status === "FILLED" || r.status === "CANCELLED") return;
  const events = await prisma.recStageEvent.findMany({ where: { requisitionId, kind: { in: ["STAGE", "ADDED"] }, toStage: { not: null } }, select: { applicationId: true, toStage: true, createdAt: true } });
  const m = milestonesFromHistory(events, r.jobOpening.numberOfPositions);
  const data: Prisma.RecRequisitionUpdateInput = {};
  if (!r.firstShortlistAt && m.firstShortlistAt) data.firstShortlistAt = m.firstShortlistAt;
  if (!r.offersAcceptedAt && m.offersAcceptedAt) data.offersAcceptedAt = m.offersAcceptedAt;
  if (!r.joinedAt && m.joinedAt) data.joinedAt = m.joinedAt;
  const filling = !r.joinedAt && !!m.joinedAt && isActiveReq(r.status);
  if (filling) {
    data.status = "FILLED";
    data.closeReason = "All positions joined";
  }
  if (!Object.keys(data).length) return;
  await prisma.$transaction(async (tx) => {
    await tx.recRequisition.update({ where: { id: r.id }, data });
    if (filling) {
      await tx.recRequisitionEvent.create({ data: { requisitionId: r.id, kind: "STATUS", fromStatus: r.status, toStatus: "FILLED", note: "All positions joined", source: "SYSTEM" } });
      await tx.recJobOpening.update({ where: { id: r.jobOpeningId }, data: { status: "FILLED", filledAt: m.joinedAt } });
    }
  });
  if (filling) {
    await prisma.recDelayFlag.updateMany({ where: { requisitionId: r.id, resolvedAt: null }, data: { resolvedAt: new Date() } });
    await closeClocks(r.id);
  }
}

// ------------------------------------------------------------
// Management clocks
// ------------------------------------------------------------
export async function startClock(p: { requisitionId: string; kind: ClockKind; subjectId: string; ownerUserId: string | null; startedAt?: Date }): Promise<void> {
  // No new clock while the requisition is on hold or closed (M7); the decision clock runs while it waits for approval.
  const req = await prisma.recRequisition.findUnique({ where: { id: p.requisitionId }, select: { status: true } });
  if (!req || (p.kind === "REQUISITION_DECISION" ? req.status !== "RAISED" : !isActiveReq(req.status))) return;
  const settings = await loadRecruitSettings();
  const startedAt = p.startedAt ?? new Date();
  await prisma.recManagementClock.createMany({
    data: [{ requisitionId: p.requisitionId, kind: p.kind, subjectId: p.subjectId, ownerUserId: p.ownerUserId, startedAt, dueAt: clockDueAt(startedAt, settings.clockHours[p.kind]) }],
    skipDuplicates: true,
  });
}

export async function meetClock(kind: ClockKind, subjectId: string): Promise<void> {
  await prisma.recManagementClock.updateMany({ where: { kind, subjectId, metAt: null, closedAt: null }, data: { metAt: new Date() } });
}

/** A filled or cancelled requisition stops its open clocks there, unmet (the DB stamps the time) — M7. */
export async function closeClocks(requisitionId: string, db: Tx | typeof prisma = prisma): Promise<void> {
  await db.recManagementClock.updateMany({ where: { requisitionId, metAt: null, closedAt: null }, data: { closedAt: new Date() } });
}

// ------------------------------------------------------------
// Offer approvals
// ------------------------------------------------------------
export async function offerContext(offerId: string) {
  const o = await prisma.recOffer.findUnique({ where: { id: offerId }, select: { id: true, candidateId: true, jobOpeningId: true, ctc: true, status: true, selectionReason: true, createdById: true } });
  if (!o) return null;
  const opening = o.jobOpeningId ? await prisma.recJobOpening.findUnique({ where: { id: o.jobOpeningId }, select: { entityId: true, department: true } }) : null;
  const req = o.jobOpeningId ? await prisma.recRequisition.findUnique({ where: { jobOpeningId: o.jobOpeningId }, select: { id: true, legalEntityId: true, ctcBandMax: true, status: true, departmentId: true } }) : null;
  const legalEntityId = req?.legalEntityId ?? (opening ? await legalEntityForCode(opening.entityId) : null);
  // Oldest first, so the latest decision per kind wins when read into a map (L3).
  const approvals = await prisma.recApproval.findMany({ where: { offerId }, orderBy: { requestedAt: "asc" }, select: { id: true, kind: true, status: true, requestedById: true } });
  // The requisition's chosen department wins over the opening's text.
  const departmentId = req?.departmentId ? req.departmentId : await departmentForOpening(opening?.department ?? null);
  return { offer: o, requisition: req, legalEntityId, departmentId, approvals };
}

/** The ATS opening's department is free text: match an active Department by id or by name, ignoring case and spacing. Null when it matches none (M2). */
export async function departmentForOpening(text: string | null): Promise<string | null> {
  if (!(text ?? "").trim()) return null;
  return matchDepartment(text, await prisma.department.findMany({ where: { isActive: true }, select: { id: true, name: true } }));
}

/**
 * Many openings at once (S-7): one query for the active departments, then the
 * same match as departmentForOpening (id, or name ignoring case and spacing).
 */
export async function departmentResolver(): Promise<(text: string | null | undefined) => string | null> {
  const deps = await prisma.department.findMany({ where: { isActive: true }, select: { id: true, name: true } });
  return (text) => matchDepartment(text, deps);
}

/** A requisition's department: the one chosen when it was raised, else its opening's text matched. */
export async function departmentOfRequisition(r: { departmentId: string | null; jobOpening: { department: string | null } }): Promise<string | null> {
  return requisitionDepartment(r.departmentId, r.departmentId ? null : await departmentForOpening(r.jobOpening.department));
}

/** Spec 6.2/6.3: the hiring process this offer sits in — see `offerFrameGap` (S2). Null = fine. */
export async function offerFrameCheck(candidateId: string, jobOpeningId: string | null): Promise<string | null> {
  if (!jobOpeningId) return offerFrameGap({ hasOpening: false, stage: null, requisitionStatus: null, evaluatorGap: null });
  const app = await prisma.recApplication.findFirst({ where: { candidateId, jobOpeningId }, select: { stage: true, hrStage: true, jobOpening: { select: { requisition: { select: { status: true } } } } } });
  return offerFrameGap({
    hasOpening: true,
    stage: app ? currentStage(app.hrStage, app.stage) : null,
    requisitionStatus: app?.jobOpening.requisition?.status ?? null,
    evaluatorGap: app ? await evaluatorGap(candidateId) : null,
  });
}

/**
 * Hiring (creating the employee) with the switch on (S1, D74): an application
 * at Offer accepted or Joining confirmed — reachable only through an accepted
 * offer released with its prerequisites — inside a running hiring process.
 */
export async function hireCheck(candidateId: string): Promise<string | null> {
  const apps = await prisma.recApplication.findMany({ where: { candidateId }, select: { jobOpeningId: true, stage: true, hrStage: true } });
  const ready = apps.filter((a) => canHireFrom(currentStage(a.hrStage, a.stage)));
  if (!ready.length) return "With recruitment accountability on, a candidate is hired only after an offer released with its approvals is accepted (the candidate's stage shows Offer accepted).";
  for (const a of ready) {
    const accepted = await prisma.recOffer.count({ where: { candidateId, jobOpeningId: a.jobOpeningId, status: "ACCEPTED" } });
    if (accepted && !(await offerFrameCheck(candidateId, a.jobOpeningId))) return null;
  }
  return (await offerFrameCheck(candidateId, ready[0].jobOpeningId)) ?? "The accepted offer for this position isn't on record.";
}

/** Who may decide an approval right now (resolved at decision time, so later conflicts count). */
const APPROVAL_ROLES: HrOpsRole[] = ["CEO", "MANAGEMENT", "DEPARTMENT_HEAD", "HR_HEAD"];
type ApproverInput = { legalEntityId: string | null; candidateId: string; requesterId: string | null; departmentId?: string | null };

/** The one rule for who may decide a recruitment approval, given the live grants and the candidate's conflicts. */
function approversFrom(kind: ApprovalKind, p: ApproverInput, grants: Holder[], conflicted: ReadonlySet<string>) {
  // Department heads by the position's department only (M2); everyone else by company.
  const company = (p.legalEntityId ? holdersFor(grants, p.legalEntityId) : grants.filter((g) => g.legalEntityId == null && g.departmentId == null && g.location == null).map((g) => ({ userId: g.userId, role: g.role })))
    .filter((h) => h.role !== "DEPARTMENT_HEAD");
  const holders = [...company, ...departmentHeadsFor(grants, p.legalEntityId, p.departmentId ?? null)];
  return resolveApprovers(kind, { holders, conflicted, requesterId: p.requesterId });
}

export async function approversFor(kind: ApprovalKind, p: ApproverInput) {
  return approversFrom(kind, p, await liveGrants(APPROVAL_ROLES), await conflictedSet(p.candidateId));
}

/**
 * Many approvals at once (dashboards, R4): the grants and the candidates'
 * conflicts are read once — two queries in all — then the same rule as
 * approversFor is applied to each.
 */
export async function approverResolver(candidateIds: string[]): Promise<(kind: ApprovalKind, p: ApproverInput) => ReturnType<typeof resolveApprovers>> {
  const [grants, conflicts] = await Promise.all([
    liveGrants(APPROVAL_ROLES),
    candidateIds.length ? prisma.recConflict.findMany({ where: { candidateId: { in: Array.from(new Set(candidateIds)) } }, select: { candidateId: true, userId: true, status: true } }) : Promise.resolve([]),
  ]);
  const byCandidate = new Map<string, Set<string>>();
  for (const c of conflicts) {
    if (c.status === "DISMISSED" || !c.userId) continue;
    const set = byCandidate.get(c.candidateId) ?? new Set<string>();
    set.add(c.userId);
    byCandidate.set(c.candidateId, set);
  }
  return (kind, p) => approversFrom(kind, p, grants, byCandidate.get(p.candidateId) ?? new Set());
}

// ------------------------------------------------------------
// Taking part (M1): approvers, interviewers and evaluators who aren't on the hiring team
// ------------------------------------------------------------
/** The person's part in this candidate's hiring: deciding a pending approval, interviewing, or evaluating independently. */
export async function involvement(userId: string, candidateId: string): Promise<{ approver: boolean; interviewer: boolean; evaluator: boolean; any: boolean }> {
  const [interviews, evals, pending] = await Promise.all([
    prisma.recInterview.count({ where: { candidateId, interviewerId: userId, status: { not: "CANCELLED" } } }),
    prisma.recEvaluatorAssignment.count({ where: { candidateId, userId, revokedAt: null } }),
    prisma.recApproval.findMany({ where: { candidateId, status: "PENDING" }, select: { kind: true, requisitionId: true, offerId: true, requestedById: true } }),
  ]);
  let approver = false;
  for (const a of pending) {
    const oc = a.offerId ? await offerContext(a.offerId) : null;
    const le = a.requisitionId ? (await prisma.recRequisition.findUnique({ where: { id: a.requisitionId }, select: { legalEntityId: true } }))?.legalEntityId ?? null : oc?.legalEntityId ?? null;
    // Someone conflicted isn't an approver: the gate refuses them anyway, so the page has nothing for them to decide.
    const res = await approversFor(a.kind, { legalEntityId: le, candidateId, requesterId: a.requestedById, departmentId: oc?.departmentId ?? null });
    if (res.approvers.includes(userId)) { approver = true; break; }
  }
  return { approver, interviewer: interviews > 0, evaluator: evals > 0, any: approver || interviews > 0 || evals > 0 };
}

// ------------------------------------------------------------
// AC 9: delays, inactivity, clocks, approvals → flags and messages
// ------------------------------------------------------------
const REQ_LINK = (id: string) => `/hr-ops/recruitment/${id}`;
const MY_PART = "/hr-ops/recruitment/my-part";

export async function evaluateRecruitmentAll(now: Date): Promise<{ messages: Message[]; flagsRaised: number; flagsResolved: number; hardMatches: number }> {
  await ensureHrOpsGuards(prisma);
  const [rules, settings, grants] = await Promise.all([loadRules(), loadRecruitSettings(), liveGrants(["CEO", "MANAGEMENT", "HR_HEAD", "DEPARTMENT_HEAD"])]);
  const messages: Message[] = [];
  let flagsResolved = 0;

  // Flags on requisitions that are no longer running are closed: nothing more is chased.
  flagsResolved += (await prisma.recDelayFlag.updateMany({ where: { resolvedAt: null, requisition: { status: { notIn: ACTIVE_REQ } } }, data: { resolvedAt: now } })).count;

  const reqs = await prisma.recRequisition.findMany({
    where: { status: { in: ACTIVE_REQ } },
    select: {
      id: true, status: true, ownerUserId: true, legalEntityId: true, approvedAt: true, shortlistDueAt: true, offerDueAt: true, joinDueAt: true,
      firstShortlistAt: true, offersAcceptedAt: true, joinedAt: true, jobOpening: { select: { postingTitle: true } },
      delayFlags: { where: { resolvedAt: null }, select: { id: true, kind: true, occurrence: true, dueAt: true } },
    },
  });
  const owners = Array.from(new Set(reqs.map((r) => r.ownerUserId)));
  const calendars: Map<string, WorkCalendar> = owners.length ? await loadUserCalendars(owners, new Date(now.getTime() - 60 * 86_400_000), new Date(now.getTime() + 14 * 86_400_000)) : new Map();
  const managers = new Map(
    (await prisma.employee.findMany({ where: { userId: { in: owners }, deletedAt: null }, select: { userId: true, reportingManager: { select: { userId: true, deletedAt: true, status: true, user: { select: { isActive: true } } } } } }))
      .map((e) => [e.userId!, e.reportingManager && !e.reportingManager.deletedAt && e.reportingManager.status !== "EXITED" && e.reportingManager.user?.isActive ? e.reportingManager.userId : null]),
  );

  // Last meaningful activity per requisition, and the last resume from hold.
  const lastEvents = reqs.length
    ? await prisma.recStageEvent.groupBy({ by: ["requisitionId"], where: { requisitionId: { in: reqs.map((r) => r.id) }, meaningful: true }, _max: { createdAt: true } })
    : [];
  const lastActivity = new Map(lastEvents.map((e) => [e.requisitionId!, e._max.createdAt!]));
  const resumes = reqs.length
    ? await prisma.recRequisitionEvent.groupBy({ by: ["requisitionId"], where: { requisitionId: { in: reqs.map((r) => r.id) }, kind: "RESUMED" }, _max: { createdAt: true } })
    : [];
  const lastResume = new Map(resumes.map((e) => [e.requisitionId, e._max.createdAt!]));

  const toCreate: Prisma.RecDelayFlagCreateManyInput[] = [];
  const toResolve: string[] = [];
  for (const r of reqs) {
    const want = new Map<string, { kind: "SHORTLIST_DUE" | "OFFER_DUE" | "JOIN_DUE" | "INACTIVE"; occurrence: string; dueAt: Date; resolved: boolean }>();
    for (const d of deadlineStates(r, now)) {
      if (!d.breached) continue;
      want.set(`${d.kind}|${d.dueAt.toISOString()}`, { kind: d.kind, occurrence: d.dueAt.toISOString(), dueAt: d.dueAt, resolved: d.metAt != null });
    }
    if (r.approvedAt) {
      const cal = calendars.get(r.ownerUserId) ?? HR_DEFAULT_CALENDAR;
      const last = [r.approvedAt, lastActivity.get(r.id), lastResume.get(r.id)].filter((x): x is Date => !!x).reduce((a, b) => (b > a ? b : a));
      const s = inactivityState({ lastActivityAt: last, cal, now, days: settings.inactivityDays });
      if (s.inactive) want.set(`INACTIVE|${last.toISOString()}`, { kind: "INACTIVE", occurrence: last.toISOString(), dueAt: s.since, resolved: false });
    }
    for (const f of r.delayFlags) {
      const w = want.get(`${f.kind}|${f.occurrence}`);
      if (!w || w.resolved) toResolve.push(f.id);
    }
    for (const [key, w] of want) {
      if (r.delayFlags.some((f) => `${f.kind}|${f.occurrence}` === key)) continue;
      toCreate.push({ requisitionId: r.id, kind: w.kind, occurrence: w.occurrence, dueAt: w.dueAt });
    }
  }
  const flagsRaised = toCreate.length ? (await prisma.recDelayFlag.createMany({ data: toCreate, skipDuplicates: true })).count : 0;
  // A deadline met late, found by this run: raised (for the record) and closed at once.
  const metLate = reqs.flatMap((r) => deadlineStates(r, now).filter((d) => d.breached && d.metAt).map((d) => ({ requisitionId: r.id, kind: d.kind, occurrence: d.dueAt.toISOString() })));
  if (metLate.length) {
    const ids = await prisma.recDelayFlag.findMany({ where: { resolvedAt: null, OR: metLate }, select: { id: true } });
    toResolve.push(...ids.map((x) => x.id));
  }
  if (toResolve.length) flagsResolved += (await prisma.recDelayFlag.updateMany({ where: { id: { in: Array.from(new Set(toResolve)) }, resolvedAt: null }, data: { resolvedAt: now } })).count;

  // Messages for every open flag: the owner at once, then the escalation ladder (Phase 2's thresholds).
  const open = await prisma.recDelayFlag.findMany({
    where: { resolvedAt: null, requisition: { status: { in: ACTIVE_REQ } } },
    select: { id: true, kind: true, occurrence: true, dueAt: true, requisition: { select: { id: true, ownerUserId: true, legalEntityId: true, jobOpening: { select: { postingTitle: true } } } } },
  });
  for (const f of open) {
    const r = f.requisition;
    const title = `${r.jobOpening.postingTitle}: ${f.kind === "INACTIVE" ? `no hiring activity for ${settings.inactivityDays} working days` : `${DELAY_LABEL[f.kind]} deadline missed`}`;
    const base = { kind: "OVERDUE", entityType: "RecDelayFlag", entityId: f.id, occurrence: f.occurrence, link: REQ_LINK(r.id) };
    messages.push({ ...base, userId: r.ownerUserId, ruleKey: `rec-${f.kind.toLowerCase()}`, title, priority: "HIGH" });
    // One bad row must not stop the rest of the recruitment step (S4).
    try {
      const levels = escalationReached(rules, calendars.get(r.ownerUserId) ?? HR_DEFAULT_CALENDAR, f.dueAt, now);
      if (!levels.length) continue;
      const people: Partial<Record<EscalationLevel, string[]>> = {
        MANAGER: managers.get(r.ownerUserId) ? [managers.get(r.ownerUserId)!] : [],
        MANAGEMENT: holdersFor(grants, r.legalEntityId, ["MANAGEMENT"]).map((h) => h.userId),
        CEO: holdersFor(grants, r.legalEntityId, ["CEO"]).map((h) => h.userId),
      };
      for (const { userId, level } of escalationRecipients(levels, people, { exclude: [r.ownerUserId] })) {
        messages.push({ ...base, userId, kind: "ESCALATION", ruleKey: `rec-escalate-${level.toLowerCase()}`, title: `Escalation: ${title}`, priority: level === "CEO" ? "CRITICAL" : "HIGH", isEscalation: true });
      }
    } catch (e) {
      console.error("[HR_OPS_RECRUIT] escalation", f.id, e);
    }
  }

  // Management clocks past due: remind the owner (or management, for a requisition decision); escalate to the CEO.
  // Open clocks only, and only while their requisition runs (the decision clock while it waits): none on hold or closed (M7).
  const clocks = await prisma.recManagementClock.findMany({
    where: {
      metAt: null, closedAt: null, dueAt: { lt: now },
      OR: [{ kind: "REQUISITION_DECISION", requisition: { status: "RAISED" } }, { kind: { not: "REQUISITION_DECISION" }, requisition: { status: { in: ACTIVE_REQ } } }],
    },
    select: { id: true, kind: true, ownerUserId: true, dueAt: true, requisition: { select: { id: true, raisedById: true, legalEntityId: true, status: true, jobOpening: { select: { postingTitle: true } } } } },
  });
  for (const c of clocks) {
    const r = c.requisition;
    const ev = evaluateApproval({ dueAt: c.dueAt }, rules, { now, calendar: HR_DEFAULT_CALENDAR });
    const title = `${r.jobOpening.postingTitle}: ${CLOCK_LABEL[c.kind]} is overdue`;
    const owners = c.ownerUserId ? [c.ownerUserId] : holdersFor(grants, r.legalEntityId, ["CEO", "MANAGEMENT"]).map((h) => h.userId).filter((u) => u !== r.raisedById);
    // Interviewers write feedback on "My part in hiring" — they may not see the requisition page.
    const base = { entityType: "RecManagementClock", entityId: c.id, occurrence: c.dueAt.toISOString(), link: c.kind === "FEEDBACK" ? MY_PART : REQ_LINK(r.id) };
    if (ev.remind) for (const u of new Set(owners)) messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "rec-clock-due", title, priority: "HIGH" });
    if (ev.escalate) {
      for (const u of new Set(holdersFor(grants, r.legalEntityId, ["CEO"]).map((h) => h.userId))) {
        if (!owners.includes(u)) messages.push({ ...base, userId: u, kind: "ESCALATION", ruleKey: "rec-clock-escalate", title: `Escalation: ${title}`, priority: "HIGH", isEscalation: true });
      }
    }
  }

  // Pending approvals past due: remind every unconflicted approver; escalate to an unconflicted CEO.
  const approvals = await prisma.recApproval.findMany({ where: { status: "PENDING", dueAt: { lt: now } }, select: { id: true, kind: true, candidateId: true, requestedById: true, dueAt: true, requisitionId: true, offerId: true } });
  for (const a of approvals) {
    const oc = a.offerId ? await offerContext(a.offerId) : null;
    const legalEntityId = a.requisitionId
      ? (await prisma.recRequisition.findUnique({ where: { id: a.requisitionId }, select: { legalEntityId: true } }))?.legalEntityId ?? null
      : oc?.legalEntityId ?? null;
    const res = await approversFor(a.kind, { legalEntityId, candidateId: a.candidateId, requesterId: a.requestedById, departmentId: oc?.departmentId ?? null });
    const ev = evaluateApproval({ dueAt: a.dueAt }, rules, { now, calendar: HR_DEFAULT_CALENDAR });
    const base = { entityType: "RecApproval", entityId: a.id, occurrence: a.dueAt.toISOString(), link: MY_PART };
    const title = `Recruitment approval waiting: ${APPROVAL_LABEL[a.kind]}`;
    if (res.blocked) {
      messages.push({ ...base, link: "/hr-ops/recruitment/approvals", userId: a.requestedById, kind: "APPROVAL", ruleKey: "rec-approval-blocked", title: `Blocked — nobody unconflicted can decide: ${APPROVAL_LABEL[a.kind]}`, priority: "HIGH" });
      continue;
    }
    if (ev.remind) for (const u of res.approvers) messages.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: "rec-approval-due", title, priority: "HIGH" });
    if (ev.escalate && legalEntityId) {
      const conflicted = await conflictedSet(a.candidateId);
      for (const h of holdersFor(grants, legalEntityId, ["CEO"])) {
        if (!conflicted.has(h.userId) && h.userId !== a.requestedById && !res.approvers.includes(h.userId)) {
          messages.push({ ...base, userId: h.userId, kind: "ESCALATION", ruleKey: "rec-approval-escalate", title: `Escalation: ${title}`, priority: "HIGH", isEscalation: true });
        }
      }
    }
  }

  // Possible undeclared links (hard matches) on candidates of running requisitions: scan, then ask management to review.
  const activeCandidates = reqs.length
    ? (await prisma.recApplication.findMany({ where: { jobOpening: { requisition: { status: { in: ACTIVE_REQ } } } }, select: { candidateId: true } })).map((a) => a.candidateId)
    : [];
  const hard = await scanHardMatches(Array.from(new Set(activeCandidates)));
  const openConflicts = await prisma.recConflict.findMany({ where: { status: "OPEN" }, select: { id: true, candidateId: true, userId: true, createdAt: true } });
  if (openConflicts.length) {
    const apps = await prisma.recApplication.findMany({ where: { candidateId: { in: openConflicts.map((c) => c.candidateId) } }, select: { candidateId: true, jobOpening: { select: { requisition: { select: { legalEntityId: true } } } } } });
    const companyOf = new Map(apps.filter((a) => a.jobOpening.requisition).map((a) => [a.candidateId, a.jobOpening.requisition!.legalEntityId]));
    for (const c of openConflicts) {
      const company = companyOf.get(c.candidateId);
      const reviewers = company ? holdersFor(grants, company, ["CEO", "MANAGEMENT"]) : grants.filter((g) => (g.role === "CEO" || g.role === "MANAGEMENT") && g.legalEntityId == null);
      for (const u of new Set(reviewers.map((h) => h.userId))) {
        if (u === c.userId) continue;
        messages.push({ userId: u, kind: "APPROVAL", ruleKey: "rec-conflict-review", occurrence: c.createdAt.toISOString(), entityType: "RecConflict", entityId: c.id, title: "A candidate may be linked to an employee — review the possible conflict", link: "/hr-ops/recruitment/approvals", priority: "HIGH" });
      }
    }
  }

  return { messages, flagsRaised, flagsResolved, hardMatches: hard };
}

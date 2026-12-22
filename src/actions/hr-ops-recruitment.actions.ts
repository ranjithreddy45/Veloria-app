"use server";

// ============================================================
// HR-ops recruitment (spec 6): requisitions and their deadlines, the
// candidate's HR panel (stages, declarations, scorecards, offer approvals),
// the approvals and conflicts queue, band policies and settings, the bench.
// Every action checks access and the "recruitment" switch on the server;
// fair-hiring rules apply to everyone, founders included. Every change is
// audited. All exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { RECRUIT_WORK_ROLES, canAdministerHrOps, canRaiseRequisition, canReadCandidates, canSeeOfferPay, departmentScopedRecruitCompanies, holds, holdsAnywhere, recruitCompanies, requisitionAccess } from "@/lib/hr-ops/access";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import {
  APPROVAL_LABEL,
  BAND_LABEL,
  BANDS,
  CLOCK_LABEL,
  DELAY_LABEL,
  EXIT_STAGES,
  FOLLOWING_STAGES,
  RECOMMENDATIONS,
  RECOMMENDATION_LABEL,
  REQ_STATUS_LABEL,
  SCORE_CRITERIA,
  SKIPPABLE_STAGES,
  SPEC_STAGES,
  STAGE_LABEL,
  checkMove,
  checkPolicy,
  clockLostMinutes,
  clockStart,
  currentStage,
  deadlinesFrom,
  deadlineStates,
  furthestStep,
  holdIntervals,
  hrAttributableLateMinutes,
  isActiveReq,
  isAnyStage,
  isConflicted,
  isManagementClock,
  isReferral,
  pickPolicy,
  policyKey,
  scorecardVisibility,
  candidateDeclarationGaps,
  hiringWaiting,
  raiseGap,
  MAX_REQUEST_POSITIONS,
  type ApprovalKind,
  type HiringWaiting,
  type Band,
  type ClockKind,
  type Complexity,
  type OfferApprovalKind,
  type ReqStatus,
  type Urgency,
} from "@/lib/hr-ops/recruitment";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, logConfidentialView, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { notifyNow, type Message } from "@/lib/hr-ops/server/engine-runner";
import { fullName } from "@/lib/hr-ops/server/people";
import { offerReleaseGaps } from "@/lib/hr-ops/server/recruit-hooks";
import { canOpenHref, crmAccessFrom, type CrmAccess } from "@/lib/hr-ops/scorecard-links";
import {
  REC_SETTING_KEYS,
  approversFor,
  closeClocks,
  conflictsFor,
  conflictedSet,
  fairHiringCheck,
  involvement,
  legalEntityForCode,
  liveGrants,
  holdersFor,
  type Holder,
  loadBandPolicies,
  loadRecruitSettings,
  meetClock,
  moveStage,
  departmentForOpening,
  departmentOfRequisition,
  departmentResolver,
  offerContext,
  offerFrameCheck,
  recordDeclaration,
  recordReferralConflict,
  scanHardMatches,
  startClock,
} from "@/lib/hr-ops/server/recruitment";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("recruitment"))) return no("Recruitment accountability is switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

async function admin(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management can change recruitment settings.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const refresh = (requisitionId?: string | null, candidateId?: string | null) => {
  revalidatePath("/hr-ops/recruitment");
  revalidatePath("/hr-ops/recruitment/approvals");
  revalidatePath("/hr-ops/approvals");
  if (requisitionId) revalidatePath(`/hr-ops/recruitment/${requisitionId}`);
  if (candidateId) revalidatePath(`/recruitment/candidates/${candidateId}`);
};

const isMgmtFor = (ctx: HrOpsContext, legalEntityId: string | null) =>
  legalEntityId ? holds(ctx.viewer, ["CEO", "MANAGEMENT"], { legalEntityId }) : holds(ctx.viewer, ["CEO", "MANAGEMENT"]);

/**
 * May this manager decide a requisition? Never the raiser's — unless nobody
 * else holds Management for that company (owner decision 22 Dec).
 */
function mayDecideRequisition(ctx: HrOpsContext, r: { legalEntityId: string; raisedById: string }, mgmtGrants: Holder[]): boolean {
  if (!isMgmtFor(ctx, r.legalEntityId)) return false;
  if (r.raisedById !== ctx.userId) return true;
  return holdersFor(mgmtGrants, r.legalEntityId).every((g) => g.userId === ctx.userId);
}

/** May work a candidate's hiring: a hiring role for the company, or the ATS's own write permission. */
function canWorkFor(ctx: HrOpsContext, legalEntityId: string | null): boolean {
  if (ctx.role && hasPermission(ctx.role, "recruit:write")) return true;
  return legalEntityId ? holds(ctx.viewer, RECRUIT_WORK_ROLES, { legalEntityId }) : holdsAnywhere(ctx.viewer, RECRUIT_WORK_ROLES);
}
/** Menus and lists only — whether recruitment screens are shown at all. Never a record check (use canReadFor). */
function canReadRecruit(ctx: HrOpsContext): boolean {
  return (!!ctx.role && hasPermission(ctx.role, "recruit:read")) || holdsAnywhere(ctx.viewer, [...RECRUIT_WORK_ROLES, "AUDITOR", "VERIFIER", "DEPARTMENT_HEAD"]);
}
/** May read this company's candidate records: the ATS's own read permission (the ATS is company-wide), or a company-wide recruitment grant there (M5). */
function canReadFor(ctx: HrOpsContext, legalEntityId: string | null): boolean {
  if (ctx.role && hasPermission(ctx.role, "recruit:read")) return true;
  return legalEntityId ? canReadCandidates(ctx.viewer, legalEntityId) : holds(ctx.viewer, [...RECRUIT_WORK_ROLES, "AUDITOR", "VERIFIER", "DEPARTMENT_HEAD"]);
}
/** People whose clocks count as management time for a company: CEO, Management and Department Head grant holders there (D70). */
function managementUsersFor(grants: { userId: string; role: string; legalEntityId: string | null }[], legalEntityId: string): Set<string> {
  return new Set(grants.filter((g) => ["CEO", "MANAGEMENT", "DEPARTMENT_HEAD"].includes(g.role) && (g.legalEntityId == null || g.legalEntityId === legalEntityId)).map((g) => g.userId));
}

async function approvalDueAt(from: Date): Promise<Date> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: "approval.dueHours" }, select: { value: true } });
  const n = Number(row?.value);
  return new Date(from.getTime() + (Number.isFinite(n) && n > 0 ? n : 24) * 3_600_000);
}

async function names(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = Array.from(new Set(ids.filter(Boolean) as string[]));
  if (!list.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name ?? "—"]));
}

/** The company of a candidate's hiring: its requisitions' company, else the ATS opening's short code. */
async function candidateCompany(candidateId: string): Promise<string | null> {
  const app = await prisma.recApplication.findFirst({
    where: { candidateId },
    orderBy: { createdAt: "desc" },
    select: { jobOpening: { select: { entityId: true, requisition: { select: { legalEntityId: true } } } } },
  });
  if (app?.jobOpening.requisition) return app.jobOpening.requisition.legalEntityId;
  const c = await prisma.recCandidate.findUnique({ where: { id: candidateId }, select: { entityId: true } });
  return legalEntityForCode(app?.jobOpening.entityId ?? c?.entityId ?? "BILLION");
}

/** Where approvers, interviewers and evaluators outside the hiring team do their part (M1). */
const MY_PART_LINK = "/hr-ops/recruitment/my-part";

/** The CRM pages (ATS, People) this viewer's own permissions open — links to anything else show as plain text. */
async function viewerCrmAccess(): Promise<CrmAccess> {
  return crmAccessFrom(await auth());
}

/** Event that marks an ATS opening made by a hiring request (raised without one): it was never live, so it follows the request. */
const OPENING_CREATED = "OPENING_CREATED";

const minutesLabel = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`);

// ------------------------------------------------------------
// Requisitions — list
// ------------------------------------------------------------
export interface RequisitionRow {
  id: string;
  title: string;
  company: string;
  band: Band;
  bandLabel: string;
  urgency: Urgency;
  complexity: Complexity;
  status: ReqStatus;
  statusLabel: string;
  ownerName: string;
  positions: number;
  candidates: number;
  raisedAt: string;
  approvedAt: string | null;
  deadlines: { kind: string; label: string; dueAt: string; metAt: string | null; breached: boolean; daysLeft: number }[];
  next: { label: string; daysLeft: number; breached: boolean } | null;
  delays: string[];
  inactive: boolean;
  mgmtLostMinutes: number;
  mgmtLostLabel: string;
}

export interface RaiseOptions {
  openings: { id: string; title: string; legalEntityId: string | null; company: string }[];
  /** Recruiting-role holders; `companyIds` null = every company. */
  owners: { userId: string; name: string; companyIds: string[] | null }[];
  benchRoles: { id: string; name: string }[];
  /** Companies and departments this person may raise for (a Department Head: their own). */
  companies: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  maxPositions: number;
}

export interface RequisitionListViewer {
  /** Works hiring (CEO, Management, HR head, HR executive, recruiter) — sees the bench, band policy and the whole list. */
  isHiringTeam: boolean;
  /** The CRM's recruitment module (ATS) opens for them. */
  canOpenAts: boolean;
}

export async function getRequisitions(): Promise<Result<{ rows: RequisitionRow[]; canRaise: boolean; isManagement: boolean; raise: RaiseOptions | null; viewer: RequisitionListViewer }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!canReadRecruit(ctx)) return no("You have no part in hiring requests. If you're asked to approve, interview or evaluate a candidate, it's on My part in hiring. To raise a hiring request for your department, ask management for the Department Head role.");
  const companies = recruitCompanies(ctx.viewer);
  // S-7: a Department Head's grant names a department — list their companies' requisitions, then keep only their department's (below).
  const deptCos = companies === "all" ? [] : departmentScopedRecruitCompanies(ctx.viewer);
  const extra = deptCos === "all" ? [{}] : deptCos.length ? [{ legalEntityId: { in: deptCos } }] : [];
  const where: Prisma.RecRequisitionWhereInput =
    companies === "all" ? {} : { OR: [{ ownerUserId: ctx.userId }, { raisedById: ctx.userId }, ...(companies.length ? [{ legalEntityId: { in: companies } }] : []), ...extra] };
  const now = new Date();
  const found = await prisma.recRequisition.findMany({
    where,
    orderBy: [{ status: "asc" }, { raisedAt: "desc" }],
    take: 300,
    select: {
      id: true, band: true, urgency: true, complexity: true, status: true, ownerUserId: true, raisedAt: true, approvedAt: true,
      shortlistDueAt: true, offerDueAt: true, joinDueAt: true, firstShortlistAt: true, offersAcceptedAt: true, joinedAt: true,
      legalEntity: { select: { name: true } },
      jobOpening: { select: { postingTitle: true, numberOfPositions: true, department: true, _count: { select: { applications: true } } } },
      delayFlags: { where: { resolvedAt: null }, select: { kind: true } },
      clocks: { select: { kind: true, ownerUserId: true, dueAt: true, metAt: true, closedAt: true } },
      events: { where: { kind: { in: ["HELD", "RESUMED"] } }, select: { kind: true, createdAt: true } },
      legalEntityId: true, heldAt: true, closedAt: true, raisedById: true, departmentId: true,
    },
  });
  const deptOf = await departmentResolver();
  // The department chosen when it was raised wins over the opening's text.
  const rows = found.filter((r) => requisitionAccess(ctx.viewer, { ...r, departmentId: r.departmentId ?? deptOf(r.jobOpening.department) }).canView);
  const [who, mgmtGrants] = await Promise.all([names(rows.map((r) => r.ownerUserId)), liveGrants(["CEO", "MANAGEMENT", "DEPARTMENT_HEAD"])]);
  const out: RequisitionRow[] = rows.map((r) => {
    const ds = deadlineStates(r, now);
    const pending = ds.filter((d) => !d.metAt);
    const nx = pending[0];
    const mgmtUsers = managementUsersFor(mgmtGrants, r.legalEntityId);
    const holdsOf = holdIntervals(r.events, r.heldAt);
    const lost = r.clocks.filter((c) => isManagementClock(c, { managementUserIds: mgmtUsers, requisitionOwnerId: r.ownerUserId })).reduce((a, c) => a + clockLostMinutes(c, now, holdsOf), 0);
    return {
      id: r.id, title: r.jobOpening.postingTitle, company: r.legalEntity.name, band: r.band, bandLabel: BAND_LABEL[r.band], urgency: r.urgency, complexity: r.complexity,
      status: r.status, statusLabel: REQ_STATUS_LABEL[r.status], ownerName: who.get(r.ownerUserId) ?? "—", positions: r.jobOpening.numberOfPositions,
      candidates: r.jobOpening._count.applications, raisedAt: r.raisedAt.toISOString(), approvedAt: r.approvedAt?.toISOString() ?? null,
      deadlines: ds.map((d) => ({ kind: d.kind, label: DELAY_LABEL[d.kind], dueAt: d.dueAt.toISOString(), metAt: d.metAt?.toISOString() ?? null, breached: d.breached, daysLeft: d.daysLeft })),
      next: nx && isActiveReq(r.status) ? { label: DELAY_LABEL[nx.kind], daysLeft: nx.daysLeft, breached: nx.breached } : null,
      delays: r.delayFlags.filter((f) => f.kind !== "INACTIVE").map((f) => DELAY_LABEL[f.kind]),
      inactive: r.delayFlags.some((f) => f.kind === "INACTIVE"),
      mgmtLostMinutes: lost,
      mgmtLostLabel: lost ? minutesLabel(lost) : "—",
    };
  });
  const canRaise = holdsAnywhere(ctx.viewer, [...RECRUIT_WORK_ROLES, "DEPARTMENT_HEAD"]);
  let raise: RaiseOptions | null = null;
  if (canRaise) {
    const [openings, entities, grants, bench, departments] = await Promise.all([
      prisma.recJobOpening.findMany({ where: { requisition: null, status: { in: ["IN_PROGRESS", "ON_HOLD"] } }, select: { id: true, postingTitle: true, entityId: true, department: true }, orderBy: { createdAt: "desc" }, take: 200 }),
      prisma.legalEntity.findMany({ where: { isActive: true }, select: { id: true, name: true, shortCode: true }, orderBy: { order: "asc" } }),
      liveGrants(RECRUIT_WORK_ROLES),
      prisma.recBenchRole.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.department.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    const byCode = new Map(entities.flatMap((e) => [[e.shortCode ?? e.id, e], [e.id, e]] as const));
    const ownerNames = await names(grants.map((g) => g.userId));
    const ownerGrants = grants.filter((g) => ["HR_HEAD", "HR_EXECUTIVE", "RECRUITER"].includes(g.role));
    // Pairs of company and department this person may raise for: HR for any department, a Department Head for their own.
    const raisable = (le: string) => departments.filter((d) => canRaiseRequisition(ctx.viewer, le, d.id));
    const companiesOk = entities.filter((e) => raisable(e.id).length);
    raise = {
      openings: openings
        .filter((o) => {
          const le = byCode.get(o.entityId)?.id;
          return !!le && canRaiseRequisition(ctx.viewer, le, deptOf(o.department));
        })
        .map((o) => ({ id: o.id, title: o.postingTitle, legalEntityId: byCode.get(o.entityId)?.id ?? null, company: byCode.get(o.entityId)?.name ?? o.entityId })),
      owners: Array.from(new Set(ownerGrants.map((g) => g.userId)))
        .map((userId) => {
          const mine = ownerGrants.filter((g) => g.userId === userId);
          // A company-wide grant (not narrowed to a department or location) counts for that company, as the server checks.
          const wide = mine.filter((g) => g.departmentId == null && g.location == null);
          return { userId, name: ownerNames.get(userId) ?? "—", companyIds: wide.some((g) => g.legalEntityId == null) ? null : Array.from(new Set(wide.map((g) => g.legalEntityId!))) };
        })
        .filter((o) => o.companyIds === null || o.companyIds.length)
        .sort((a, b) => a.name.localeCompare(b.name)),
      benchRoles: bench,
      companies: companiesOk.map((e) => ({ id: e.id, name: e.name })),
      departments: departments.filter((d) => companiesOk.some((e) => canRaiseRequisition(ctx.viewer, e.id, d.id))),
      maxPositions: MAX_REQUEST_POSITIONS,
    };
  }
  const crm = await viewerCrmAccess();
  return ok({
    rows: out, canRaise, isManagement: holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT"]), raise,
    viewer: { isHiringTeam: canWorkFor(ctx, null), canOpenAts: canOpenHref("/recruitment", crm) },
  });
}

// ------------------------------------------------------------
// Requisitions — raise, decide, steps, hold/resume/cancel, delay reasons
// ------------------------------------------------------------
const RaiseInput = z.object({
  /** An existing ATS opening. Leave it out to raise a hiring request: the role, department, company and headcount below, and the server makes the opening. */
  jobOpeningId: z.string().nullable().optional(),
  role: z.string().max(200).nullable().optional(),
  /** A Department id (never free text). Required without an opening; with one, it overrides the opening's department text. */
  departmentId: z.string().nullable().optional(),
  legalEntityId: z.string().nullable().optional(),
  positions: z.number().nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  band: z.enum(BANDS),
  urgency: z.enum(["NORMAL", "URGENT"]),
  complexity: z.enum(["STANDARD", "COMPLEX"]),
  ownerUserId: z.string().nullable().optional(),
  reason: z.string().max(2000),
  ctcBandMax: z.number().positive().max(50_000_000).nullable().optional(),
  signingDate: z.string().nullable().optional(),
  benchRoleId: z.string().nullable().optional(),
});

/**
 * Raise a requisition, either from an existing ATS opening, or as a hiring
 * request with no opening yet: the server then makes the ATS opening, on hold
 * (not on the careers page), titled with the role and filed under the chosen
 * department. HR completes it in the ATS and marks it published from the
 * requisition. Department Heads raise for their own department.
 */
export async function raiseRequisition(input: z.infer<typeof RaiseInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = RaiseInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const d = p.data;
  const signingDate = d.signingDate ? new Date(d.signingDate) : null;
  const gap = raiseGap({
    jobOpeningId: d.jobOpeningId || null, role: d.role ?? null, departmentId: d.departmentId || null, legalEntityId: d.legalEntityId || null, positions: d.positions ?? null,
    // The owner is resolved below, once the company is known.
    ownerUserId: d.ownerUserId || "resolved-below", reason: d.reason, band: d.band, signingDate, benchRoleId: d.benchRoleId || null,
  });
  if (gap) return no(gap);
  const department = d.departmentId ? await prisma.department.findFirst({ where: { id: d.departmentId, isActive: true }, select: { id: true, name: true } }) : null;
  if (d.departmentId && !department) return no("That department no longer exists — pick another.");

  // Where the position is: an existing opening, or one to make for the request.
  let legalEntityId: string;
  let title: string;
  let departmentId: string | null;
  let opening: { id: string } | { make: { entityId: string; postingTitle: string; department: string; city: string | null; numberOfPositions: number } };
  if (d.jobOpeningId) {
    const o = await prisma.recJobOpening.findUnique({ where: { id: d.jobOpeningId }, select: { id: true, entityId: true, postingTitle: true, department: true, status: true, requisition: { select: { id: true } } } });
    if (!o) return no("That job opening no longer exists.");
    if (o.requisition) return no("This position already has a requisition.");
    if (o.status !== "IN_PROGRESS" && o.status !== "ON_HOLD") return no("That opening is closed — pick an open one, or raise a request without one.");
    const le = await legalEntityForCode(o.entityId);
    if (!le) return no("The opening's company isn't set up — ask an admin.");
    const matched = await departmentForOpening(o.department);
    // S-7: a Department Head raises for their own department — the opening's, and the one chosen if it differs.
    if (!canRaiseRequisition(ctx.viewer, le, matched) || (department && !canRaiseRequisition(ctx.viewer, le, department.id))) return no("You can't raise requisitions for this company or department.");
    legalEntityId = le;
    title = o.postingTitle;
    // The chosen department wins over the opening's text.
    departmentId = department?.id ?? matched;
    opening = { id: o.id };
  } else {
    const le = await prisma.legalEntity.findFirst({ where: { id: d.legalEntityId!, isActive: true }, select: { id: true, shortCode: true } });
    if (!le) return no("That company isn't set up — pick another.");
    if (!canRaiseRequisition(ctx.viewer, le.id, department!.id)) return no("You can raise hiring requests only for your own department. Ask HR to raise this one.");
    legalEntityId = le.id;
    title = d.role!.trim();
    departmentId = department!.id;
    opening = { make: { entityId: le.shortCode ?? le.id, postingTitle: title, department: department!.name, city: d.city || null, numberOfPositions: d.positions! } };
  }
  // The owner: someone holding a recruiting role for the company. Left blank, the
  // only such person; with nobody holding one yet, the person raising it (they
  // can hand it to HR later with "Change owner").
  const recruiters = Array.from(new Set(holdersFor(await liveGrants(["HR_HEAD", "HR_EXECUTIVE", "RECRUITER"]), legalEntityId).map((g) => g.userId)));
  let ownerUserId: string;
  if (d.ownerUserId) {
    if (!recruiters.includes(d.ownerUserId) && !(recruiters.length === 0 && d.ownerUserId === ctx.userId)) return no("The owner must hold a recruiting role (HR head, HR executive or recruiter) for this company.");
    ownerUserId = d.ownerUserId;
  } else if (recruiters.length === 1) ownerUserId = recruiters[0];
  else if (recruiters.length === 0) ownerUserId = ctx.userId;
  else return no("Pick the owner: the HR person or recruiter accountable for the deadlines.");
  try {
    const r = await prisma.$transaction(async (tx) => {
      let jobOpeningId: string;
      if ("make" in opening) {
        // On hold until HR publishes it: an ON_HOLD opening is not on the careers page.
        const made = await tx.recJobOpening.create({
          data: { ...opening.make, status: "ON_HOLD", hiringManagerId: ctx.userId, assignedRecruiterId: ownerUserId, description: d.reason, createdById: ctx.userId },
          select: { id: true },
        });
        jobOpeningId = made.id;
      } else jobOpeningId = opening.id;
      const created = await tx.recRequisition.create({
        data: {
          jobOpeningId, legalEntityId, departmentId, band: d.band, urgency: d.urgency, complexity: d.complexity, ownerUserId,
          reason: d.reason.trim(), ctcBandMax: d.ctcBandMax ?? null, signingDate, benchRoleId: d.benchRoleId || null, raisedById: ctx.userId,
        },
        select: { id: true, raisedAt: true },
      });
      await tx.recRequisitionEvent.create({ data: { requisitionId: created.id, kind: "RAISED", toStatus: "RAISED", note: d.reason.trim(), actorId: ctx.userId } });
      if ("make" in opening) await tx.recRequisitionEvent.create({ data: { requisitionId: created.id, kind: OPENING_CREATED, note: "ATS opening made for this request, on hold until published", actorId: ctx.userId } });
      return { ...created, jobOpeningId };
    });
    await startClock({ requisitionId: r.id, kind: "REQUISITION_DECISION", subjectId: r.id, ownerUserId: null, startedAt: r.raisedAt });
    await writeHrOpsAudit({ entityType: "RecRequisition", entityId: r.id, action: "RAISE", newValue: { band: d.band, urgency: d.urgency, complexity: d.complexity, ownerUserId, departmentId, jobOpeningId: r.jobOpeningId, openingMade: "make" in opening }, actorId: ctx.userId, reason: d.reason });
    const grants = await liveGrants(["CEO", "MANAGEMENT"]);
    const deciders = Array.from(new Set(holdersFor(grants, legalEntityId).map((h) => h.userId))).filter((u) => u !== ctx.userId);
    await notifyNow(deciders.map((userId): Message => ({ userId, kind: "APPROVAL", ruleKey: "rec-raised", occurrence: "raised", entityType: "RecRequisition", entityId: r.id, title: `Requisition to approve: ${title}`, link: "/hr-ops/recruitment/approvals", priority: "HIGH" })));
    refresh(r.id);
    return ok({ id: r.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecRequisition", entityId: "id" in opening ? opening.id : "new" }));
  }
}

export async function decideRequisition(input: { id: string; decision: "APPROVE" | "DECLINE"; note?: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const r = await prisma.recRequisition.findUnique({ where: { id: input.id }, select: { id: true, status: true, legalEntityId: true, raisedById: true, band: true, urgency: true, complexity: true, signingDate: true, ownerUserId: true, jobOpeningId: true, jobOpening: { select: { postingTitle: true } }, events: { where: { kind: OPENING_CREATED }, select: { id: true } } } });
  if (!r) return no("Requisition not found.");
  if (!isMgmtFor(ctx, r.legalEntityId)) return no("Only management decides requisitions.");
  // Someone other than the raiser decides — unless nobody else holds Management
  // for this company (owner decision 22 Dec): then the raiser may, and the
  // history says so.
  const selfDecided = r.raisedById === ctx.userId;
  if (selfDecided && !mayDecideRequisition(ctx, r, await liveGrants(["CEO", "MANAGEMENT"]))) return no("Someone other than the person who raised it decides a requisition. Another member of management can approve it.");
  const selfNote = selfDecided ? "Decided by the person who raised it: nobody else holds Management for this company." : null;
  if (r.status !== "RAISED") return no("This requisition has already been decided.");
  const note = input.note?.trim() || null;
  try {
    if (input.decision === "DECLINE") {
      if (!note || note.length < 5) return no("Give the reason for declining.");
      await prisma.$transaction(async (tx) => {
        await tx.recRequisition.update({ where: { id: r.id }, data: { status: "CANCELLED", decidedById: ctx.userId, decisionNote: note, closeReason: `Declined: ${note}` } });
        await tx.recRequisitionEvent.create({ data: { requisitionId: r.id, kind: "DECLINED", fromStatus: "RAISED", toStatus: "CANCELLED", note: [note, selfNote].filter(Boolean).join(" · "), actorId: ctx.userId } });
        // An opening made for this request was never live: it closes with it.
        if (r.events.length) await tx.recJobOpening.update({ where: { id: r.jobOpeningId }, data: { status: "CANCELLED" } });
      });
      await notifyNow([{ userId: r.raisedById, kind: "DECIDED", ruleKey: "rec-declined", occurrence: "declined", entityType: "RecRequisitionRaiser", entityId: r.id, title: `Requisition declined: ${r.jobOpening.postingTitle}`, link: `/hr-ops/recruitment/${r.id}`, priority: "NORMAL" }]);
    } else {
      const policy = pickPolicy(await loadBandPolicies(), r.band, r.urgency, r.complexity);
      if (!policy) return no("No active band policy covers this band — set one in Recruitment settings.");
      if (policy.countFrom === "SIGNING" && !r.signingDate) return no("This band counts from the signing date, which isn't set.");
      const now = new Date();
      const startAt = clockStart({ countFrom: policy.countFrom, approvedAt: now, signingDate: r.signingDate });
      const dues = deadlinesFrom(startAt, policy);
      await prisma.$transaction(async (tx) => {
        const n = await tx.recRequisition.updateMany({
          where: { id: r.id, status: "RAISED" },
          data: {
            status: "APPROVED", approvedAt: now, decidedById: ctx.userId, decisionNote: note, policyKey: policy.key,
            shortlistDays: policy.shortlistDays, offerDays: policy.offerDays, joinDays: policy.joinDays, clockStartAt: startAt, ...dues,
          },
        });
        if (n.count !== 1) throw new Error("already decided");
        await tx.recRequisitionEvent.create({ data: { requisitionId: r.id, kind: "APPROVED", fromStatus: "RAISED", toStatus: "APPROVED", note: [note ?? `Policy ${policy.key}`, selfNote].filter(Boolean).join(" · "), actorId: ctx.userId } });
      });
      await notifyNow([
        { userId: r.ownerUserId, kind: "ASSIGNED", ruleKey: "rec-approved", occurrence: "approved", entityType: "RecRequisitionOwner", entityId: r.id, title: `Requisition approved — the hiring clock has started: ${r.jobOpening.postingTitle}`, link: `/hr-ops/recruitment/${r.id}`, priority: "NORMAL" },
        // Whoever raised it (a Department Head, say) hears the decision too.
        ...(r.raisedById !== r.ownerUserId ? [{ userId: r.raisedById, kind: "DECIDED", ruleKey: "rec-approved", occurrence: "approved", entityType: "RecRequisitionRaiser", entityId: r.id, title: `Requisition approved: ${r.jobOpening.postingTitle}`, link: `/hr-ops/recruitment/${r.id}`, priority: "NORMAL" } satisfies Message] : []),
      ]);
    }
    await meetClock("REQUISITION_DECISION", r.id);
    if (input.decision === "DECLINE") await closeClocks(r.id);
    await writeHrOpsAudit({ entityType: "RecRequisition", entityId: r.id, action: input.decision, actorId: ctx.userId, reason: [note, selfNote].filter(Boolean).join(" · ") || null });
    refresh(r.id);
    return ok({ id: r.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecRequisition", entityId: r.id }));
  }
}

export async function setRequisitionStep(input: { id: string; step: "JD_FINALISED" | "PUBLISHED" }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const r = await prisma.recRequisition.findUnique({ where: { id: input.id }, select: { id: true, status: true, legalEntityId: true, ownerUserId: true, raisedById: true, departmentId: true, jdFinalisedAt: true, publishedAt: true, jobOpeningId: true, jobOpening: { select: { department: true, status: true } } } });
  if (!r) return no("Requisition not found.");
  if (!requisitionAccess(ctx.viewer, { ...r, departmentId: await departmentOfRequisition(r) }).canWork) return no("Only the owner or the hiring team can update this requisition.");
  if (!isActiveReq(r.status)) return no("The requisition isn't running (approve or resume it first).");
  if (input.step === "JD_FINALISED" && r.jdFinalisedAt) return no("The JD is already finalised.");
  if (input.step === "PUBLISHED" && !r.jdFinalisedAt) return no("Finalise the JD before publishing.");
  if (input.step === "PUBLISHED" && r.publishedAt) return no("Already published.");
  const next: ReqStatus = r.status === "SOURCING" ? "SOURCING" : input.step;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.recRequisition.update({ where: { id: r.id }, data: { ...(input.step === "JD_FINALISED" ? { jdFinalisedAt: new Date() } : { publishedAt: new Date() }), status: next } });
      await tx.recRequisitionEvent.create({ data: { requisitionId: r.id, kind: input.step, fromStatus: r.status, toStatus: next, actorId: ctx.userId } });
      // Published means live: an opening still on hold (one made for a hiring request) goes on the careers page.
      if (input.step === "PUBLISHED" && r.jobOpening.status === "ON_HOLD") await tx.recJobOpening.update({ where: { id: r.jobOpeningId }, data: { status: "IN_PROGRESS" } });
    });
    await writeHrOpsAudit({ entityType: "RecRequisition", entityId: r.id, action: input.step, actorId: ctx.userId });
    refresh(r.id);
    return ok({ id: r.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecRequisition", entityId: r.id }));
  }
}

export async function changeRequisitionState(input: { id: string; action: "HOLD" | "RESUME" | "CANCEL"; reason?: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const r = await prisma.recRequisition.findUnique({
    where: { id: input.id },
    select: { id: true, status: true, legalEntityId: true, jobOpeningId: true, jdFinalisedAt: true, publishedAt: true, jobOpening: { select: { _count: { select: { applications: true } } } }, events: { where: { kind: OPENING_CREATED }, select: { id: true } } },
  });
  if (!r) return no("Requisition not found.");
  if (!isMgmtFor(ctx, r.legalEntityId)) return no("Only management holds, resumes or cancels a requisition.");
  const reason = input.reason?.trim() ?? "";
  let next: ReqStatus;
  if (input.action === "HOLD") {
    if (!isActiveReq(r.status)) return no("Only a running requisition can be put on hold.");
    if (reason.length < 5) return no("Give the reason for the hold.");
    next = "ON_HOLD";
  } else if (input.action === "RESUME") {
    if (r.status !== "ON_HOLD") return no("This requisition isn't on hold.");
    next = furthestStep({ jdFinalisedAt: r.jdFinalisedAt, publishedAt: r.publishedAt, hasCandidates: r.jobOpening._count.applications > 0 });
  } else {
    if (r.status === "FILLED" || r.status === "CANCELLED") return no("This requisition is already closed.");
    if (reason.length < 5) return no("Give the reason for cancelling.");
    next = "CANCELLED";
  }
  try {
    await prisma.$transaction(async (tx) => {
      await tx.recRequisition.update({
        where: { id: r.id },
        data: { status: next, ...(input.action === "HOLD" ? { holdReason: reason } : {}), ...(input.action === "CANCEL" ? { closeReason: reason } : {}) },
      });
      await tx.recRequisitionEvent.create({ data: { requisitionId: r.id, kind: input.action === "HOLD" ? "HELD" : input.action === "RESUME" ? "RESUMED" : "CANCELLED", fromStatus: r.status, toStatus: next, note: reason || null, actorId: ctx.userId } });
      // The ATS opening follows (D55). One made for a hiring request stays off the careers page until it is published.
      const resumeTo = r.publishedAt || !r.events.length ? "IN_PROGRESS" : "ON_HOLD";
      await tx.recJobOpening.update({ where: { id: r.jobOpeningId }, data: { status: input.action === "HOLD" ? "ON_HOLD" : input.action === "RESUME" ? resumeTo : "CANCELLED" } });
    });
    // A cancelled requisition stops every open clock there (M7).
    if (input.action === "CANCEL") {
      await meetClock("REQUISITION_DECISION", r.id);
      await closeClocks(r.id);
    }
    await writeHrOpsAudit({ entityType: "RecRequisition", entityId: r.id, action: input.action, oldValue: r.status, newValue: next, actorId: ctx.userId, reason: reason || null });
    refresh(r.id);
    return ok({ id: r.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecRequisition", entityId: r.id }));
  }
}

export async function setRequisitionOwner(input: { id: string; ownerUserId: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const r = await prisma.recRequisition.findUnique({ where: { id: input.id }, select: { id: true, status: true, legalEntityId: true, ownerUserId: true } });
  if (!r) return no("Requisition not found.");
  if (!isMgmtFor(ctx, r.legalEntityId) && !holds(ctx.viewer, ["HR_HEAD"], { legalEntityId: r.legalEntityId })) return no("Only management or the HR head changes the owner.");
  if (r.status === "FILLED" || r.status === "CANCELLED") return no("This requisition is closed.");
  const ownerOk = (await liveGrants(["HR_HEAD", "HR_EXECUTIVE", "RECRUITER"])).some((g) => g.userId === input.ownerUserId && holdersFor([g], r.legalEntityId).length);
  if (!ownerOk) return no("The owner must hold a recruiting role for this company.");
  try {
    await prisma.$transaction(async (tx) => {
      await tx.recRequisition.update({ where: { id: r.id }, data: { ownerUserId: input.ownerUserId } });
      await tx.recRequisitionEvent.create({ data: { requisitionId: r.id, kind: "OWNER", note: `Owner changed`, actorId: ctx.userId } });
    });
    await writeHrOpsAudit({ entityType: "RecRequisition", entityId: r.id, action: "OWNER", field: "ownerUserId", oldValue: r.ownerUserId, newValue: input.ownerUserId, actorId: ctx.userId });
    refresh(r.id);
    return ok({ id: r.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecRequisition", entityId: r.id }));
  }
}

export async function explainDelay(input: { flagId: string; reason: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const reason = input.reason.trim();
  if (reason.length < 10) return no("Explain the delay in a sentence (at least 10 characters).");
  const f = await prisma.recDelayFlag.findUnique({ where: { id: input.flagId }, select: { id: true, reason: true, requisition: { select: { id: true, legalEntityId: true, ownerUserId: true, raisedById: true } } } });
  if (!f) return no("Delay not found.");
  // D53: the owner explains — one chance, so nobody else can use it up (L2).
  if (f.requisition.ownerUserId !== ctx.userId) return no("Only the requisition's owner explains its delays.");
  if (f.reason) return no("This delay is already explained.");
  try {
    await prisma.recDelayFlag.update({ where: { id: f.id }, data: { reason, reasonById: ctx.userId } });
    await writeHrOpsAudit({ entityType: "RecDelayFlag", entityId: f.id, action: "EXPLAIN", actorId: ctx.userId, reason });
    refresh(f.requisition.id);
    return ok({ id: f.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecDelayFlag", entityId: f.id }));
  }
}

// ------------------------------------------------------------
// Requisition — detail
// ------------------------------------------------------------
export async function getRequisitionDetail(id: string) {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const r = await prisma.recRequisition.findUnique({
    where: { id },
    include: {
      legalEntity: { select: { name: true } },
      jobOpening: { select: { id: true, postingTitle: true, numberOfPositions: true, department: true, city: true, hiringManagerId: true } },
      benchRole: { select: { id: true, name: true } },
      events: { orderBy: { createdAt: "asc" } },
      clocks: { orderBy: { startedAt: "asc" } },
      delayFlags: { orderBy: { raisedAt: "desc" } },
    },
  });
  if (!r) return no("Requisition not found.");
  const departmentId = await departmentOfRequisition(r);
  const access = requisitionAccess(ctx.viewer, { ...r, departmentId });
  if (!access.canView) return no("You don't have access to this requisition.");
  // Links into the ATS only for those it opens for; everyone else sees names as plain text (spec 2.1: the page itself is the check).
  const crm = await viewerCrmAccess();
  const deptName = departmentId ? (await prisma.department.findUnique({ where: { id: departmentId }, select: { name: true } }))?.name ?? null : null;
  const now = new Date();
  const [apps, stageEvents, policy] = await Promise.all([
    prisma.recApplication.findMany({ where: { jobOpeningId: r.jobOpeningId }, select: { id: true, candidateId: true, stage: true, hrStage: true, candidate: { select: { firstName: true, lastName: true } } } }),
    prisma.recStageEvent.findMany({ where: { requisitionId: r.id }, orderBy: { createdAt: "asc" }, take: 500 }),
    r.policyKey ? prisma.recBandPolicy.findUnique({ where: { key: r.policyKey }, select: { optionalStages: true } }) : null,
  ]);
  const candidateIds = apps.map((a) => a.candidateId);
  const [conflicts, approvals, evaluators] = await Promise.all([
    candidateIds.length ? prisma.recConflict.findMany({ where: { candidateId: { in: candidateIds } }, orderBy: { createdAt: "desc" } }) : [],
    candidateIds.length ? prisma.recApproval.findMany({ where: { candidateId: { in: candidateIds } }, orderBy: { requestedAt: "desc" } }) : [],
    candidateIds.length ? prisma.recEvaluatorAssignment.findMany({ where: { candidateId: { in: candidateIds }, revokedAt: null } }) : [],
  ]);
  const who = await names([
    r.ownerUserId, r.raisedById, r.decidedById, r.jobOpening.hiringManagerId,
    ...r.events.map((e) => e.actorId), ...stageEvents.map((e) => e.actorId), ...r.clocks.map((c) => c.ownerUserId), ...r.delayFlags.map((f) => f.reasonById),
    ...conflicts.map((c) => c.userId), ...approvals.flatMap((a) => [a.requestedById, a.decidedById]), ...evaluators.map((e) => e.userId),
  ]);
  const candName = new Map(apps.map((a) => [a.candidateId, `${a.candidate.firstName} ${a.candidate.lastName}`.trim()]));
  // Management time (D69, D70): only clocks owned by management, after the hiring clock started, without time on hold.
  const mgmtUsers = managementUsersFor(await liveGrants(["CEO", "MANAGEMENT", "DEPARTMENT_HEAD"]), r.legalEntityId);
  const holdsOf = holdIntervals(r.events, r.heldAt);
  const clockRows = r.clocks.map((c) => ({ ...c, management: isManagementClock(c, { managementUserIds: mgmtUsers, requisitionOwnerId: r.ownerUserId }) }));
  const clocks = clockRows.map((c) => ({
    id: c.id, kind: c.kind as ClockKind, label: CLOCK_LABEL[c.kind], ownerName: c.ownerUserId ? who.get(c.ownerUserId) ?? "—" : "Management", startedAt: c.startedAt.toISOString(), dueAt: c.dueAt.toISOString(),
    metAt: c.metAt?.toISOString() ?? null, closedAt: c.closedAt?.toISOString() ?? null, management: c.management, lostMinutes: clockLostMinutes(c, now, holdsOf),
  }));
  const mgmtLost = clocks.filter((c) => c.management).reduce((a, c) => a + c.lostMinutes, 0);
  const deadlines = deadlineStates(r, now).map((d) => ({
    kind: d.kind, label: DELAY_LABEL[d.kind], dueAt: d.dueAt.toISOString(), metAt: d.metAt?.toISOString() ?? null, breached: d.breached, daysLeft: d.daysLeft,
    lateLabel: d.lateMinutes ? minutesLabel(d.lateMinutes) : null,
    hrLateLabel: d.lateMinutes ? minutesLabel(hrAttributableLateMinutes({ dueAt: d.dueAt, metAt: d.metAt ?? new Date(d.dueAt.getTime() + d.lateMinutes * 60_000) }, clockRows, { clockStartAt: r.clockStartAt, holds: holdsOf }, now)) : null,
  }));
  const byStage = new Map<string, { applicationId: string; candidateId: string; name: string }[]>();
  for (const a of apps) {
    const st = currentStage(a.hrStage, a.stage);
    const list = byStage.get(st) ?? [];
    list.push({ applicationId: a.id, candidateId: a.candidateId, name: candName.get(a.candidateId) ?? "—" });
    byStage.set(st, list);
  }
  const history = [
    ...r.events.map((e) => ({ at: e.createdAt.toISOString(), who: e.actorId ? who.get(e.actorId) ?? "—" : "System", text: `${e.kind.replace(/_/g, " ").toLowerCase()}${e.toStatus ? ` → ${REQ_STATUS_LABEL[e.toStatus as ReqStatus] ?? e.toStatus}` : ""}${e.note ? ` — ${e.note}` : ""}` })),
    ...stageEvents.map((e) => ({
      at: e.createdAt.toISOString(),
      who: e.actorId ? who.get(e.actorId) ?? "—" : e.source === "PUBLIC" ? "Careers page" : "System",
      text: `${candName.get(e.candidateId) ?? "Candidate"}: ${e.kind === "ADDED" ? "added" : e.kind === "INTERVIEW_HELD" ? "interview held" : e.kind === "OFFER" ? (e.reason ?? "offer") : e.kind === "POOL_STAGE" ? (e.reason ?? "talent-pool stage") : `${e.fromStage && isAnyStage(e.fromStage) ? STAGE_LABEL[e.fromStage] : "—"} → ${e.toStage && isAnyStage(e.toStage) ? STAGE_LABEL[e.toStage] : "—"}`}${e.kind === "EXIT" || (e.kind === "STAGE" && e.reason) ? ` — ${e.reason}` : ""}${e.approvalId ? " (approved skip)" : ""}`,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return ok({
    id: r.id, title: r.jobOpening.postingTitle, jobOpeningId: r.jobOpening.id, company: r.legalEntity.name, department: deptName ?? r.jobOpening.department, city: r.jobOpening.city,
    // The opening was made for this request (raised without one): HR completes it in the ATS.
    openingMadeForRequest: r.events.some((e) => e.kind === OPENING_CREATED),
    links: { candidates: canOpenHref("/recruitment/candidates/x", crm), opening: canOpenHref(`/recruitment/jobs/${r.jobOpening.id}`, crm) },
    band: r.band, bandLabel: BAND_LABEL[r.band], urgency: r.urgency, complexity: r.complexity, status: r.status, statusLabel: REQ_STATUS_LABEL[r.status],
    reason: r.reason, ctcBandMax: r.ctcBandMax != null ? Number(r.ctcBandMax) : null, signingDate: r.signingDate?.toISOString() ?? null, benchRole: r.benchRole,
    positions: r.jobOpening.numberOfPositions, ownerUserId: r.ownerUserId, ownerName: who.get(r.ownerUserId) ?? "—", raisedBy: who.get(r.raisedById) ?? "—", raisedAt: r.raisedAt.toISOString(),
    decidedBy: r.decidedById ? who.get(r.decidedById) ?? "—" : null, approvedAt: r.approvedAt?.toISOString() ?? null, decisionNote: r.decisionNote, policyKey: r.policyKey,
    clockStartAt: r.clockStartAt?.toISOString() ?? null, heldMinutes: r.heldMinutes, holdReason: r.holdReason, closeReason: r.closeReason,
    jdFinalisedAt: r.jdFinalisedAt?.toISOString() ?? null, publishedAt: r.publishedAt?.toISOString() ?? null,
    optionalStages: (policy?.optionalStages ?? []).map((st) => (isAnyStage(st) ? STAGE_LABEL[st] : st)),
    // Approve/decline is never the raiser's; hold, resume and cancel are any manager's (L4).
    access: { canWork: access.canWork, isManagement: access.isManagement, canDecide: access.isManagement && (r.raisedById !== ctx.userId || mayDecideRequisition(ctx, r, await liveGrants(["CEO", "MANAGEMENT"]))), isOwner: access.isOwner },
    deadlines, clocks, mgmtLostLabel: mgmtLost ? minutesLabel(mgmtLost) : "—",
    pipeline: SPEC_STAGES.map((st) => ({ stage: st, label: STAGE_LABEL[st], candidates: byStage.get(st) ?? [] })),
    exits: EXIT_STAGES.map((st) => ({ stage: st, label: STAGE_LABEL[st], candidates: byStage.get(st) ?? [] })).filter((x) => x.candidates.length),
    flags: r.delayFlags.map((f) => ({ id: f.id, kind: f.kind, label: DELAY_LABEL[f.kind], dueAt: f.dueAt.toISOString(), raisedAt: f.raisedAt.toISOString(), resolvedAt: f.resolvedAt?.toISOString() ?? null, reason: f.reason, reasonBy: f.reasonById ? who.get(f.reasonById) ?? "—" : null })),
    conflicts: conflicts.map((c) => ({ id: c.id, candidateId: c.candidateId, candidate: candName.get(c.candidateId) ?? "—", person: c.userId ? who.get(c.userId) ?? "—" : "An employee without a login", source: c.source, status: c.status, detail: c.detail })),
    evaluators: evaluators.map((e) => ({ candidate: candName.get(e.candidateId) ?? "—", name: who.get(e.userId) ?? "—", reason: e.reason })),
    approvals: approvals.map((a) => ({ id: a.id, kind: a.kind, label: APPROVAL_LABEL[a.kind], candidate: candName.get(a.candidateId) ?? "—", status: a.status, requestedBy: who.get(a.requestedById) ?? "—", requestedAt: a.requestedAt.toISOString(), decidedBy: a.decidedById ? who.get(a.decidedById) ?? "—" : null, reason: a.reason, decisionNote: a.decisionNote })),
    history,
  });
}

// ------------------------------------------------------------
// Approvals and conflicts queue
// ------------------------------------------------------------
async function scopeOfApproval(a: { requisitionId: string | null; offerId: string | null; candidateId: string }): Promise<{ legalEntityId: string | null; departmentId: string | null }> {
  const oc = a.offerId ? await offerContext(a.offerId) : null;
  if (a.requisitionId) return { legalEntityId: (await prisma.recRequisition.findUnique({ where: { id: a.requisitionId }, select: { legalEntityId: true } }))?.legalEntityId ?? null, departmentId: oc?.departmentId ?? null };
  if (oc) return { legalEntityId: oc.legalEntityId, departmentId: oc.departmentId };
  return { legalEntityId: await candidateCompany(a.candidateId), departmentId: null };
}

/** The requisition an approval belongs to: its own, its offer's, or its application's opening's. */
async function approvalRequisitionId(a: { requisitionId: string | null; offerId: string | null; applicationId: string | null }): Promise<string | null> {
  if (a.requisitionId) return a.requisitionId;
  if (a.offerId) {
    const oc = await offerContext(a.offerId);
    if (oc?.requisition) return oc.requisition.id;
  }
  if (a.applicationId) {
    const app = await prisma.recApplication.findUnique({ where: { id: a.applicationId }, select: { jobOpening: { select: { requisition: { select: { id: true } } } } } });
    if (app?.jobOpening.requisition) return app.jobOpening.requisition.id;
  }
  return null;
}

export interface QueueData {
  requisitions: { id: string; title: string; company: string; band: string; raisedBy: string; raisedAt: string; dueAt: string | null; reason: string }[];
  approvals: { id: string; kind: string; label: string; candidateId: string; candidate: string; requestedBy: string; requestedAt: string; dueAt: string; reason: string; detail: string | null; canDecide: boolean; blocked: string | null; approverNames: string[] }[];
  conflicts: { id: string; candidateId: string; candidate: string; person: string; detail: string; createdAt: string; canReview: boolean }[];
  needEvaluator: { candidateId: string; candidate: string; people: string[] }[];
  evaluatorOptions: { userId: string; name: string }[];
  /** The ATS candidate page opens for this viewer (else names show as plain text). Set by getRecruitmentQueue. */
  canOpenCandidates?: boolean;
  /** Everything waiting for this viewer in hiring, this page's items and My part's together. Set by getRecruitmentQueue. */
  waiting?: HiringWaiting;
}

async function buildQueue(ctx: HrOpsContext): Promise<QueueData> {
  const isMgmtAnywhere = holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT"]);
  const [raised, pending, openConflicts] = await Promise.all([
    isMgmtAnywhere ? prisma.recRequisition.findMany({ where: { status: "RAISED" }, include: { legalEntity: { select: { name: true } }, jobOpening: { select: { postingTitle: true } }, clocks: { where: { kind: "REQUISITION_DECISION" }, select: { dueAt: true } } }, orderBy: { raisedAt: "asc" } }) : [],
    prisma.recApproval.findMany({ where: { status: "PENDING" }, orderBy: { requestedAt: "asc" }, take: 200 }),
    isMgmtAnywhere ? prisma.recConflict.findMany({ where: { status: "OPEN" }, orderBy: { createdAt: "asc" }, take: 200 }) : [],
  ]);
  const mgmtGrants = raised.some((r) => r.raisedById === ctx.userId) ? await liveGrants(["CEO", "MANAGEMENT"]) : [];
  const requisitions = raised.filter((r) => mayDecideRequisition(ctx, r, mgmtGrants));
  const approvalRows: QueueData["approvals"] = [];
  for (const a of pending) {
    const sc = await scopeOfApproval(a);
    const le = sc.legalEntityId;
    const res = await approversFor(a.kind, { legalEntityId: le, candidateId: a.candidateId, requesterId: a.requestedById, departmentId: sc.departmentId });
    const canDecide = res.approvers.includes(ctx.userId);
    if (!canDecide && !(isMgmtAnywhere && isMgmtFor(ctx, le)) && a.requestedById !== ctx.userId) continue;
    const d = (a.detail ?? {}) as { from?: string; to?: string; ctc?: number };
    approvalRows.push({
      id: a.id, kind: a.kind, label: APPROVAL_LABEL[a.kind], candidateId: a.candidateId, candidate: "", requestedBy: a.requestedById, requestedAt: a.requestedAt.toISOString(),
      dueAt: a.dueAt.toISOString(), reason: a.reason,
      detail: a.kind === "SKIP_STAGE" && d.from && d.to && isAnyStage(d.from) && isAnyStage(d.to) ? `${STAGE_LABEL[d.from]} → ${STAGE_LABEL[d.to]}` : d.ctc ? `CTC ${d.ctc.toLocaleString("en-IN")}` : null,
      canDecide, blocked: res.blocked ? res.why : null, approverNames: res.approvers,
    });
  }
  // A manager conflicted on a candidate takes no part in reviewing or assigning for them (M3).
  const conflictedOn = new Set((await prisma.recConflict.findMany({ where: { userId: ctx.userId, status: { not: "DISMISSED" } }, select: { candidateId: true } })).map((c) => c.candidateId));
  const conflicts = [] as QueueData["conflicts"];
  for (const c of openConflicts) {
    if (conflictedOn.has(c.candidateId)) continue;
    const le = await candidateCompany(c.candidateId);
    if (!isMgmtFor(ctx, le)) continue;
    conflicts.push({ id: c.id, candidateId: c.candidateId, candidate: "", person: c.userId ?? "", detail: c.detail, createdAt: c.createdAt.toISOString(), canReview: c.userId !== ctx.userId });
  }
  // Candidates in a live hiring process with a conflict and no independent evaluator yet.
  let needEvaluator: QueueData["needEvaluator"] = [];
  if (isMgmtAnywhere) {
    const live = await prisma.recConflict.findMany({ where: { status: { not: "DISMISSED" } }, select: { candidateId: true, userId: true } });
    const ids = Array.from(new Set(live.map((c) => c.candidateId)));
    const withEval = new Set((ids.length ? await prisma.recEvaluatorAssignment.findMany({ where: { candidateId: { in: ids }, revokedAt: null }, select: { candidateId: true } }) : []).map((e) => e.candidateId));
    const active = new Set((ids.length ? await prisma.recApplication.findMany({ where: { candidateId: { in: ids }, NOT: { hrStage: { in: [...EXIT_STAGES] } } }, select: { candidateId: true } }) : []).map((a) => a.candidateId));
    const need = ids.filter((id) => !withEval.has(id) && active.has(id) && !conflictedOn.has(id));
    // Only candidates of companies this person manages (M5).
    const mine: string[] = [];
    for (const id of need) if (isMgmtFor(ctx, await candidateCompany(id))) mine.push(id);
    needEvaluator = mine.map((candidateId) => ({ candidateId, candidate: "", people: live.filter((c) => c.candidateId === candidateId && c.userId).map((c) => c.userId!) }));
  }
  const candIds = [...approvalRows.map((a) => a.candidateId), ...conflicts.map((c) => c.candidateId), ...needEvaluator.map((n) => n.candidateId)];
  const cands = candIds.length ? await prisma.recCandidate.findMany({ where: { id: { in: candIds } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const cn = new Map(cands.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]));
  const grants = isMgmtAnywhere ? await liveGrants(["CEO", "MANAGEMENT", "HR_HEAD", "DEPARTMENT_HEAD", "HR_EXECUTIVE", "RECRUITER"]) : [];
  const who = await names([...raised.map((r) => r.raisedById), ...approvalRows.flatMap((a) => [a.requestedBy, ...a.approverNames]), ...conflicts.map((c) => c.person), ...needEvaluator.flatMap((n) => n.people), ...grants.map((g) => g.userId)]);
  return {
    requisitions: requisitions.map((r) => ({ id: r.id, title: r.jobOpening.postingTitle, company: r.legalEntity.name, band: BAND_LABEL[r.band], raisedBy: who.get(r.raisedById) ?? "—", raisedAt: r.raisedAt.toISOString(), dueAt: r.clocks[0]?.dueAt.toISOString() ?? null, reason: r.reason })),
    approvals: approvalRows.map((a) => ({ ...a, candidate: cn.get(a.candidateId) ?? "—", requestedBy: who.get(a.requestedBy) ?? "—", approverNames: a.approverNames.map((u) => who.get(u) ?? "—") })),
    conflicts: conflicts.map((c) => ({ ...c, candidate: cn.get(c.candidateId) ?? "—", person: c.person ? who.get(c.person) ?? "—" : "An employee without a login" })),
    needEvaluator: needEvaluator.map((n) => ({ ...n, candidate: cn.get(n.candidateId) ?? "—", people: n.people.map((u) => who.get(u) ?? "—") })),
    evaluatorOptions: Array.from(new Set(grants.map((g) => g.userId))).map((userId) => ({ userId, name: who.get(userId) ?? "—" })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function getRecruitmentQueue(): Promise<Result<QueueData>> {
  const s = await start();
  if (!s.success) return s;
  const [q, m, crm] = await Promise.all([buildQueue(s.data), buildMyPart(s.data), viewerCrmAccess()]);
  return ok({ ...q, canOpenCandidates: canOpenHref("/recruitment/candidates/x", crm), waiting: waitingFrom(q, m) });
}

/**
 * "Waiting for you" in hiring — one definition for My Work and the approval
 * centre (see `hiringWaiting`): requisitions to decide, approvals you may
 * decide, possible conflicts to review, candidates needing an evaluator,
 * interviews you owe a scorecard for and evaluations you haven't declared on.
 */
async function waitingFor(ctx: HrOpsContext): Promise<HiringWaiting> {
  const [q, m] = await Promise.all([buildQueue(ctx), buildMyPart(ctx)]);
  return waitingFrom(q, m);
}

function waitingFrom(q: QueueData, m: MyPartData): HiringWaiting {
  // An evaluator assignment stays until revoked; it is "waiting" only until the evaluator has declared.
  const undeclared = m.evaluations.filter((e) => !m.candidates.find((c) => c.id === e.candidateId)?.declaredEvaluation);
  return hiringWaiting({
    requisitionIds: q.requisitions.map((r) => r.id),
    decidableApprovalIds: [...q.approvals.filter((a) => a.canDecide).map((a) => a.id), ...m.approvals.map((a) => a.id)],
    reviewableConflictIds: q.conflicts.filter((c) => c.canReview).map((c) => c.id),
    needEvaluatorCandidateIds: q.needEvaluator.map((n) => n.candidateId),
    owedInterviewIds: m.interviews.map((i) => i.id),
    undeclaredEvaluationIds: undeclared.map((e) => e.id),
  });
}

/** The shared hiring count with its parts, for My Work. Null when signed out or the switch is off. */
export async function getMyHiringWaiting(): Promise<HiringWaiting | null> {
  const ctx = await getHrOpsContext();
  if (!ctx || !(await isHrOpsFlagOn("recruitment"))) return null;
  try {
    return await waitingFor(ctx);
  } catch (e) {
    console.error("[HR_OPS_RECRUIT] waiting count", e);
    return null;
  }
}

/** For the approval centre: the hiring items waiting for this person — the same number My Work shows (0 when the switch is off). */
export async function getRecruitmentQueueCount(): Promise<number> {
  return (await getMyHiringWaiting())?.total ?? 0;
}

export async function decideRecApproval(input: { id: string; decision: "APPROVE" | "REJECT"; note?: string }): Promise<Result<{ id: string; moveError?: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const a = await prisma.recApproval.findUnique({ where: { id: input.id } });
  if (!a) return no("Approval not found.");
  if (a.status !== "PENDING") return no("This has already been decided.");
  const sc = await scopeOfApproval(a);
  const res = await approversFor(a.kind, { legalEntityId: sc.legalEntityId, candidateId: a.candidateId, requesterId: a.requestedById, departmentId: sc.departmentId });
  if (!res.approvers.includes(ctx.userId)) {
    return no(isConflicted(await conflictsFor(a.candidateId), ctx.userId) ? "You have a declared or possible relationship with this candidate, so you can't approve for them." : res.blocked ? res.why! : "You aren't an approver for this.");
  }
  // Approvers declare too (spec 6.3) — an offer approval counts as the offer stage.
  const gate = await fairHiringCheck(ctx.userId, a.candidateId, a.kind === "SKIP_STAGE" ? "EVALUATION" : "OFFER");
  if (gate) return no(gate);
  const note = input.note?.trim() || null;
  if (input.decision === "REJECT" && (!note || note.length < 5)) return no("Give the reason for rejecting.");
  try {
    const n = await prisma.recApproval.updateMany({ where: { id: a.id, status: "PENDING" }, data: { status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED", decidedById: ctx.userId, decisionNote: note } });
    if (n.count !== 1) return no("This has already been decided.");
    await writeHrOpsAudit({ entityType: "RecApproval", entityId: a.id, action: input.decision, actorId: ctx.userId, reason: note, approvedById: input.decision === "APPROVE" ? ctx.userId : null });
    let moveError: string | undefined;
    if (a.kind === "SKIP_STAGE" && input.decision === "APPROVE" && a.applicationId) {
      const d = (a.detail ?? {}) as { to?: string };
      if (d.to && isAnyStage(d.to)) {
        const m = await moveStage({ applicationId: a.applicationId, to: d.to, reason: a.reason, actorId: a.requestedById, source: "UI", approvalId: a.id });
        if (!m.ok) moveError = m.error;
      }
    }
    // Link to the position's requisition, which the requester can open without ATS access (the candidate page needs recruit:read).
    const reqId = await approvalRequisitionId(a);
    await notifyNow([{ userId: a.requestedById, kind: "DECIDED", ruleKey: "rec-approval-decided", occurrence: input.decision, entityType: "RecApprovalDecided", entityId: a.id, title: `${APPROVAL_LABEL[a.kind]}: ${input.decision === "APPROVE" ? "approved" : "rejected"}`, link: reqId ? `/hr-ops/recruitment/${reqId}` : "/hr-ops/recruitment", priority: "NORMAL" }]);
    refresh(a.requisitionId, a.candidateId);
    return ok({ id: a.id, moveError });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecApproval", entityId: a.id }));
  }
}

export async function reviewConflict(input: { id: string; decision: "CONFIRM" | "DISMISS"; note: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const c = await prisma.recConflict.findUnique({ where: { id: input.id }, select: { id: true, candidateId: true, userId: true, status: true, source: true } });
  if (!c) return no("Not found.");
  if (c.source !== "HARD_MATCH" || c.status !== "OPEN") return no("Only a possible link not yet reviewed can be confirmed or dismissed.");
  if (!isMgmtFor(ctx, await candidateCompany(c.candidateId))) return no("Only management reviews possible conflicts.");
  if (c.userId === ctx.userId) return no("Someone other than the person matched reviews this.");
  if (isConflicted(await conflictsFor(c.candidateId), ctx.userId)) return no("You have a declared or possible relationship with this candidate, so another manager reviews this.");
  const note = input.note.trim();
  if (note.length < 5) return no("Say how you checked (at least 5 characters).");
  try {
    await prisma.recConflict.update({ where: { id: c.id }, data: { status: input.decision === "CONFIRM" ? "CONFIRMED" : "DISMISSED", reviewedById: ctx.userId, reviewNote: note } });
    await writeHrOpsAudit({ entityType: "RecConflict", entityId: c.id, action: input.decision, actorId: ctx.userId, reason: note });
    refresh(null, c.candidateId);
    return ok({ id: c.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecConflict", entityId: c.id }));
  }
}

export async function assignEvaluator(input: { candidateId: string; userId: string; reason: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const le = await candidateCompany(input.candidateId);
  if (!isMgmtFor(ctx, le)) return no("Only management assigns an independent evaluator.");
  if (isConflicted(await conflictsFor(input.candidateId), ctx.userId)) return no("You have a declared or possible relationship with this candidate, so another manager picks the evaluator.");
  const reason = input.reason.trim();
  if (reason.length < 5) return no("Give the reason for the assignment.");
  if ((await conflictedSet(input.candidateId)).has(input.userId)) return no("That person is conflicted with this candidate — pick someone independent.");
  const u = await prisma.user.findUnique({ where: { id: input.userId }, select: { isActive: true } });
  if (!u?.isActive) return no("Pick an active user.");
  try {
    const e = await prisma.recEvaluatorAssignment.create({ data: { candidateId: input.candidateId, userId: input.userId, reason, assignedById: ctx.userId }, select: { id: true } });
    await writeHrOpsAudit({ entityType: "RecEvaluatorAssignment", entityId: e.id, action: "ASSIGN", newValue: input.userId, actorId: ctx.userId, reason });
    await notifyNow([{ userId: input.userId, kind: "ASSIGNED", ruleKey: "rec-evaluator", occurrence: "assigned", entityType: "RecEvaluatorAssignment", entityId: e.id, title: "You've been assigned as the independent evaluator for a candidate", link: MY_PART_LINK, priority: "NORMAL" }]);
    refresh(null, input.candidateId);
    return ok(e);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecEvaluatorAssignment", entityId: input.candidateId }));
  }
}

export async function revokeEvaluator(id: string): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const e = await prisma.recEvaluatorAssignment.findUnique({ where: { id }, select: { id: true, candidateId: true, revokedAt: true } });
  if (!e || e.revokedAt) return no("Not found.");
  if (!isMgmtFor(ctx, await candidateCompany(e.candidateId))) return no("Only management changes evaluators.");
  if (isConflicted(await conflictsFor(e.candidateId), ctx.userId)) return no("You have a declared or possible relationship with this candidate, so another manager changes the evaluator.");
  try {
    await prisma.recEvaluatorAssignment.update({ where: { id }, data: { revokedAt: new Date() } });
    await writeHrOpsAudit({ entityType: "RecEvaluatorAssignment", entityId: id, action: "REVOKE", actorId: ctx.userId });
    refresh(null, e.candidateId);
    return ok({ id });
  } catch (err) {
    return no(await explainFailure(err, { actorId: ctx.userId, entityType: "RecEvaluatorAssignment", entityId: id }));
  }
}

// ------------------------------------------------------------
// The candidate's HR panel (on /recruitment/candidates/[id])
// ------------------------------------------------------------
export async function getCandidateHrPanel(candidateId: string) {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("recruitment"))) return ok({ on: false as const });
  await ensureHrOpsGuards(prisma);
  const c = await prisma.recCandidate.findUnique({ where: { id: candidateId }, select: { id: true, firstName: true, lastName: true, source: true, referralName: true, referredByEmployeeId: true } });
  if (!c) return no("Candidate not found.");
  // Scoped to the candidate's company (M5): a grant elsewhere, or a department-only grant, doesn't open this record.
  if (!canReadFor(ctx, await candidateCompany(candidateId))) return no("You don't have access to this candidate.");
  // S-2 / spec 2.1: the candidate's HR panel (declarations, conflicts, offers) is confidential — the view is logged, ids only.
  await logConfidentialView(ctx.userId, "RecCandidate", [c.id], "HR panel");
  const [apps, declarations, conflicts, evaluators, interviews, cards, offers, emps] = await Promise.all([
    prisma.recApplication.findMany({ where: { candidateId }, select: { id: true, stage: true, hrStage: true, jobOpening: { select: { postingTitle: true, requisition: { select: { id: true, status: true, policyKey: true, legalEntityId: true } } } } } }),
    prisma.recDeclaration.findMany({ where: { candidateId }, orderBy: { createdAt: "desc" } }),
    prisma.recConflict.findMany({ where: { candidateId }, orderBy: { createdAt: "desc" } }),
    prisma.recEvaluatorAssignment.findMany({ where: { candidateId, revokedAt: null } }),
    prisma.recInterview.findMany({ where: { candidateId }, orderBy: { scheduledAt: "asc" }, select: { id: true, round: true, scheduledAt: true, interviewerId: true, status: true } }),
    prisma.recScorecard.findMany({ where: { candidateId }, orderBy: { createdAt: "asc" } }),
    prisma.recOffer.findMany({ where: { candidateId }, orderBy: { createdAt: "desc" }, select: { id: true, ctc: true, status: true, selectionReason: true, jobOpeningId: true, createdById: true } }),
    prisma.employee.findMany({ where: { deletedAt: null, status: { not: "EXITED" } }, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: "asc" }, take: 1000 }),
  ]);
  const legalEntityId = apps.find((a) => a.jobOpening.requisition)?.jobOpening.requisition?.legalEntityId ?? (await candidateCompany(candidateId));
  const conflictRows = conflicts.map((x) => ({ userId: x.userId, status: x.status }));
  const vis = scorecardVisibility({ viewerUserId: ctx.userId, interviews, scorecards: cards });
  const who = await names([...conflicts.map((x) => x.userId), ...declarations.map((d) => d.declarerUserId), ...evaluators.map((e) => e.userId), ...interviews.map((i) => i.interviewerId), ...cards.map((x) => x.interviewerUserId)]);
  const empName = new Map(emps.map((e) => [e.id, fullName(e)]));
  const policies = await prisma.recBandPolicy.findMany({ where: { key: { in: apps.map((a) => a.jobOpening.requisition?.policyKey).filter(Boolean) as string[] } }, select: { key: true, optionalStages: true } });
  const offerRows = [];
  const crmPayroll = !!ctx.role && hasPermission(ctx.role, "hr:payroll");
  for (const o of offers) {
    const gaps = await offerReleaseGaps(o.id);
    const ctxO = await offerContext(o.id);
    const approvals = await prisma.recApproval.findMany({ where: { offerId: o.id }, orderBy: { requestedAt: "asc" }, select: { id: true, kind: true, status: true, decidedById: true, requestedById: true, decisionNote: true } });
    // Pay needs its own permission (spec 2.1, M5): management/HR head for the company, payroll, or someone taking part in this offer.
    const involved = o.createdById === ctx.userId || approvals.some((a) => a.requestedById === ctx.userId || a.decidedById === ctx.userId);
    const pay = canSeeOfferPay(ctx.viewer, ctxO?.legalEntityId ?? null, { crmPayroll, involved });
    offerRows.push({
      id: o.id, ctc: pay ? Number(o.ctc) : null, status: o.status, selectionReason: o.selectionReason, aboveBand: gaps?.aboveBand ?? true, missing: gaps?.missing ?? [],
      bandMax: pay && ctxO?.requisition?.ctcBandMax != null ? Number(ctxO.requisition.ctcBandMax) : null,
      approvals: approvals.map((a) => ({ id: a.id, kind: a.kind, label: APPROVAL_LABEL[a.kind], status: a.status, decisionNote: a.decisionNote })),
    });
  }
  const mine = declarations.filter((d) => d.declarerUserId === ctx.userId);
  return ok({
    on: true as const,
    candidate: { id: c.id, name: `${c.firstName} ${c.lastName}`.trim(), source: c.source, referralName: c.referralName, referredByEmployeeId: c.referredByEmployeeId, referredBy: c.referredByEmployeeId ? empName.get(c.referredByEmployeeId) ?? null : null },
    gaps: candidateDeclarationGaps({ source: c.source, referralName: c.referralName, hasDeclaration: declarations.some((d) => d.context === "CANDIDATE") }),
    isReferral: isReferral(c.source),
    canWork: canWorkFor(ctx, legalEntityId),
    isManagement: isMgmtFor(ctx, legalEntityId),
    iAmConflicted: isConflicted(conflictRows, ctx.userId),
    declaredEvaluation: mine.some((d) => d.context === "EVALUATION" || d.context === "OFFER"),
    declaredOffer: mine.some((d) => d.context === "OFFER"),
    // The offer-stage declaration is asked for once the person has declared for evaluation or the candidate is shortlisted — before the first offer, which needs it (S3).
    offerStageOpen: apps.some((a) => { const st = currentStage(a.hrStage, a.stage); return !EXIT_STAGES.includes(st as (typeof EXIT_STAGES)[number]) && SPEC_STAGES.indexOf(st as (typeof SPEC_STAGES)[number]) >= SPEC_STAGES.indexOf("SHORTLISTED"); }) || offers.length > 0,
    declarations: declarations.map((d) => ({ id: d.id, context: d.context, by: who.get(d.declarerUserId) ?? "—", relationship: d.relationship, related: d.relatedEmployeeId ? empName.get(d.relatedEmployeeId) ?? "—" : null, detail: d.detail, at: d.createdAt.toISOString() })),
    conflicts: conflicts.map((x) => ({ id: x.id, person: x.userId ? who.get(x.userId) ?? "—" : x.employeeId ? empName.get(x.employeeId) ?? "An employee" : "—", source: x.source, status: x.status, detail: x.detail })),
    evaluators: evaluators.map((e) => ({ id: e.id, name: who.get(e.userId) ?? "—", reason: e.reason })),
    applications: apps.map((a) => {
      const st = currentStage(a.hrStage, a.stage);
      const req = a.jobOpening.requisition;
      const optional = req ? policies.find((p) => p.key === req.policyKey)?.optionalStages ?? [] : [...SPEC_STAGES];
      // Offer released/accepted follow the offer; joining confirmed/joined follow the hire — not offered as moves (L4, D58).
      const targets = [...SPEC_STAGES, ...EXIT_STAGES].filter((t) => t !== st && !(FOLLOWING_STAGES as readonly string[]).includes(t)).map((t) => {
        const m = checkMove({ from: st, to: t, optionalStages: optional, reason: "xxxxxxxxxx" });
        return { stage: t, label: STAGE_LABEL[t], allowed: m.ok, needsApproval: m.needsApproval, needsReason: m.backward || EXIT_STAGES.includes(t as (typeof EXIT_STAGES)[number]) };
      }).filter((t) => t.allowed || t.needsApproval);
      return { id: a.id, jobTitle: a.jobOpening.postingTitle, requisitionId: req?.id ?? null, requisitionStatus: req?.status ?? null, stage: st, stageLabel: STAGE_LABEL[st], targets };
    }),
    interviewsOwed: interviews.filter((i) => vis.owes.includes(i.id)).map((i) => ({ id: i.id, round: i.round, scheduledAt: i.scheduledAt.toISOString(), status: i.status })),
    scorecards: cards.filter((x) => vis.seeOthers || x.interviewerUserId === ctx.userId).map((x) => ({ id: x.id, interviewer: who.get(x.interviewerUserId) ?? "—", overall: x.overall, recommendation: RECOMMENDATION_LABEL[x.recommendation as (typeof RECOMMENDATIONS)[number]] ?? x.recommendation, ratings: x.ratings as Record<string, number>, notes: x.notes, at: x.createdAt.toISOString() })),
    hiddenScorecards: vis.seeOthers ? 0 : cards.filter((x) => x.interviewerUserId !== ctx.userId).length,
    offers: offerRows,
    employees: emps.map((e) => ({ id: e.id, name: fullName(e) })),
    criteria: [...SCORE_CRITERIA],
  });
}

const DeclareInput = z.object({
  candidateId: z.string().min(1),
  context: z.enum(["CANDIDATE", "EVALUATION", "OFFER"]),
  relationship: z.enum(["NONE", "FAMILY", "PERSONAL"]),
  relatedEmployeeId: z.string().nullable().optional(),
  detail: z.string().max(1000).nullable().optional(),
});

export async function declareRelationship(input: z.infer<typeof DeclareInput>): Promise<Result<{ conflict: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = DeclareInput.safeParse(input);
  if (!p.success) return no("Check the declaration.");
  const d = p.data;
  const cand = await prisma.recCandidate.findUnique({ where: { id: d.candidateId }, select: { id: true } });
  if (!cand) return no("Candidate not found.");
  // Readers of the company's candidates, and anyone taking part (an approver, interviewer or evaluator) — M1.
  if (!canReadFor(ctx, await candidateCompany(d.candidateId)) && !(await involvement(ctx.userId, d.candidateId)).any) return no("You don't have access to this candidate.");
  if (d.context === "CANDIDATE") {
    if (!canWorkFor(ctx, await candidateCompany(d.candidateId))) return no("Only the hiring team records the candidate's declaration.");
    if (d.relationship !== "NONE" && !d.relatedEmployeeId) return no("Name the employee the candidate is related to.");
  }
  if (d.relationship !== "NONE" && !(d.detail ?? "").trim() && d.context !== "CANDIDATE") return no("Say briefly what the relationship is.");
  try {
    await recordDeclaration({ candidateId: d.candidateId, context: d.context, declarerUserId: ctx.userId, relationship: d.relationship, relatedEmployeeId: d.relatedEmployeeId ?? null, detail: d.detail ?? null });
    await writeHrOpsAudit({ entityType: "RecCandidate", entityId: d.candidateId, action: `DECLARE_${d.context}`, newValue: { relationship: d.relationship, relatedEmployeeId: d.relatedEmployeeId ?? null }, actorId: ctx.userId });
    refresh(null, d.candidateId);
    return ok({ conflict: d.relationship !== "NONE" });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecCandidate", entityId: d.candidateId }));
  }
}

export async function updateCandidateHiringRecord(input: { candidateId: string; source: string; referralName?: string | null; referredByEmployeeId?: string | null }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const c = await prisma.recCandidate.findUnique({ where: { id: input.candidateId }, select: { id: true, source: true, referralName: true, referredByEmployeeId: true } });
  if (!c) return no("Candidate not found.");
  if (!canWorkFor(ctx, await candidateCompany(c.id))) return no("Only the hiring team edits the candidate's record.");
  const source = input.source.trim();
  if (!source) return no("The source is mandatory.");
  const referralName = input.referralName?.trim() || null;
  if (isReferral(source) && !referralName) return no("A referral needs the referrer's name.");
  if (input.referredByEmployeeId) {
    const e = await prisma.employee.findUnique({ where: { id: input.referredByEmployeeId }, select: { id: true } });
    if (!e) return no("That employee doesn't exist.");
  }
  // A referral, once recorded, is never quietly removed (it is a conflict).
  if (c.referredByEmployeeId && input.referredByEmployeeId !== c.referredByEmployeeId) return no("The referring employee is already recorded and can't be changed.");
  try {
    await prisma.recCandidate.update({ where: { id: c.id }, data: { source: source.slice(0, 100), referralName: referralName?.slice(0, 200) ?? null, referredByEmployeeId: input.referredByEmployeeId || null } });
    if (input.referredByEmployeeId) await recordReferralConflict(c.id, input.referredByEmployeeId);
    await scanHardMatches([c.id]);
    await writeHrOpsAudit({ entityType: "RecCandidate", entityId: c.id, action: "HIRING_RECORD", oldValue: { source: c.source, referralName: c.referralName, referredByEmployeeId: c.referredByEmployeeId }, newValue: { source, referralName, referredByEmployeeId: input.referredByEmployeeId || null }, actorId: ctx.userId });
    refresh(null, c.id);
    return ok({ id: c.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecCandidate", entityId: c.id }));
  }
}

export async function moveCandidateStage(input: { applicationId: string; to: string; reason?: string }): Promise<Result<{ id: string; needsApproval?: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!isAnyStage(input.to)) return no("Unknown stage.");
  const app = await prisma.recApplication.findUnique({ where: { id: input.applicationId }, select: { id: true, candidateId: true, jobOpening: { select: { requisition: { select: { id: true, legalEntityId: true } } } } } });
  if (!app) return no("Application not found.");
  const le = app.jobOpening.requisition?.legalEntityId ?? (await candidateCompany(app.candidateId));
  if (!canWorkFor(ctx, le)) return no("Only the hiring team moves candidates.");
  try {
    const r = await moveStage({ applicationId: app.id, to: input.to, reason: input.reason, actorId: ctx.userId, source: "UI" });
    if (!r.ok) return r.needsApproval ? { success: false, error: `${r.error}` } : no(r.error);
    if (r.changed) await writeHrOpsAudit({ entityType: "RecApplication", entityId: app.id, action: "STAGE", oldValue: r.from, newValue: r.to, actorId: ctx.userId, reason: input.reason ?? null });
    refresh(app.jobOpening.requisition?.id, app.candidateId);
    return ok({ id: app.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecApplication", entityId: app.id }));
  }
}

async function nextSubjectKey(prefix: string): Promise<string> {
  const n = await prisma.recApproval.count({ where: { subjectKey: { startsWith: `${prefix}|` } } });
  return `${prefix}|${n + 1}`;
}

async function notifyApprovers(approvalId: string, kind: ApprovalKind, approvers: string[], candidateName: string) {
  await notifyNow(approvers.map((userId): Message => ({ userId, kind: "APPROVAL", ruleKey: "rec-approval-new", occurrence: "new", entityType: "RecApproval", entityId: approvalId, title: `${APPROVAL_LABEL[kind]} needed for ${candidateName}`, link: MY_PART_LINK, priority: "HIGH" })));
}

export async function requestSkipApproval(input: { applicationId: string; to: string; reason: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!isAnyStage(input.to)) return no("Unknown stage.");
  const reason = input.reason.trim();
  if (reason.length < 10) return no("Explain why the stage should be skipped (at least 10 characters).");
  const app = await prisma.recApplication.findUnique({ where: { id: input.applicationId }, select: { id: true, candidateId: true, stage: true, hrStage: true, candidate: { select: { firstName: true, lastName: true } }, jobOpening: { select: { requisition: { select: { id: true, legalEntityId: true, policyKey: true } } } } } });
  if (!app) return no("Application not found.");
  const req = app.jobOpening.requisition;
  if (!req) return no("Skip approvals apply to positions with a requisition.");
  if (!canWorkFor(ctx, req.legalEntityId)) return no("Only the hiring team asks for this.");
  const gate = await fairHiringCheck(ctx.userId, app.candidateId, "EVALUATION");
  if (gate) return no(gate);
  const from = currentStage(app.hrStage, app.stage);
  const optional = (req.policyKey ? (await prisma.recBandPolicy.findUnique({ where: { key: req.policyKey }, select: { optionalStages: true } }))?.optionalStages : []) ?? [];
  const check = checkMove({ from, to: input.to, optionalStages: optional, reason });
  if (!check.needsApproval) return no(check.ok ? "This move doesn't need approval — just move the candidate." : check.error!);
  const pending = await prisma.recApproval.count({ where: { kind: "SKIP_STAGE", applicationId: app.id, status: "PENDING" } });
  if (pending) return no("A skip request for this candidate is already waiting.");
  const res = await approversFor("SKIP_STAGE", { legalEntityId: req.legalEntityId, candidateId: app.candidateId, requesterId: ctx.userId });
  try {
    const a = await prisma.recApproval.create({
      data: {
        subjectKey: await nextSubjectKey(`SKIP|${app.id}|${from}|${input.to}`), kind: "SKIP_STAGE", candidateId: app.candidateId, applicationId: app.id, requisitionId: req.id,
        detail: { from, to: input.to, skipped: check.skipped }, reason, requestedById: ctx.userId, dueAt: await approvalDueAt(new Date()),
      },
      select: { id: true },
    });
    await writeHrOpsAudit({ entityType: "RecApproval", entityId: a.id, action: "REQUEST_SKIP", newValue: { from, to: input.to }, actorId: ctx.userId, reason });
    if (!res.blocked) await notifyApprovers(a.id, "SKIP_STAGE", res.approvers, `${app.candidate.firstName} ${app.candidate.lastName}`.trim());
    refresh(req.id, app.candidateId);
    return ok(a);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecApproval", entityId: app.id }));
  }
}

export async function setOfferSelectionReason(input: { offerId: string; reason: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const reason = input.reason.trim();
  if (reason.length < 10) return no("Document why this candidate was selected (at least 10 characters).");
  const o = await offerContext(input.offerId);
  if (!o) return no("Offer not found.");
  if (!canWorkFor(ctx, o.legalEntityId)) return no("Only the hiring team records this.");
  if (o.offer.status !== "DRAFT") return no("The offer is already out.");
  if (o.approvals.length) return no("Approvals have been asked for this offer — the selection reason they saw can't change.");
  const gate = await fairHiringCheck(ctx.userId, o.offer.candidateId, "OFFER");
  if (gate) return no(gate);
  try {
    await prisma.recOffer.update({ where: { id: o.offer.id }, data: { selectionReason: reason } });
    await writeHrOpsAudit({ entityType: "RecOffer", entityId: o.offer.id, action: "SELECTION_REASON", oldValue: o.offer.selectionReason, newValue: reason, actorId: ctx.userId });
    refresh(o.requisition?.id, o.offer.candidateId);
    return ok({ id: o.offer.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecOffer", entityId: o.offer.id }));
  }
}

export async function requestOfferApprovals(offerId: string): Promise<Result<{ requested: string[]; blocked: string[] }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const o = await offerContext(offerId);
  if (!o) return no("Offer not found.");
  if (!canWorkFor(ctx, o.legalEntityId)) return no("Only the hiring team asks for offer approvals.");
  if (o.offer.status !== "DRAFT") return no("The offer is already out.");
  if ((o.offer.selectionReason ?? "").trim().length < 10) return no("Document the selection reason first.");
  const gate = (await fairHiringCheck(ctx.userId, o.offer.candidateId, "OFFER")) ?? (await offerFrameCheck(o.offer.candidateId, o.offer.jobOpeningId));
  if (gate) return no(gate);
  const gaps = await offerReleaseGaps(offerId);
  const kinds: OfferApprovalKind[] = ["OFFER_DEPT_HEAD", "OFFER_BUDGET", "OFFER_LETTER", ...(gaps?.aboveBand ? (["OFFER_ABOVE_BAND"] as const) : [])];
  const have = new Set(o.approvals.filter((a) => a.status !== "REJECTED").map((a) => a.kind));
  const cand = await prisma.recCandidate.findUnique({ where: { id: o.offer.candidateId }, select: { firstName: true, lastName: true } });
  const requested: string[] = [];
  const blocked: string[] = [];
  try {
    for (const kind of kinds) {
      if (have.has(kind)) continue;
      const res = await approversFor(kind, { legalEntityId: o.legalEntityId, candidateId: o.offer.candidateId, requesterId: ctx.userId, departmentId: o.departmentId });
      const a = await prisma.recApproval.create({
        data: {
          subjectKey: await nextSubjectKey(`${kind}|${offerId}`), kind, candidateId: o.offer.candidateId, offerId, requisitionId: o.requisition?.id ?? null,
          detail: { ctc: Number(o.offer.ctc), bandMax: o.requisition?.ctcBandMax != null ? Number(o.requisition.ctcBandMax) : null }, reason: o.offer.selectionReason!,
          requestedById: ctx.userId, dueAt: await approvalDueAt(new Date()),
        },
        select: { id: true },
      });
      requested.push(APPROVAL_LABEL[kind]);
      if (res.blocked) blocked.push(APPROVAL_LABEL[kind]);
      else await notifyApprovers(a.id, kind, res.approvers, `${cand?.firstName ?? ""} ${cand?.lastName ?? ""}`.trim());
    }
    await writeHrOpsAudit({ entityType: "RecOffer", entityId: offerId, action: "REQUEST_APPROVALS", newValue: requested, actorId: ctx.userId });
    refresh(o.requisition?.id, o.offer.candidateId);
    return ok({ requested, blocked });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecOffer", entityId: offerId }));
  }
}

const ScoreInput = z.object({
  interviewId: z.string().min(1),
  ratings: z.record(z.string(), z.number().int().min(1).max(5)),
  overall: z.number().int().min(1).max(5),
  recommendation: z.enum(RECOMMENDATIONS),
  notes: z.string().max(4000).optional(),
});

export async function submitScorecard(input: z.infer<typeof ScoreInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = ScoreInput.safeParse(input);
  if (!p.success) return no("Rate every criterion from 1 to 5 and pick a recommendation.");
  const d = p.data;
  const iv = await prisma.recInterview.findUnique({ where: { id: d.interviewId }, select: { id: true, candidateId: true, applicationId: true, interviewerId: true, status: true, scheduledAt: true } });
  if (!iv) return no("Interview not found.");
  if (iv.interviewerId !== ctx.userId) return no("Only the interviewer writes this interview's scorecard.");
  if (iv.status === "CANCELLED") return no("This interview was cancelled.");
  if (iv.scheduledAt > new Date()) return no("The interview hasn't happened yet.");
  if (!SCORE_CRITERIA.every((k) => typeof d.ratings[k] === "number")) return no("Rate every criterion.");
  const gate = await fairHiringCheck(ctx.userId, iv.candidateId, "EVALUATION");
  if (gate) return no(gate);
  try {
    const card = await prisma.recScorecard.create({
      data: { interviewId: iv.id, candidateId: iv.candidateId, applicationId: iv.applicationId, interviewerUserId: ctx.userId, ratings: Object.fromEntries(SCORE_CRITERIA.map((k) => [k, d.ratings[k]])), overall: d.overall, recommendation: d.recommendation, notes: d.notes?.trim() || null },
      select: { id: true },
    });
    await meetClock("FEEDBACK", iv.id);
    await writeHrOpsAudit({ entityType: "RecScorecard", entityId: card.id, action: "SUBMIT", actorId: ctx.userId });
    refresh(null, iv.candidateId);
    return ok(card);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return no("You've already submitted your scorecard for this interview.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecScorecard", entityId: iv.id }));
  }
}

// ------------------------------------------------------------
// Settings: band policies, inactivity, management clocks
// ------------------------------------------------------------
export async function getRecruitmentSettings() {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!canReadRecruit(ctx) && !canAdministerHrOps(ctx.viewer)) return no("You don't have access to recruitment.");
  await ensureHrOpsGuards(prisma);
  const [policies, settings] = await Promise.all([loadBandPolicies(), loadRecruitSettings()]);
  return ok({
    canEdit: canAdministerHrOps(ctx.viewer),
    policies: policies.map((p) => ({ ...p, bandLabel: BAND_LABEL[p.band] })),
    settings,
    skippable: SKIPPABLE_STAGES.map((st) => ({ stage: st, label: STAGE_LABEL[st] })),
    clockLabels: CLOCK_LABEL,
  });
}

const PolicyInput = z.object({
  band: z.enum(BANDS),
  urgency: z.enum(["NORMAL", "URGENT"]).nullable(),
  complexity: z.enum(["STANDARD", "COMPLEX"]).nullable(),
  shortlistDays: z.number().int(),
  offerDays: z.number().int(),
  joinDays: z.number().int(),
  countFrom: z.enum(["APPROVAL", "SIGNING"]),
  optionalStages: z.array(z.string()),
  active: z.boolean(),
});

export async function saveBandPolicy(input: z.infer<typeof PolicyInput>): Promise<Result<{ key: string }>> {
  const a = await admin();
  if (!a.success) return a;
  const ctx = a.data;
  const p = PolicyInput.safeParse(input);
  if (!p.success) return no("Check the policy.");
  const d = p.data;
  const err = checkPolicy(d);
  if (err) return no(err);
  const key = policyKey(d.band, d.urgency, d.complexity);
  const before = await prisma.recBandPolicy.findUnique({ where: { key } });
  if (before && !d.active && !d.urgency && !d.complexity) return no("The base policy for a band can't be switched off — every band needs one.");
  const data = { band: d.band, urgency: d.urgency, complexity: d.complexity, shortlistDays: d.shortlistDays, offerDays: d.offerDays, joinDays: d.joinDays, countFrom: d.countFrom, optionalStages: d.optionalStages, active: d.active, updatedById: ctx.userId };
  await prisma.recBandPolicy.upsert({ where: { key }, create: { key, ...data }, update: { ...data, version: { increment: 1 } } });
  await writeHrOpsAudit({ entityType: "RecBandPolicy", entityId: key, action: before ? "UPDATE" : "CREATE", oldValue: before, newValue: data, actorId: ctx.userId });
  revalidatePath("/hr-ops/recruitment/settings");
  return ok({ key });
}

export async function saveRecruitmentSettings(input: { inactivityDays: number; clockHours: Record<ClockKind, number> }): Promise<Result<{ ok: true }>> {
  const a = await admin();
  if (!a.success) return a;
  const ctx = a.data;
  if (!Number.isInteger(input.inactivityDays) || input.inactivityDays < 1 || input.inactivityDays > 30) return no("Inactivity is 1 to 30 working days.");
  for (const k of Object.keys(CLOCK_LABEL) as ClockKind[]) {
    const h = input.clockHours[k];
    if (!Number.isFinite(h) || h <= 0 || h > 720) return no("Clock hours are 1 to 720.");
  }
  const before = await loadRecruitSettings();
  await prisma.$transaction([
    prisma.hrOpsSetting.upsert({ where: { key: REC_SETTING_KEYS.inactivityDays }, create: { key: REC_SETTING_KEYS.inactivityDays, value: input.inactivityDays }, update: { value: input.inactivityDays } }),
    prisma.hrOpsSetting.upsert({ where: { key: REC_SETTING_KEYS.clockHours }, create: { key: REC_SETTING_KEYS.clockHours, value: input.clockHours }, update: { value: input.clockHours } }),
  ]);
  await writeHrOpsAudit({ entityType: "HrOpsSetting", entityId: "recruitment", action: "UPDATE", oldValue: before, newValue: input, actorId: ctx.userId });
  revalidatePath("/hr-ops/recruitment/settings");
  return ok({ ok: true });
}

// ------------------------------------------------------------
// Bench (pre-screened candidates per repeat role)
// ------------------------------------------------------------
export async function getBench() {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!canReadRecruit(ctx)) return no("You don't have access to recruitment.");
  // Only bench roles of companies this person reads (a role for every company is shown to company-wide readers) — M5.
  const companies = ctx.role && hasPermission(ctx.role, "recruit:read") ? "all" : recruitCompanies(ctx.viewer);
  const roleWhere: Prisma.RecBenchRoleWhereInput = companies === "all" ? {} : { legalEntityId: { in: companies } };
  const [roles, candidates, entities] = await Promise.all([
    prisma.recBenchRole.findMany({ where: roleWhere, orderBy: [{ active: "desc" }, { name: "asc" }], include: { legalEntity: { select: { name: true } }, entries: { where: { active: true }, orderBy: { prescreenedAt: "desc" } } } }),
    prisma.recCandidate.findMany({ where: { stage: { notIn: ["HIRED", "REJECTED"] } }, select: { id: true, firstName: true, lastName: true }, orderBy: { updatedAt: "desc" }, take: 300 }),
    prisma.legalEntity.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { order: "asc" } }),
  ]);
  const cn = new Map(candidates.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]));
  const missing = roles.flatMap((r) => r.entries.map((e) => e.candidateId)).filter((id) => !cn.has(id));
  if (missing.length) for (const c of await prisma.recCandidate.findMany({ where: { id: { in: missing } }, select: { id: true, firstName: true, lastName: true } })) cn.set(c.id, `${c.firstName} ${c.lastName}`.trim());
  const who = await names(roles.flatMap((r) => r.entries.map((e) => e.prescreenedById)));
  return ok({
    canWork: canWorkFor(ctx, null),
    canManageRoles: holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]),
    // A role for every company needs an unscoped grant (M5).
    canManageAll: holds(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]),
    roles: roles.map((r) => ({
      id: r.id, name: r.name, company: r.legalEntity?.name ?? "All companies", target: r.target, active: r.active, ready: r.entries.length >= r.target,
      entries: r.entries.map((e) => ({ id: e.id, candidateId: e.candidateId, candidate: cn.get(e.candidateId) ?? "—", by: who.get(e.prescreenedById) ?? "—", at: e.prescreenedAt.toISOString(), note: e.note })),
    })),
    candidates: candidates.map((c) => ({ id: c.id, name: cn.get(c.id)! })),
    // Companies offered for a new role: only those this person may set roles for.
    companies: entities.filter((e) => holds(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId: e.id })),
  });
}

export async function saveBenchRole(input: { id?: string; name: string; legalEntityId?: string | null; target: number; active: boolean }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  // The role's company decides (M5): an existing role's own company, else the one chosen; "every company" needs an unscoped grant.
  const company = input.id ? (await prisma.recBenchRole.findUnique({ where: { id: input.id }, select: { legalEntityId: true } }))?.legalEntityId ?? null : input.legalEntityId || null;
  if (input.id && !(await prisma.recBenchRole.count({ where: { id: input.id } }))) return no("Bench role not found.");
  const mayManage = company ? holds(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId: company }) : holds(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]);
  if (!mayManage) return no("Only management or the HR head for that company sets its bench roles.");
  const name = input.name.trim();
  if (name.length < 2) return no("Name the role.");
  if (!Number.isInteger(input.target) || input.target < 1 || input.target > 50) return no("The bench target is 1 to 50.");
  const key = `${(input.legalEntityId ?? "all").toLowerCase()}|${name.toLowerCase().replace(/\s+/g, "-")}`;
  try {
    const r = input.id
      ? await prisma.recBenchRole.update({ where: { id: input.id }, data: { name, target: input.target, active: input.active }, select: { id: true } })
      : await prisma.recBenchRole.create({ data: { key, name, legalEntityId: input.legalEntityId || null, target: input.target, active: input.active, createdById: ctx.userId }, select: { id: true } });
    await writeHrOpsAudit({ entityType: "RecBenchRole", entityId: r.id, action: input.id ? "UPDATE" : "CREATE", newValue: { name, target: input.target, active: input.active }, actorId: ctx.userId });
    revalidatePath("/hr-ops/recruitment/bench");
    return ok(r);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return no("That bench role already exists.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecBenchRole", entityId: input.id ?? key }));
  }
}

export async function addToBench(input: { roleId: string; candidateId: string; note?: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const role = await prisma.recBenchRole.findUnique({ where: { id: input.roleId }, select: { id: true, active: true, legalEntityId: true } });
  if (!role?.active) return no("Pick an active bench role.");
  if (!canWorkFor(ctx, role.legalEntityId)) return no("Only the hiring team for that company adds to its bench.");
  const gate = await fairHiringCheck(ctx.userId, input.candidateId, "EVALUATION");
  if (gate) return no(gate);
  const dup = await prisma.recBenchEntry.count({ where: { roleId: role.id, candidateId: input.candidateId, active: true } });
  if (dup) return no("Already on this bench.");
  try {
    const e = await prisma.recBenchEntry.create({ data: { roleId: role.id, candidateId: input.candidateId, prescreenedById: ctx.userId, note: input.note?.trim() || null }, select: { id: true } });
    await writeHrOpsAudit({ entityType: "RecBenchEntry", entityId: e.id, action: "ADD", newValue: { roleId: role.id, candidateId: input.candidateId }, actorId: ctx.userId });
    revalidatePath("/hr-ops/recruitment/bench");
    return ok(e);
  } catch (err) {
    return no(await explainFailure(err, { actorId: ctx.userId, entityType: "RecBenchEntry", entityId: input.candidateId }));
  }
}

export async function removeFromBench(input: { entryId: string; reason: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const entry = await prisma.recBenchEntry.findUnique({ where: { id: input.entryId }, select: { role: { select: { legalEntityId: true } } } });
  if (!entry) return no("Not on the bench.");
  if (!canWorkFor(ctx, entry.role.legalEntityId)) return no("Only the hiring team for that company changes its bench.");
  const reason = input.reason.trim();
  if (reason.length < 5) return no("Give the reason (at least 5 characters).");
  try {
    const n = await prisma.recBenchEntry.updateMany({ where: { id: input.entryId, active: true }, data: { active: false, removedById: ctx.userId, removedReason: reason } });
    if (!n.count) return no("Not on the bench.");
    await writeHrOpsAudit({ entityType: "RecBenchEntry", entityId: input.entryId, action: "REMOVE", actorId: ctx.userId, reason });
    revalidatePath("/hr-ops/recruitment/bench");
    return ok({ id: input.entryId });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "RecBenchEntry", entityId: input.entryId }));
  }
}

// ------------------------------------------------------------
// My part in hiring (M1): approvers, interviewers and independent evaluators —
// department heads and managers included, who may have no access to the ATS —
// declare, submit their scorecard and decide here.
// ------------------------------------------------------------
export interface MyPartCandidate {
  id: string;
  name: string;
  declaredEvaluation: boolean;
  declaredOffer: boolean;
  conflicted: boolean;
}
export interface MyPartData {
  candidates: MyPartCandidate[];
  approvals: { id: string; kind: string; label: string; candidateId: string; needs: "EVALUATION" | "OFFER"; reason: string; detail: string | null; requestedBy: string; dueAt: string }[];
  interviews: { id: string; candidateId: string; round: string; scheduledAt: string; feedbackDueAt: string | null }[];
  evaluations: { id: string; candidateId: string; reason: string }[];
  criteria: string[];
  /** Everything waiting for this person in hiring, here and on the approvals page. Set by getMyRecruitmentPart. */
  waiting?: HiringWaiting;
  /** May raise a hiring request or read the requisitions list. Set by getMyRecruitmentPart. */
  canSeeRequests?: boolean;
}

async function buildMyPart(ctx: HrOpsContext): Promise<MyPartData> {
  const now = new Date();
  const [pending, interviews, evals] = await Promise.all([
    prisma.recApproval.findMany({ where: { status: "PENDING", requestedById: { not: ctx.userId } }, orderBy: { requestedAt: "asc" }, take: 200 }),
    prisma.recInterview.findMany({ where: { interviewerId: ctx.userId, status: { not: "CANCELLED" }, scheduledAt: { lte: now } }, orderBy: { scheduledAt: "asc" }, take: 100, select: { id: true, candidateId: true, round: true, scheduledAt: true } }),
    prisma.recEvaluatorAssignment.findMany({ where: { userId: ctx.userId, revokedAt: null }, select: { id: true, candidateId: true, reason: true } }),
  ]);
  const crmPayroll = !!ctx.role && hasPermission(ctx.role, "hr:payroll");
  const approvals: MyPartData["approvals"] = [];
  for (const a of pending) {
    const sc = await scopeOfApproval(a);
    const res = await approversFor(a.kind, { legalEntityId: sc.legalEntityId, candidateId: a.candidateId, requesterId: a.requestedById, departmentId: sc.departmentId });
    if (!res.approvers.includes(ctx.userId)) continue;
    const d = (a.detail ?? {}) as { from?: string; to?: string; ctc?: number; bandMax?: number | null };
    // An approver of this offer is taking part in it, so may see its pay (spec 2.1).
    const pay = canSeeOfferPay(ctx.viewer, sc.legalEntityId, { crmPayroll, involved: true });
    approvals.push({
      id: a.id, kind: a.kind, label: APPROVAL_LABEL[a.kind], candidateId: a.candidateId, needs: a.kind === "SKIP_STAGE" ? "EVALUATION" : "OFFER", reason: a.reason,
      detail: a.kind === "SKIP_STAGE" && d.from && d.to && isAnyStage(d.from) && isAnyStage(d.to) ? `${STAGE_LABEL[d.from]} → ${STAGE_LABEL[d.to]}` : pay && d.ctc ? `CTC ₹${d.ctc.toLocaleString("en-IN")}${d.bandMax ? ` (band top ₹${d.bandMax.toLocaleString("en-IN")})` : " (no band top set)"}` : null,
      requestedBy: a.requestedById, dueAt: a.dueAt.toISOString(),
    });
  }
  const cards = interviews.length ? await prisma.recScorecard.findMany({ where: { interviewId: { in: interviews.map((i) => i.id) }, interviewerUserId: ctx.userId }, select: { interviewId: true } }) : [];
  const done = new Set(cards.map((c) => c.interviewId));
  const owed = interviews.filter((i) => !done.has(i.id));
  const clocks = owed.length ? await prisma.recManagementClock.findMany({ where: { kind: "FEEDBACK", subjectId: { in: owed.map((i) => i.id) } }, select: { subjectId: true, dueAt: true } }) : [];
  const ids = Array.from(new Set([...approvals.map((a) => a.candidateId), ...owed.map((i) => i.candidateId), ...evals.map((e) => e.candidateId)]));
  const [cands, decl, conf] = ids.length
    ? await Promise.all([
        prisma.recCandidate.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }),
        prisma.recDeclaration.findMany({ where: { candidateId: { in: ids }, declarerUserId: ctx.userId }, select: { candidateId: true, context: true } }),
        prisma.recConflict.findMany({ where: { candidateId: { in: ids }, userId: ctx.userId, status: { not: "DISMISSED" } }, select: { candidateId: true } }),
      ])
    : [[], [], []];
  const who = await names(approvals.map((a) => a.requestedBy));
  return {
    candidates: cands.map((c) => ({
      id: c.id, name: `${c.firstName} ${c.lastName}`.trim(),
      declaredEvaluation: decl.some((d) => d.candidateId === c.id && (d.context === "EVALUATION" || d.context === "OFFER")),
      declaredOffer: decl.some((d) => d.candidateId === c.id && d.context === "OFFER"),
      conflicted: conf.some((x) => x.candidateId === c.id),
    })),
    approvals: approvals.map((a) => ({ ...a, requestedBy: who.get(a.requestedBy) ?? "—" })),
    interviews: owed.map((i) => ({ id: i.id, candidateId: i.candidateId, round: i.round, scheduledAt: i.scheduledAt.toISOString(), feedbackDueAt: clocks.find((c) => c.subjectId === i.id)?.dueAt.toISOString() ?? null })),
    evaluations: evals,
    criteria: [...SCORE_CRITERIA],
  };
}

export async function getMyRecruitmentPart(): Promise<Result<MyPartData>> {
  const s = await start();
  if (!s.success) return s;
  const [q, m] = await Promise.all([buildQueue(s.data), buildMyPart(s.data)]);
  return ok({ ...m, waiting: waitingFrom(q, m), canSeeRequests: canReadRecruit(s.data) });
}

/** For My Work: the hiring items waiting for this person — the same number the approval centre shows (0 when the switch is off). */
export async function getMyRecruitmentPartCount(): Promise<number> {
  return (await getMyHiringWaiting())?.total ?? 0;
}

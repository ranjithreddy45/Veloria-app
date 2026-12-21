"use server";

// ============================================================
// HR scorecard (spec 8, AC 12): view a month (stored snapshot, or the live
// month scored on the fly), drill into the records behind every number,
// dispute a record or add an explanation, management decides, recalculate
// and compare, and the versioned settings. Every action checks the
// "scorecard" switch and record-level access on the server; every change is
// audited. Scores inform decisions only — nothing here changes pay or starts
// a disciplinary process (spec 0.3, 8.4). All exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canAdministerHrOps, scorecardAccess, type ScorecardAccess } from "@/lib/hr-ops/access";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { INTEGRITY_DEFAULTS, checkIntegritySettings, type IntegritySettings } from "@/lib/hr-ops/integrity";
import {
  INDICATOR_DEFAULTS,
  KPI_KEYS,
  SCORE_USE_POLICY,
  factsForCompanies,
  isShadowPeriod,
  periodLabel,
  previousMonthKey,
  type IndicatorConfig,
  type IndicatorKey,
  type IndicatorResult,
  type KpiKey,
  type ScorecardDefinition,
  type ScorecardResult,
  scoreScorecard,
} from "@/lib/hr-ops/scorecard";
import { factIds, isPeriodKey, readStoredInputs, type StoredInputs } from "@/lib/hr-ops/scorecard-io";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, logConfidentialView, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { notifyNow, type Message } from "@/lib/hr-ops/server/engine-runner";
import { holdersFor, liveGrants } from "@/lib/hr-ops/server/recruitment";
import { scorecardSubject, scorecardSubjects, type ScorecardSubject } from "@/lib/hr-ops/server/scorecard-data";
import { createVersion, latestSnapshot, listVersions, recalculateAndCompare, reviseSnapshot, scoreFromSources, takeSnapshot, type VersionRow } from "@/lib/hr-ops/server/scorecard-jobs";
import { SETTING_KEYS, loadFirstLivePeriod, loadIndicatorConfig, loadIntegritySettings, loadQohMinSample, loadSnapshotDay } from "@/lib/hr-ops/server/settings";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("scorecard"))) return no("The HR scorecard is switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const refresh = () => {
  revalidatePath("/hr-ops/scorecard");
  revalidatePath("/hr-ops/scorecard/settings");
};

/** A4: covered companies come from the subject (live) or the snapshot's stored inputs. */
const accessFor = (ctx: HrOpsContext, s: Pick<ScorecardSubject, "employeeId" | "userId" | "legalEntityId"> & { companies?: string[] }) =>
  scorecardAccess(ctx.viewer, { subjectEmployeeId: s.employeeId, subjectUserId: s.userId, legalEntityId: s.legalEntityId, companies: s.companies });

/**
 * A4: a viewer who holds only some of the covered companies sees the scorecard
 * of those companies only — scored from the same inputs restricted to them —
 * and their companies' breakdown. Indicators (the person's own operating
 * discipline across companies) are not shown to them.
 */
function limitToViewer(a: ScorecardAccess, inputs: StoredInputs, periodKey: string, def: ScorecardDefinition, result: ScorecardResult, byCompany: ScorecardResult[], indicators: IndicatorResult[]) {
  if (a.companies === "all") return { result, byCompany, indicators, limitedTo: null as string[] | null, facts: inputs.facts };
  const facts = factsForCompanies(inputs.facts, a.companies);
  const limited = scoreScorecard(facts, periodKey, def, { asOf: new Date(inputs.asOf), shadow: inputs.shadow, integrityFlags: inputs.integrityFlags, disputes: inputs.disputes, companyId: a.companies.length === 1 ? a.companies[0] : null });
  return { result: limited, byCompany: byCompany.filter((r) => r.companyId && (a.companies as string[]).includes(r.companyId)), indicators: [] as IndicatorResult[], limitedTo: a.companies, facts };
}

/** Hide what a shadow month's rating would be from anyone who may not see it (spec 8.3). */
function forViewer(r: ScorecardResult, a: ScorecardAccess): ScorecardResult {
  return a.canSeeShadowRating ? r : { ...r, shadowRating: null };
}

// ------------------------------------------------------------
// Who and which months
// ------------------------------------------------------------
export interface ScorecardIndex {
  /** canSnapshot: management for this person's scorecard (A8: the button shows exactly when the server allows it). */
  subjects: { employeeId: string; name: string; isMe: boolean; canSnapshot: boolean }[];
  months: { periodKey: string; label: string; stored: boolean; shadow: boolean }[];
  currentPeriod: string;
  usePolicy: string;
  canAdminister: boolean;
}

export async function getScorecardIndex(employeeId?: string): Promise<Result<ScorecardIndex>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const all = await scorecardSubjects();
  const visible = all.filter((x) => accessFor(ctx, x).canView);
  const pick = visible.find((x) => x.employeeId === employeeId) ?? visible.find((x) => x.userId === ctx.userId) ?? visible[0];
  const currentPeriod = istDayKey(new Date()).slice(0, 7);
  const firstLive = await loadFirstLivePeriod();
  const stored = pick ? await prisma.hrScorecardSnapshot.findMany({ where: { subjectEmployeeId: pick.employeeId }, select: { periodKey: true }, distinct: ["periodKey"], orderBy: { periodKey: "desc" } }) : [];
  const keys = new Set(stored.map((x) => x.periodKey));
  const months = [currentPeriod];
  while (months.length < 13) months.push(previousMonthKey(months[months.length - 1]));
  return ok({
    subjects: visible.map((x) => ({ employeeId: x.employeeId, name: x.name, isMe: x.userId === ctx.userId, canSnapshot: accessFor(ctx, x).isManagement })).sort((a, b) => Number(b.isMe) - Number(a.isMe)),
    months: Array.from(new Set([...months, ...keys])).sort().reverse().map((k) => ({ periodKey: k, label: periodLabel(k), stored: keys.has(k), shadow: isShadowPeriod(k, firstLive) })),
    currentPeriod,
    usePolicy: SCORE_USE_POLICY,
    canAdminister: canAdministerHrOps(ctx.viewer),
  });
}

// ------------------------------------------------------------
// One month
// ------------------------------------------------------------
export interface DisputeView {
  id: string;
  kind: "DISPUTE" | "EXPLANATION";
  kpiKey: string;
  recordType: string | null;
  recordId: string | null;
  reason: string;
  status: string;
  raisedAt: string;
  raisedByMe: boolean;
  decidedAt: string | null;
  decisionNote: string | null;
  resultSnapshotId: string | null;
}

export interface ScorecardView {
  subject: { employeeId: string; name: string; companies: string[] };
  periodKey: string;
  label: string;
  /** STORED = a snapshot revision; LIVE = the running month scored now, never stored. */
  mode: "STORED" | "LIVE";
  snapshot: { id: string; revision: number; revisions: { id: string; revision: number; reason: string | null; createdAt: string }[]; createdAt: string; versionNumber: number } | null;
  result: ScorecardResult;
  byCompany: ScorecardResult[];
  indicators: IndicatorResult[];
  disputes: DisputeView[];
  access: ScorecardAccess;
  usePolicy: string;
  /** A4: only these companies are shown (null = everything the scorecard covers). */
  limitedTo: string[] | null;
}

const viewInput = z.object({ employeeId: z.string().min(1), periodKey: z.string().refine(isPeriodKey, "Pick a month."), snapshotId: z.string().optional() });

export async function getScorecard(input: z.input<typeof viewInput>): Promise<Result<ScorecardView | null>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = viewInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const subject = await scorecardSubject(p.data.employeeId);
  if (!subject) return no("This person has no HR scorecard.");
  const access = accessFor(ctx, subject);
  if (!access.canView) return no("You can't see this scorecard.");

  const snap = p.data.snapshotId
    ? await prisma.hrScorecardSnapshot.findFirst({ where: { id: p.data.snapshotId, subjectEmployeeId: subject.employeeId, periodKey: p.data.periodKey }, include: { version: true } })
    : await latestSnapshot(subject.employeeId, p.data.periodKey);
  const visibleCompanies = access.companies === "all" ? subject.companies : access.companies;
  const base = { subject: { employeeId: subject.employeeId, name: subject.name, companies: visibleCompanies }, periodKey: p.data.periodKey, label: periodLabel(p.data.periodKey), access, usePolicy: SCORE_USE_POLICY };

  if (!snap) {
    const current = istDayKey(new Date()).slice(0, 7);
    if (p.data.periodKey !== current) return ok(null); // a past month without a snapshot: none taken yet
    const live = await scoreFromSources(subject, p.data.periodKey, new Date());
    const v = limitToViewer(access, live.inputs, p.data.periodKey, live.version.definition, live.overall, live.byCompany, live.indicators);
    // S-2 / spec 2.1: a view of a scorecard is logged (ids only).
    await logConfidentialView(ctx.userId, "HrScorecard", [`${subject.employeeId}@${p.data.periodKey}`], "live");
    return ok({ ...base, mode: "LIVE", snapshot: null, result: forViewer(v.result, access), byCompany: v.byCompany.map((r) => forViewer(r, access)), indicators: v.indicators, disputes: [], limitedTo: v.limitedTo });
  }

  const stored = readStoredInputs(snap.inputs);
  const v = limitToViewer(access, stored, snap.periodKey, snap.version.definition as unknown as ScorecardDefinition, snap.result as unknown as ScorecardResult, (snap.breakdown as unknown as ScorecardResult[]) ?? [], (snap.indicators as unknown as IndicatorResult[]) ?? []);
  const shownIds = factIds(v.facts);
  await logConfidentialView(ctx.userId, "HrScorecardSnapshot", [snap.id]);
  const [revisions, disputes] = await Promise.all([
    prisma.hrScorecardSnapshot.findMany({ where: { subjectEmployeeId: subject.employeeId, periodKey: p.data.periodKey }, select: { id: true, revision: true, revisionReason: true, createdAt: true }, orderBy: { revision: "asc" } }),
    prisma.hrScoreDispute.findMany({ where: { snapshot: { subjectEmployeeId: subject.employeeId, periodKey: p.data.periodKey } }, orderBy: { raisedAt: "asc" } }),
  ]);
  return ok({
    ...base,
    mode: "STORED",
    snapshot: { id: snap.id, revision: snap.revision, revisions: revisions.map((r) => ({ id: r.id, revision: r.revision, reason: r.revisionReason, createdAt: r.createdAt.toISOString() })), createdAt: snap.createdAt.toISOString(), versionNumber: snap.version.version },
    result: forViewer(v.result, access),
    byCompany: v.byCompany.map((r) => forViewer(r, access)),
    indicators: v.indicators,
    limitedTo: v.limitedTo,
    disputes: disputes.filter((d) => v.limitedTo === null || !d.recordId || shownIds.has(d.recordId)).map((d) => ({
      id: d.id, kind: d.kind as "DISPUTE" | "EXPLANATION", kpiKey: d.kpiKey, recordType: d.recordType, recordId: d.recordId, reason: d.reason, status: d.status,
      raisedAt: d.raisedAt.toISOString(), raisedByMe: d.raisedById === ctx.userId, decidedAt: d.decidedAt?.toISOString() ?? null, decisionNote: d.decisionNote, resultSnapshotId: d.resultSnapshotId,
    })),
  });
}

// ------------------------------------------------------------
// Disputes and explanations (spec 8.3)
// ------------------------------------------------------------
const disputeInput = z.object({
  snapshotId: z.string().min(1),
  kind: z.enum(["DISPUTE", "EXPLANATION"]),
  kpiKey: z.enum(KPI_KEYS as unknown as [KpiKey, ...KpiKey[]]),
  recordType: z.string().max(60).optional(),
  recordId: z.string().max(200).optional(),
  reason: z.string().trim().min(10, "Say why, in at least 10 characters.").max(2000),
});

/** The person scored disputes a record (asks for it to be taken out) or adds an explanation (kept beside the score). */
export async function raiseScoreDispute(input: z.input<typeof disputeInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = disputeInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const snap = await prisma.hrScorecardSnapshot.findUnique({ where: { id: p.data.snapshotId }, select: { id: true, subjectEmployeeId: true, subjectUserId: true, legalEntityId: true, periodKey: true, revision: true, inputs: true } });
  if (!snap) return no("Scorecard not found.");
  const access = accessFor(ctx, { employeeId: snap.subjectEmployeeId, userId: snap.subjectUserId ?? "", legalEntityId: snap.legalEntityId });
  if (!access.isSubject) return no("Only the person scored can dispute or explain their scorecard.");
  if (p.data.kind === "DISPUTE") {
    if (!p.data.recordId) return no("Pick the record you dispute.");
    // The record must be one this month's numbers counted (its own fact id — D118).
    if (!factIds(readStoredInputs(snap.inputs).facts).has(p.data.recordId)) return no("That record isn't part of this month's scorecard.");
    const open = await prisma.hrScoreDispute.findFirst({ where: { recordId: p.data.recordId, kpiKey: p.data.kpiKey, status: { in: ["OPEN", "UPHELD"] }, snapshot: { subjectEmployeeId: snap.subjectEmployeeId, periodKey: snap.periodKey } }, select: { id: true } });
    if (open) return no("This record already has a dispute open or upheld.");
  }
  try {
    const d = await prisma.hrScoreDispute.create({
      data: { snapshotId: snap.id, kind: p.data.kind, kpiKey: p.data.kpiKey, recordType: p.data.recordType ?? null, recordId: p.data.recordId ?? null, reason: p.data.reason, raisedById: ctx.userId },
      select: { id: true },
    });
    await writeHrOpsAudit({ entityType: "HrScoreDispute", entityId: d.id, action: p.data.kind === "DISPUTE" ? "DISPUTE_RAISED" : "EXPLANATION_ADDED", newValue: { kpiKey: p.data.kpiKey, recordId: p.data.recordId ?? null }, actorId: ctx.userId, reason: p.data.reason });
    if (p.data.kind === "DISPUTE") {
      const grants = await liveGrants(["CEO", "MANAGEMENT"]);
      const msgs: Message[] = holdersFor(grants, snap.legalEntityId, ["CEO", "MANAGEMENT"])
        .filter((h) => h.userId !== ctx.userId)
        .map((h) => ({ userId: h.userId, kind: "APPROVAL", ruleKey: "scorecard-dispute", occurrence: d.id, entityType: "HrScoreDispute", entityId: d.id, title: `A scorecard record is disputed (${periodLabel(snap.periodKey)})`, link: `/hr-ops/scorecard?employee=${snap.subjectEmployeeId}&month=${snap.periodKey}`, priority: "NORMAL" as const }));
      await notifyNow(msgs);
    }
    refresh();
    return ok({ id: d.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrScoreDispute", entityId: snap.id }));
  }
}

const decideInput = z.object({ disputeId: z.string().min(1), outcome: z.enum(["UPHELD", "REJECTED"]), note: z.string().trim().min(10, "Record the reason, in at least 10 characters.").max(2000) });

/** Management decides a dispute; an upheld one makes a new revision (the old stays). Never the person scored. */
export async function decideScoreDispute(input: z.input<typeof decideInput>): Promise<Result<{ newSnapshotId: string | null }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = decideInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const d = await prisma.hrScoreDispute.findUnique({ where: { id: p.data.disputeId }, include: { snapshot: { select: { subjectEmployeeId: true, subjectUserId: true, legalEntityId: true, periodKey: true, inputs: true } } } });
  if (!d) return no("Dispute not found.");
  const access = accessFor(ctx, { employeeId: d.snapshot.subjectEmployeeId, userId: d.snapshot.subjectUserId ?? "", legalEntityId: d.snapshot.legalEntityId, companies: readStoredInputs(d.snapshot.inputs).companies });
  if (!access.isManagement || d.raisedById === ctx.userId) return no("Only management, other than the person scored, decides a dispute.");
  if (d.kind !== "DISPUTE" || d.status !== "OPEN") return no("This dispute was already decided.");
  try {
    await prisma.hrScoreDispute.update({ where: { id: d.id }, data: { status: p.data.outcome, decidedById: ctx.userId, decisionNote: p.data.note } });
    await writeHrOpsAudit({ entityType: "HrScoreDispute", entityId: d.id, action: "DISPUTE_DECIDED", field: "status", oldValue: "OPEN", newValue: p.data.outcome, actorId: ctx.userId, reason: p.data.note });
    let newSnapshotId: string | null = null;
    if (p.data.outcome === "UPHELD") {
      const rev = await reviseSnapshot(d.snapshot.subjectEmployeeId, d.snapshot.periodKey, `Dispute upheld (${d.id}).`, ctx.userId);
      if (rev) {
        newSnapshotId = rev.id;
        await prisma.hrScoreDispute.update({ where: { id: d.id }, data: { resultSnapshotId: rev.id } });
        await writeHrOpsAudit({ entityType: "HrScorecardSnapshot", entityId: rev.id, action: "REVISED", newValue: { revision: rev.revision, score: rev.score, supersedes: rev.supersedesId }, actorId: ctx.userId, reason: `Dispute ${d.id} upheld` });
      }
    }
    if (d.snapshot.subjectUserId) {
      await notifyNow([{ userId: d.snapshot.subjectUserId, kind: "INFO", ruleKey: "scorecard-dispute-decided", occurrence: d.id, entityType: "HrScoreDispute", entityId: d.id, title: `Your scorecard dispute was ${p.data.outcome === "UPHELD" ? "upheld" : "not upheld"}`, link: `/hr-ops/scorecard?month=${d.snapshot.periodKey}`, priority: "NORMAL" }]);
    }
    refresh();
    return ok({ newSnapshotId });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrScoreDispute", entityId: d.id }));
  }
}

// ------------------------------------------------------------
// Recalculate and compare (AC 12), and a snapshot on demand
// ------------------------------------------------------------
export async function recalculateScorecard(snapshotId: string): Promise<Result<{ stored: string[]; sources: string[] }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!z.string().min(1).safeParse(snapshotId).success) return no("Invalid request.");
  const snap = await prisma.hrScorecardSnapshot.findUnique({ where: { id: snapshotId }, select: { subjectEmployeeId: true, subjectUserId: true, legalEntityId: true, inputs: true } });
  if (!snap) return no("Scorecard not found.");
  const access = accessFor(ctx, { employeeId: snap.subjectEmployeeId, userId: snap.subjectUserId ?? "", legalEntityId: snap.legalEntityId, companies: readStoredInputs(snap.inputs).companies });
  if (!access.canView) return no("You can't see this scorecard.");
  // The comparison lists every company's differences: only for viewers who see them all (A4).
  if (access.companies !== "all") return no("Recalculating compares every company this scorecard covers; ask management for the companies you don't hold.");
  const r = await recalculateAndCompare(snapshotId);
  if (!r) return no("Scorecard not found.");
  await writeHrOpsAudit({ entityType: "HrScorecardSnapshot", entityId: snapshotId, action: "RECALCULATED", newValue: { storedDifferences: r.stored.length, sourceDifferences: r.sources.length }, actorId: ctx.userId });
  return ok(r);
}

const snapInput = z.object({ employeeId: z.string().min(1), periodKey: z.string().refine(isPeriodKey, "Pick a month.") });

/** Management: take a finished month's first snapshot now (normally the monthly job does). */
export async function takeScorecardSnapshot(input: z.input<typeof snapInput>): Promise<Result<{ id: string } | null>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = snapInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  if (p.data.periodKey >= istDayKey(new Date()).slice(0, 7)) return no("Only a finished month is stored; the running month is shown live.");
  const subject = await scorecardSubject(p.data.employeeId);
  if (!subject) return no("This person has no HR scorecard.");
  if (!accessFor(ctx, subject).isManagement) return no("Only management takes a snapshot.");
  try {
    const snap = await takeSnapshot(subject, p.data.periodKey, new Date(), ctx.userId);
    if (snap) await writeHrOpsAudit({ entityType: "HrScorecardSnapshot", entityId: snap.id, action: "CREATED", newValue: { periodKey: p.data.periodKey, score: snap.score, status: snap.status }, actorId: ctx.userId });
    refresh();
    return ok(snap ? { id: snap.id } : null);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrScorecardSnapshot", entityId: p.data.employeeId }));
  }
}

// ------------------------------------------------------------
// Settings: versions (never edited), shadow/live, indicators, integrity thresholds
// ------------------------------------------------------------
export interface ScorecardSettings {
  versions: VersionRow[];
  firstLivePeriod: string | null;
  snapshotDay: number;
  indicators: Record<IndicatorKey, IndicatorConfig>;
  integrity: IntegritySettings;
  qohMinSample: number;
  usePolicy: string;
}

/**
 * Settings are readable (and saved) by management while the scorecard switch
 * is still off, so they can be reviewed before it is switched on (A8). The
 * scorecard itself stays behind the switch.
 */
async function startSettings(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

export async function getScorecardSettings(): Promise<Result<ScorecardSettings>> {
  const s = await startSettings();
  if (!s.success) return s;
  if (!canAdministerHrOps(s.data.viewer)) return no("Only management can see the scorecard settings.");
  const [versions, firstLivePeriod, snapshotDay, indicators, integrity, qohMinSample] = await Promise.all([listVersions(), loadFirstLivePeriod(), loadSnapshotDay(), loadIndicatorConfig(), loadIntegritySettings(), loadQohMinSample()]);
  return ok({ versions, firstLivePeriod, snapshotDay, indicators, integrity, qohMinSample, usePolicy: SCORE_USE_POLICY });
}

const partSchema = z.object({ share: z.number().min(0).max(1), target: z.number().min(0).max(1000), halfLimit: z.number().min(0).max(1000).nullable().optional(), minSample: z.number().int().min(0).max(1000) });
const versionInput = z.object({
  effectiveFrom: z.string().refine(isPeriodKey, "Pick the first month it applies to."),
  note: z.string().trim().min(5, "Say what changed and why.").max(1000),
  definition: z.object({
    halfBandPp: z.number().min(0).max(100),
    minMeasurablePoints: z.number().min(0).max(100),
    ratingBands: z.array(z.object({ rating: z.enum(["EXCEEDS", "MEETS", "BELOW", "UNACCEPTABLE"]), min: z.number().min(0).max(100) })).length(4),
    kpis: z.record(z.string(), z.object({ points: z.number().min(0).max(100), parts: z.record(z.string(), partSchema), params: z.record(z.string(), z.number()).optional() })),
  }),
});

/** A new scorecard version (points and targets). Applies from a month onwards; earlier snapshots keep theirs. */
export async function saveScorecardVersion(input: z.input<typeof versionInput>): Promise<Result<{ version: number }>> {
  const s = await startSettings();
  if (!s.success) return s;
  const ctx = s.data;
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management can change the scorecard.");
  const p = versionInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  try {
    const before = (await listVersions())[0];
    const v = await createVersion({ definition: p.data.definition as unknown as Omit<ScorecardDefinition, "version">, effectiveFrom: p.data.effectiveFrom, note: p.data.note, actorId: ctx.userId });
    await writeHrOpsAudit({ entityType: "HrScorecardVersion", entityId: v.id, action: "CREATED", oldValue: before ? { version: before.version, definition: before.definition } : null, newValue: { version: v.version, effectiveFrom: v.effectiveFrom, definition: v.definition }, actorId: ctx.userId, reason: p.data.note });
    refresh();
    return ok({ version: v.version });
  } catch (e) {
    return no(e instanceof Error && !/HROPS_GUARD/.test(e.message) ? e.message : await explainFailure(e, { actorId: ctx.userId, entityType: "HrScorecardVersion", entityId: "new" }));
  }
}

const settingsInput = z.object({
  firstLivePeriod: z.string().refine(isPeriodKey).nullable(),
  snapshotDay: z.number().int().min(1).max(28),
  indicators: z.record(z.string(), z.object({ attentionBelow: z.number().min(0).max(100).optional(), attentionAbove: z.number().min(0).max(1000).optional(), minExtensions: z.number().int().min(1).max(20).optional() })),
  integrity: z.record(z.string(), z.number()),
  qohMinSample: z.number().int().min(1).max(100),
  reason: z.string().trim().min(5, "Say why.").max(1000),
});

/** Shadow/live, snapshot day, indicator attention levels, integrity thresholds, quality-of-hire sample. Each change audited, its setting row versioned. */
export async function saveScorecardSettings(input: z.input<typeof settingsInput>): Promise<Result<true>> {
  const s = await startSettings();
  if (!s.success) return s;
  const ctx = s.data;
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management can change the scorecard settings.");
  const p = settingsInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const integrity = { ...INTEGRITY_DEFAULTS, ...p.data.integrity } as IntegritySettings;
  const bad = checkIntegritySettings(integrity);
  if (bad) return no(bad);
  const indicators = { ...INDICATOR_DEFAULTS };
  for (const k of Object.keys(indicators) as IndicatorKey[]) if (p.data.indicators[k]) indicators[k] = { ...indicators[k], ...p.data.indicators[k] };
  const rows: [string, unknown][] = [
    [SETTING_KEYS.firstLivePeriod, p.data.firstLivePeriod],
    [SETTING_KEYS.snapshotDay, p.data.snapshotDay],
    [SETTING_KEYS.indicators, indicators],
    [SETTING_KEYS.integrity, integrity],
    [SETTING_KEYS.qohMinSample, p.data.qohMinSample],
  ];
  try {
    const before = await prisma.hrOpsSetting.findMany({ where: { key: { in: rows.map(([k]) => k) } }, select: { key: true, value: true } });
    for (const [key, value] of rows) {
      const old = before.find((b) => b.key === key)?.value ?? null;
      if (JSON.stringify(old) === JSON.stringify(value)) continue;
      const json = (value === null ? Prisma.JsonNull : value) as Prisma.InputJsonValue;
      await prisma.hrOpsSetting.upsert({ where: { key }, create: { key, value: json, updatedById: ctx.userId }, update: { value: json, updatedById: ctx.userId, version: { increment: 1 } } });
      await writeHrOpsAudit({ entityType: "HrOpsSetting", entityId: key, action: "UPDATE", oldValue: old, newValue: value, actorId: ctx.userId, reason: p.data.reason });
    }
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrOpsSetting", entityId: "scorecard" }));
  }
}

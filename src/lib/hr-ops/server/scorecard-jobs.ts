// ============================================================
// HR scorecard, server side (spec 8): versions, the monthly snapshot (stored
// with its exact inputs), recalculation as a new revision when a dispute is
// upheld or a flag confirmed, and the "recalculate and compare" check (AC 12).
// Scores inform decisions only: nothing here changes pay, opens a
// disciplinary process or writes to any other module (spec 0.3, 8.4).
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { HrOpsRole } from "../access";
import { istDayKey, istTime } from "../calendar";
import { ensureHrOpsGuards } from "../db-guards";
import { flagsAboutSubject, toScorecardIntegrity, type FlagStatus } from "../integrity";
import {
  DEFAULT_SCORECARD,
  checkDefinition,
  disciplineIndicators,
  flagScoresAnything,
  isShadowPeriod,
  periodLabel,
  previousMonthKey,
  recalculationDifferences,
  scoreWithBreakdown,
  type DisputeInput,
  type IndicatorResult,
  type IntegrityInput,
  type ScorecardDefinition,
  type ScorecardResult,
} from "../scorecard";
import { factsName, readStoredInputs, toStored, type StoredInputs } from "../scorecard-io";
import type { Message } from "./engine-runner";
import { holdersFor, liveGrants } from "./recruitment";
import { loadScorecardFacts, scorecardSubjects, type ScorecardSubject } from "./scorecard-data";
import { loadFirstLivePeriod, loadIndicatorConfig, loadSnapshotDay } from "./settings";

const LINK = (snapshotId?: string) => (snapshotId ? `/hr-ops/scorecard?snapshot=${snapshotId}` : "/hr-ops/scorecard");

// ------------------------------------------------------------
// Versions (weights and targets are data; every change is a new version)
// ------------------------------------------------------------
export interface VersionRow {
  id: string;
  version: number;
  effectiveFrom: string;
  definition: ScorecardDefinition;
  note: string;
  createdAt: Date;
}

/** Make version 1 (the spec defaults) if there is none. Idempotent. */
export async function ensureDefaultVersion(): Promise<void> {
  if (await prisma.hrScorecardVersion.findFirst({ select: { id: true } })) return;
  await prisma.hrScorecardVersion
    .create({ data: { version: DEFAULT_SCORECARD.version, definition: toStored(DEFAULT_SCORECARD) as Prisma.InputJsonValue, effectiveFrom: "2000-01", note: "Spec 8.1 defaults (charter gaps per D80–D98).", createdById: "SYSTEM" } })
    .catch((e) => {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    });
}

export async function listVersions(): Promise<VersionRow[]> {
  await ensureDefaultVersion();
  const rows = await prisma.hrScorecardVersion.findMany({ orderBy: { version: "desc" } });
  return rows.map((r) => ({ id: r.id, version: r.version, effectiveFrom: r.effectiveFrom, definition: r.definition as unknown as ScorecardDefinition, note: r.note, createdAt: r.createdAt }));
}

/** The version that scores a month: the highest version effective from that month or earlier. */
export async function versionFor(periodKey: string): Promise<VersionRow> {
  const all = await listVersions();
  return all.filter((v) => v.effectiveFrom <= periodKey).sort((a, b) => b.version - a.version)[0] ?? all[all.length - 1];
}

/** A new version (never an edit). Refused when the definition fails checkDefinition. */
export async function createVersion(p: { definition: Omit<ScorecardDefinition, "version">; effectiveFrom: string; note: string; actorId: string }): Promise<VersionRow> {
  const all = await listVersions();
  const version = (all[0]?.version ?? 0) + 1;
  const def: ScorecardDefinition = { ...p.definition, version } as ScorecardDefinition;
  const bad = checkDefinition(def);
  if (bad) throw new Error(bad);
  const row = await prisma.hrScorecardVersion.create({ data: { version, definition: toStored(def) as Prisma.InputJsonValue, effectiveFrom: p.effectiveFrom, note: p.note, createdById: p.actorId } });
  return { id: row.id, version, effectiveFrom: row.effectiveFrom, definition: def, note: row.note, createdAt: row.createdAt };
}

// ------------------------------------------------------------
// Scoring one person and month
// ------------------------------------------------------------

/**
 * Confirmed integrity flags about this person, in these companies (spec 9: only
 * confirmed ones count; D118: only flags about the person scored). Ordered by id (D123).
 */
async function confirmedFlags(subject: { employeeId: string; userId: string | null; companies: string[] }): Promise<IntegrityInput[]> {
  const who = [...(subject.userId ? [{ subjectUserId: subject.userId }] : []), { subjectEmployeeId: subject.employeeId }];
  const rows = await prisma.hrIntegrityFlag.findMany({
    where: { status: "CONFIRMED", AND: [{ OR: [{ legalEntityId: null }, { legalEntityId: { in: subject.companies } }] }, { OR: who }] },
    select: { id: true, kind: true, status: true, recordIds: true, subjectUserId: true, subjectEmployeeId: true },
    orderBy: { id: "asc" },
  });
  // Kinds that change no KPI (FLAG_KPI_SCOPE) are left out of the inputs, so confirming one makes no revision (D118).
  return toScorecardIntegrity(flagsAboutSubject(rows, subject).filter((r) => flagScoresAnything(r.kind)).map((r) => ({ id: r.id, kind: r.kind, status: r.status as FlagStatus, recordIds: r.recordIds })));
}

/** Upheld disputes on any revision of this person's month: they carry into every later revision. Each applies to its own KPI (D118); ordered by id (D123). */
async function upheldDisputes(subjectEmployeeId: string, periodKey: string): Promise<DisputeInput[]> {
  const rows = await prisma.hrScoreDispute.findMany({ where: { status: "UPHELD", kind: "DISPUTE", snapshot: { subjectEmployeeId, periodKey } }, select: { id: true, kpiKey: true, recordId: true, reason: true, decidedById: true }, orderBy: { id: "asc" } });
  return rows.filter((r) => r.recordId).map((r) => ({ id: r.id, kpiKey: r.kpiKey, recordId: r.recordId!, status: "UPHELD" as const, reason: r.reason, decidedBy: r.decidedById }));
}

export interface Scored {
  inputs: StoredInputs;
  overall: ScorecardResult;
  byCompany: ScorecardResult[];
  indicators: IndicatorResult[];
  version: VersionRow;
}

/** Load the facts from the source records and score them (nothing stored). */
export async function scoreFromSources(subject: ScorecardSubject, periodKey: string, asOf: Date, extra: { disputes?: DisputeInput[]; integrityFlags?: IntegrityInput[] } = {}): Promise<Scored> {
  const [loaded, version, firstLive, cfg, flags, disputes] = await Promise.all([
    loadScorecardFacts(subject, periodKey, asOf),
    versionFor(periodKey),
    loadFirstLivePeriod(),
    loadIndicatorConfig(),
    extra.integrityFlags ? Promise.resolve(extra.integrityFlags) : confirmedFlags(subject),
    extra.disputes ? Promise.resolve(extra.disputes) : upheldDisputes(subject.employeeId, periodKey),
  ]);
  const shadow = isShadowPeriod(periodKey, firstLive);
  const inputs: StoredInputs = { facts: loaded.facts, integrityFlags: flags, disputes, shadow, companies: subject.companies, asOf: asOf.toISOString() };
  const { overall, byCompany } = scoreWithBreakdown(loaded.facts, periodKey, version.definition, { asOf, shadow, integrityFlags: flags, disputes });
  return { inputs, overall, byCompany, indicators: disciplineIndicators(loaded.discipline, periodKey, asOf, cfg), version };
}

/** Score from stored inputs (a revision, or the AC 12 check). Deterministic. */
export function scoreFromStored(inputs: StoredInputs, periodKey: string, def: ScorecardDefinition) {
  return scoreWithBreakdown(inputs.facts, periodKey, def, { asOf: new Date(inputs.asOf), shadow: inputs.shadow, integrityFlags: inputs.integrityFlags, disputes: inputs.disputes });
}

type SnapshotRow = Prisma.HrScorecardSnapshotGetPayload<{ include: { version: true } }>;

async function insertSnapshot(p: {
  subject: Pick<ScorecardSubject, "employeeId" | "userId" | "legalEntityId">;
  periodKey: string;
  revision: number;
  supersedesId: string | null;
  reason: string | null;
  inputs: StoredInputs;
  overall: ScorecardResult;
  byCompany: ScorecardResult[];
  indicators: unknown;
  versionId: string;
  actorId: string | null;
}): Promise<SnapshotRow | null> {
  try {
    return await prisma.hrScorecardSnapshot.create({
      data: {
        versionId: p.versionId,
        subjectEmployeeId: p.subject.employeeId,
        subjectUserId: p.subject.userId,
        legalEntityId: p.subject.legalEntityId,
        periodKey: p.periodKey,
        revision: p.revision,
        supersedesId: p.supersedesId,
        revisionReason: p.reason,
        asOf: new Date(p.inputs.asOf),
        inputs: toStored(p.inputs) as Prisma.InputJsonValue,
        result: toStored(p.overall) as Prisma.InputJsonValue,
        breakdown: toStored(p.byCompany) as Prisma.InputJsonValue,
        indicators: toStored(p.indicators) as Prisma.InputJsonValue,
        status: p.overall.status,
        score: p.overall.score,
        rating: p.overall.rating,
        shadow: p.overall.shadow,
        measuredPoints: p.overall.measuredPoints,
        earnedPoints: p.overall.earnedPoints,
        createdById: p.actorId,
      },
      include: { version: true },
    });
  } catch (e) {
    // The unique (person, month, revision) makes a second run a no-op (D16).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null;
    throw e;
  }
}

/** The month's first snapshot for one person, scored from the source records as of `asOf`. Null if it already exists. */
export async function takeSnapshot(subject: ScorecardSubject, periodKey: string, asOf: Date, actorId: string | null = null): Promise<SnapshotRow | null> {
  await ensureHrOpsGuards(prisma);
  if (await prisma.hrScorecardSnapshot.findFirst({ where: { subjectEmployeeId: subject.employeeId, periodKey }, select: { id: true } })) return null;
  const s = await scoreFromSources(subject, periodKey, asOf);
  return insertSnapshot({ subject, periodKey, revision: 1, supersedesId: null, reason: null, inputs: s.inputs, overall: s.overall, byCompany: s.byCompany, indicators: s.indicators, versionId: s.version.id, actorId });
}

/** The latest revision of a person's month. */
export async function latestSnapshot(subjectEmployeeId: string, periodKey: string): Promise<SnapshotRow | null> {
  return prisma.hrScorecardSnapshot.findFirst({ where: { subjectEmployeeId, periodKey }, orderBy: { revision: "desc" }, include: { version: true } });
}

/**
 * A new revision from the latest one's stored facts, with the disputes and
 * confirmed flags as they are now. The old revision stays (append-only).
 * Returns null when nothing changed in the score.
 */
export async function reviseSnapshot(subjectEmployeeId: string, periodKey: string, reason: string, actorId: string | null): Promise<SnapshotRow | null> {
  const last = await latestSnapshot(subjectEmployeeId, periodKey);
  if (!last) return null;
  const stored = readStoredInputs(last.inputs);
  const [flags, disputes] = await Promise.all([confirmedFlags({ employeeId: subjectEmployeeId, userId: last.subjectUserId, companies: stored.companies }), upheldDisputes(subjectEmployeeId, periodKey)]);
  const inputs: StoredInputs = { ...stored, integrityFlags: flags, disputes };
  const def = last.version.definition as unknown as ScorecardDefinition;
  const { overall, byCompany } = scoreFromStored(inputs, periodKey, def);
  if (!recalculationDifferences(last.result as unknown as ScorecardResult, overall).length && JSON.stringify(inputs.disputes) === JSON.stringify(stored.disputes) && JSON.stringify(inputs.integrityFlags) === JSON.stringify(stored.integrityFlags)) return null;
  return insertSnapshot({
    subject: { employeeId: last.subjectEmployeeId, userId: last.subjectUserId ?? "", legalEntityId: last.legalEntityId },
    periodKey,
    revision: last.revision + 1,
    supersedesId: last.id,
    reason,
    inputs,
    overall,
    byCompany,
    indicators: last.indicators,
    versionId: last.versionId,
    actorId,
  });
}

/**
 * After a flag is confirmed: revise the latest snapshots of the person the
 * flag is about (D118) whose stored facts name one of its records (the fact
 * id or its row). reviseSnapshot itself makes no revision when nothing changes.
 */
export async function reviseForFlag(flag: { id: string; kind: string; recordIds: string[]; subjectUserId: string | null; subjectEmployeeId: string | null }, actorId: string): Promise<string[]> {
  if (!flag.recordIds.length || (!flag.subjectUserId && !flag.subjectEmployeeId) || !flagScoresAnything(flag.kind)) return [];
  const who = [...(flag.subjectUserId ? [{ subjectUserId: flag.subjectUserId }] : []), ...(flag.subjectEmployeeId ? [{ subjectEmployeeId: flag.subjectEmployeeId }] : [])];
  const snaps = await prisma.hrScorecardSnapshot.findMany({ where: { OR: who }, select: { id: true, subjectEmployeeId: true, periodKey: true, revision: true, inputs: true }, orderBy: { revision: "desc" } });
  const latest = new Map<string, (typeof snaps)[number]>();
  for (const s of snaps) if (!latest.has(`${s.subjectEmployeeId}|${s.periodKey}`)) latest.set(`${s.subjectEmployeeId}|${s.periodKey}`, s);
  const made: string[] = [];
  for (const s of latest.values()) {
    if (!factsName(readStoredInputs(s.inputs).facts, flag.recordIds)) continue;
    const r = await reviseSnapshot(s.subjectEmployeeId, s.periodKey, `Integrity flag confirmed (${flag.id}).`, actorId);
    if (r) made.push(r.id);
  }
  return made;
}

/**
 * AC 12: recalculate a stored snapshot two ways and compare.
 *  • stored: from the inputs it was scored from (must always match);
 *  • sources: from the source records again, as of the same moment (matches unless a record changed since).
 */
export async function recalculateAndCompare(snapshotId: string): Promise<{ stored: string[]; sources: string[] } | null> {
  const snap = await prisma.hrScorecardSnapshot.findUnique({ where: { id: snapshotId }, include: { version: true } });
  if (!snap) return null;
  const inputs = readStoredInputs(snap.inputs);
  const def = snap.version.definition as unknown as ScorecardDefinition;
  const fromStored = scoreFromStored(inputs, snap.periodKey, def).overall;
  const subject: ScorecardSubject = { employeeId: snap.subjectEmployeeId, userId: snap.subjectUserId ?? "", name: "", legalEntityId: snap.legalEntityId, companies: inputs.companies };
  const loaded = await loadScorecardFacts(subject, snap.periodKey, new Date(inputs.asOf));
  const fromSources = scoreFromStored({ ...inputs, facts: loaded.facts }, snap.periodKey, def).overall;
  const stored = snap.result as unknown as ScorecardResult;
  return { stored: recalculationDifferences(stored, fromStored), sources: recalculationDifferences(stored, fromSources) };
}

// ------------------------------------------------------------
// The monthly job
// ------------------------------------------------------------

/** On the snapshot day (06:00 IST onwards) and later: last month's snapshot for everyone scored, once. */
export async function runMonthlySnapshots(now: Date): Promise<{ messages: Message[]; snapshots: number }> {
  const day = Number(istDayKey(now).slice(8, 10));
  const snapshotDay = await loadSnapshotDay();
  const periodKey = previousMonthKey(istDayKey(now).slice(0, 7));
  if (day < snapshotDay || now < istTime(`${istDayKey(now).slice(0, 8)}${String(snapshotDay).padStart(2, "0")}`, "06:00")) return { messages: [], snapshots: 0 };
  const subjects = await scorecardSubjects();
  const grants = await liveGrants(["CEO", "MANAGEMENT"] as HrOpsRole[]);
  const messages: Message[] = [];
  let snapshots = 0;
  for (const s of subjects) {
    try {
      const snap = await takeSnapshot(s, periodKey, now);
      if (!snap) continue;
      snapshots++;
      const label = periodLabel(periodKey);
      // Title and link only — never the score or rating (spec 2.4).
      messages.push({ userId: s.userId, kind: "INFO", ruleKey: "scorecard-ready", occurrence: periodKey, entityType: "HrScorecardSnapshot", entityId: snap.id, title: `Your HR scorecard for ${label} is ready`, link: LINK(snap.id), priority: "NORMAL" });
      const mgmt = new Set(holdersFor(grants, s.legalEntityId, ["CEO", "MANAGEMENT"]).map((h) => h.userId).filter((u) => u !== s.userId));
      for (const u of mgmt) messages.push({ userId: u, kind: "INFO", ruleKey: "scorecard-ready-mgmt", occurrence: periodKey, entityType: "HrScorecardSnapshot", entityId: snap.id, title: `HR scorecard for ${label} is ready: ${s.name}`, link: LINK(snap.id), priority: "NORMAL" });
    } catch (e) {
      console.error("[HR_OPS_SCORECARD] snapshot", s.employeeId, periodKey, e);
    }
  }
  return { messages, snapshots };
}

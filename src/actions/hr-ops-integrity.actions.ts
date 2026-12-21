"use server";

// ============================================================
// Integrity flags (spec 9): list what the viewer may see, the person
// concerned adds an explanation, management reviews (never the person
// concerned). Only a CONFIRMED flag can change a score, and only through a
// new scorecard revision. Flags are "Needs review", never accusations.
// Checks the "integrity" switch and record access on the server; every
// change is audited. All exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { canAdministerHrOps, companiesHolding, holdsAnywhere, integrityAccess, type IntegrityAccess } from "@/lib/hr-ops/access";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { FLAG_KIND_LABEL, MIN_REVIEW_NOTE, OUTCOME_LABEL, checkReview, type FlagKind, type FlagStatus } from "@/lib/hr-ops/integrity";
import type { Ref } from "@/lib/hr-ops/scorecard";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { enqueue, notifyNow } from "@/lib/hr-ops/server/engine-runner";
import { runIntegrityDaily, runIntegrityFast } from "@/lib/hr-ops/server/integrity-scan";
import { fullName } from "@/lib/hr-ops/server/people";
import { reviseForFlag } from "@/lib/hr-ops/server/scorecard-jobs";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("integrity"))) return no("Integrity checks are switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

export interface FlagView {
  id: string;
  kind: string;
  kindLabel: string;
  severity: string;
  title: string;
  detail: string;
  evidence: Ref[];
  status: FlagStatus;
  statusLabel: string;
  raisedAt: string;
  subjectName: string | null;
  subjectNote: string | null;
  subjectNoteAt: string | null;
  reviewedAt: string | null;
  outcomeNote: string | null;
  access: IntegrityAccess;
}

const STATUS_LABEL: Record<FlagStatus, string> = { OPEN: "Needs review", ...OUTCOME_LABEL };

/**
 * Flags the viewer may see: their own (by login or employee record — a flag
 * that changes their score is always visible to them, A3), and — for
 * management and auditors — their companies'. `flagId` shows that one flag
 * whatever its status (a link from a scorecard or a message, A5).
 */
export async function listIntegrityFlags(input?: { status?: "OPEN" | "CLOSED"; flagId?: string }): Promise<Result<FlagView[]>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const status = z.enum(["OPEN", "CLOSED"]).optional().safeParse(input?.status);
  const flagId = z.string().min(1).max(100).optional().safeParse(input?.flagId);
  if (!status.success || !flagId.success) return no("Invalid request.");
  const scope = companiesHolding(ctx.viewer, ["CEO", "MANAGEMENT", "AUDITOR"]);
  const where = {
    ...(flagId.data ? { id: flagId.data } : status.data === "OPEN" ? { status: "OPEN" as const } : status.data === "CLOSED" ? { status: { not: "OPEN" as const } } : {}),
    OR: [{ subjectUserId: ctx.userId }, ...(ctx.viewer.employeeId ? [{ subjectEmployeeId: ctx.viewer.employeeId }] : []), ...(scope === "all" ? [{}] : scope.length ? [{ legalEntityId: { in: scope } }] : [])],
  };
  const rows = await prisma.hrIntegrityFlag.findMany({ where, orderBy: { raisedAt: "desc" }, take: 300 });
  const emps = await prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.subjectEmployeeId).filter((x): x is string => !!x) } }, select: { id: true, firstName: true, lastName: true } });
  return ok(
    rows
      .map((r) => {
        const access = integrityAccess(ctx.viewer, { subjectUserId: r.subjectUserId, subjectEmployeeId: r.subjectEmployeeId, legalEntityId: r.legalEntityId });
        if (!access.canView) return null;
        const e = emps.find((x) => x.id === r.subjectEmployeeId);
        return {
          id: r.id, kind: r.kind, kindLabel: FLAG_KIND_LABEL[r.kind as FlagKind] ?? r.kind, severity: r.severity, title: r.title, detail: r.detail,
          evidence: (r.evidence as unknown as Ref[]) ?? [], status: r.status as FlagStatus, statusLabel: STATUS_LABEL[r.status as FlagStatus],
          raisedAt: r.raisedAt.toISOString(), subjectName: e ? fullName(e) : null, subjectNote: r.subjectNote, subjectNoteAt: r.subjectNoteAt?.toISOString() ?? null,
          reviewedAt: r.reviewedAt?.toISOString() ?? null, outcomeNote: r.outcomeNote, access,
        };
      })
      .filter((x): x is FlagView => !!x),
  );
}

const noteInput = z.object({ flagId: z.string().min(1), note: z.string().trim().min(5, "Add a few words.").max(2000) });

/** The person concerned explains (once). It goes beside the flag for the reviewer. */
export async function explainIntegrityFlag(input: z.input<typeof noteInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = noteInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const f = await prisma.hrIntegrityFlag.findUnique({ where: { id: p.data.flagId }, select: { id: true, subjectUserId: true, subjectEmployeeId: true, legalEntityId: true, subjectNote: true } });
  if (!f) return no("Flag not found.");
  if (!integrityAccess(ctx.viewer, f).isSubject) return no("Only the person concerned adds an explanation.");
  if (f.subjectNote) return no("You've already added your explanation.");
  try {
    await prisma.hrIntegrityFlag.update({ where: { id: f.id }, data: { subjectNote: p.data.note } });
    await writeHrOpsAudit({ entityType: "HrIntegrityFlag", entityId: f.id, action: "EXPLAINED_BY_SUBJECT", newValue: p.data.note, actorId: ctx.userId });
    revalidatePath("/hr-ops/integrity");
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrIntegrityFlag", entityId: f.id }));
  }
}

const reviewInput = z.object({ flagId: z.string().min(1), outcome: z.enum(["EXPLAINED", "CORRECTED", "CONFIRMED"]), note: z.string().trim().min(MIN_REVIEW_NOTE, `Record what was found, in at least ${MIN_REVIEW_NOTE} characters.`).max(2000) });

/** Management reviews a flag, once. CONFIRMED revises the scorecards that counted its records. */
export async function reviewIntegrityFlag(input: z.input<typeof reviewInput>): Promise<Result<{ revisedSnapshots: number }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = reviewInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const f = await prisma.hrIntegrityFlag.findUnique({ where: { id: p.data.flagId }, select: { id: true, kind: true, status: true, subjectUserId: true, subjectEmployeeId: true, legalEntityId: true, recordIds: true } });
  if (!f) return no("Flag not found.");
  // A3: never the person concerned — by login or by employee record (an HR Head who also holds Management can't review a flag that would revise their own scorecard).
  if (!integrityAccess(ctx.viewer, { subjectUserId: f.subjectUserId, subjectEmployeeId: f.subjectEmployeeId, legalEntityId: f.legalEntityId }).canReview) return no("Only management, other than the person concerned, reviews a flag.");
  const bad = checkReview({ status: f.status as FlagStatus, subjectUserId: f.subjectUserId }, { reviewerUserId: ctx.userId, outcome: p.data.outcome, note: p.data.note });
  if (bad) return no(bad);
  try {
    await prisma.hrIntegrityFlag.update({ where: { id: f.id }, data: { status: p.data.outcome, reviewedById: ctx.userId, outcomeNote: p.data.note } });
    await writeHrOpsAudit({ entityType: "HrIntegrityFlag", entityId: f.id, action: "REVIEWED", field: "status", oldValue: "OPEN", newValue: p.data.outcome, actorId: ctx.userId, reason: p.data.note });
    let revised: string[] = [];
    // Only a confirmed finding may change a score — and only when the scorecard switch is on.
    if (p.data.outcome === "CONFIRMED" && (await isHrOpsFlagOn("scorecard"))) {
      revised = await reviseForFlag({ id: f.id, kind: f.kind, recordIds: f.recordIds, subjectUserId: f.subjectUserId, subjectEmployeeId: f.subjectEmployeeId }, ctx.userId);
      for (const id of revised) await writeHrOpsAudit({ entityType: "HrScorecardSnapshot", entityId: id, action: "REVISED", actorId: ctx.userId, reason: `Integrity flag ${f.id} confirmed` });
    }
    if (f.subjectUserId) {
      await notifyNow([{ userId: f.subjectUserId, kind: "INFO", ruleKey: "integrity-reviewed", occurrence: f.id, entityType: "HrIntegrityFlag", entityId: f.id, title: `A flag on your records was reviewed: ${OUTCOME_LABEL[p.data.outcome]}`, link: `/hr-ops/integrity?flag=${f.id}`, priority: "NORMAL" }]);
    }
    revalidatePath("/hr-ops/integrity");
    revalidatePath("/hr-ops/scorecard");
    return ok({ revisedSnapshots: revised.length });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrIntegrityFlag", entityId: f.id }));
  }
}

/** Management: run the scans now (they also run on the schedule). */
export async function runIntegrityScanNow(): Promise<Result<{ raised: number }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management runs the scans.");
  try {
    const now = new Date();
    const fast = await runIntegrityFast(now);
    const daily = await runIntegrityDaily(now, true);
    await enqueue([...fast.messages, ...daily.messages], now);
    await writeHrOpsAudit({ entityType: "HrIntegrityFlag", entityId: "scan", action: "SCAN_RUN", newValue: { raised: fast.raised + daily.raised }, actorId: ctx.userId });
    revalidatePath("/hr-ops/integrity");
    return ok({ raised: fast.raised + daily.raised });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrIntegrityFlag", entityId: "scan" }));
  }
}

/** For the menu: does the viewer have anything to review or explain? */
export async function integrityBadge(): Promise<Result<{ toReview: number; toExplain: number; visible: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const scope = companiesHolding(ctx.viewer, ["CEO", "MANAGEMENT"]);
  const [toReview, toExplain] = await Promise.all([
    scope === "all" || scope.length ? prisma.hrIntegrityFlag.count({ where: { status: "OPEN", NOT: { subjectUserId: ctx.userId }, ...(scope === "all" ? {} : { legalEntityId: { in: scope } }) } }) : Promise.resolve(0),
    prisma.hrIntegrityFlag.count({ where: { status: "OPEN", subjectUserId: ctx.userId, subjectNote: null } }),
  ]);
  return ok({ toReview, toExplain, visible: holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT", "AUDITOR"]) || toExplain > 0 });
}

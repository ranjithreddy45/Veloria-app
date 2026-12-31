// ============================================================
// Integrity scans, server side (spec 9). Gather facts from the real tables,
// run the pure detectors (../integrity.ts), insert flags not seen before (the
// dedupe key is unique, so a repeat run creates nothing), and tell management
// — and the person concerned — through the outbox. Flags are neutral ("Needs
// review"); nothing here changes a score: only a management review marking a
// flag CONFIRMED can (and only through a new snapshot revision).
//
// Fast scan (every tick): duplicates, bulk updates, extensions, reopens,
// stalled recruitment. Daily scan (after 00:30 IST, for the day before):
// end-of-day mismatches, refused changes to closed records, undeclared links.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HR_DEFAULT_CALENDAR, istDayKey, istTime, shiftDayKey } from "../calendar";
import { ensureHrOpsGuards } from "../db-guards";
import type { EodSnapshot } from "../eod";
import {
  dropRepeatedBursts,
  newFlags,
  runIntegrityScan,
  type CandidateAction,
  type ChangeEvent,
  type DeclarationRow,
  type EodReportClaims,
  type HardMatch,
  type IntegrityFlag,
  type RefusedAttempt,
  type RequisitionActivity,
  type TaskExtensions,
  type TaskHistory,
  type TaskRow,
} from "../integrity";
import type { Ref } from "../scorecard";
import { loadUserCalendars } from "./calendars";
import type { Message } from "./engine-runner";
import { holdersFor, liveGrants } from "./recruitment";
import { loadIntegritySettings } from "./settings";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LINK = (id: string) => `/hr-ops/integrity?flag=${id}`;
const ACTIVE_REQ = ["APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING"] as const;
const DAILY_KEY = "integrity.dailyScannedDay";

const src = (s: string | null | undefined): "UI" | "API" | "SYSTEM" => (s === "SYSTEM" ? "SYSTEM" : s === "API" || s === "PUBLIC" ? "API" : "UI");

// ------------------------------------------------------------
// Facts
// ------------------------------------------------------------
async function fastFacts(now: Date) {
  const since = new Date(now.getTime() - 60 * DAY);
  const recent = new Date(now.getTime() - 6 * HOUR);
  const [tasks, taskEvents, auditEvents, stageEvents, completions, extensions, reopenEvents, reqs] = await Promise.all([
    prisma.hrTask.findMany({ where: { assignedAt: { gte: since } }, select: { id: true, code: true, title: true, legalEntityId: true, assigneeEmployeeId: true, assignedById: true, assignedAt: true, currentDueAt: true, status: true } }),
    prisma.hrTaskEvent.findMany({ where: { createdAt: { gte: recent }, kind: { not: "COMMENT" } }, select: { id: true, taskId: true, actorId: true, source: true, createdAt: true, task: { select: { legalEntityId: true } } } }),
    prisma.hrOpsAuditEvent.findMany({ where: { createdAt: { gte: recent }, action: { notIn: ["GUARD_REFUSED", "VIEWED"] }, entityType: { not: "HrTask" } }, select: { id: true, entityType: true, entityId: true, actorId: true, source: true, createdAt: true } }),
    prisma.recStageEvent.findMany({ where: { createdAt: { gte: recent } }, select: { id: true, candidateId: true, applicationId: true, actorId: true, source: true, createdAt: true } }),
    prisma.hrChecklistInstance.findMany({ where: { completedAt: { gte: recent } }, select: { id: true, title: true, legalEntityId: true, completedById: true, completedAt: true, status: true } }),
    prisma.hrTaskExtension.findMany({ where: { task: { assignedAt: { gte: new Date(now.getTime() - 180 * DAY) } } }, select: { id: true, taskId: true, status: true, task: { select: { code: true, legalEntityId: true, assigneeEmployeeId: true, assignee: { select: { userId: true } } } } } }),
    prisma.hrTaskEvent.findMany({ where: { kind: "STATUS", toStatus: "REOPENED", createdAt: { gte: new Date(now.getTime() - 180 * DAY) } }, select: { taskId: true } }),
    prisma.recRequisition.findMany({ where: { status: { in: [...ACTIVE_REQ] }, approvedAt: { not: null } }, select: { id: true, legalEntityId: true, ownerUserId: true, approvedAt: true, jobOpening: { select: { postingTitle: true } }, delayFlags: { where: { kind: "INACTIVE", resolvedAt: null }, select: { id: true } } } }),
  ]);

  const taskRows: TaskRow[] = tasks.map((t) => ({ ref: { type: "HrTask", id: t.id, label: t.code }, title: t.title, companyId: t.legalEntityId, assigneeEmployeeId: t.assigneeEmployeeId, assignedById: t.assignedById, assignedAt: t.assignedAt, currentDueAt: t.currentDueAt, cancelled: t.status === "CANCELLED" }));

  const changes: ChangeEvent[] = [
    ...taskEvents.map((e) => ({ ref: { type: "HrTaskEvent", id: e.id }, actorId: e.actorId, record: { type: "HrTask", id: e.taskId }, at: e.createdAt, source: src(e.source), companyId: e.task.legalEntityId })),
    ...auditEvents.map((e) => ({ ref: { type: "HrOpsAuditEvent", id: e.id }, actorId: e.actorId, record: { type: e.entityType, id: e.entityId }, at: e.createdAt, source: src(e.source) })),
    ...stageEvents.map((e) => ({ ref: { type: "RecStageEvent", id: e.id }, actorId: e.actorId, record: e.applicationId ? { type: "RecApplication", id: e.applicationId } : { type: "RecCandidate", id: e.candidateId }, at: e.createdAt, source: src(e.source) })),
    ...completions.map((c) => ({ ref: { type: "HrChecklistInstance", id: c.id }, actorId: c.completedById, record: { type: "HrChecklistInstance", id: c.id, label: c.title }, at: c.completedAt!, source: c.status === "AUTO_DONE" || !c.completedById ? ("SYSTEM" as const) : ("UI" as const), companyId: c.legalEntityId })),
  ];

  const extByTask = new Map<string, TaskExtensions>();
  for (const x of extensions) {
    const cur = extByTask.get(x.taskId) ?? { task: { type: "HrTask", id: x.taskId, label: x.task.code }, companyId: x.task.legalEntityId, assigneeEmployeeId: x.task.assigneeEmployeeId, assigneeUserId: x.task.assignee.userId, extensions: [] };
    cur.extensions.push({ ref: { type: "HrTaskExtension", id: x.id }, status: x.status as "PENDING" | "APPROVED" | "REJECTED" });
    extByTask.set(x.taskId, cur);
  }

  const reopened = Array.from(new Set(reopenEvents.map((e) => e.taskId)));
  const histories: TaskHistory[] = reopened.length
    ? (
        await prisma.hrTask.findMany({
          where: { id: { in: reopened } },
          select: { id: true, code: true, legalEntityId: true, assigneeEmployeeId: true, assignee: { select: { userId: true } }, events: { where: { kind: "STATUS" }, select: { id: true, toStatus: true, createdAt: true } } },
        })
      ).map((t) => ({ task: { type: "HrTask", id: t.id, label: t.code }, companyId: t.legalEntityId, assigneeEmployeeId: t.assigneeEmployeeId, assigneeUserId: t.assignee.userId, events: t.events.map((e) => ({ ref: { type: "HrTaskEvent", id: e.id }, toStatus: e.toStatus, at: e.createdAt })) }))
    : [];

  const lastEvents = reqs.length ? await prisma.recStageEvent.findMany({ where: { requisitionId: { in: reqs.map((r) => r.id) }, meaningful: true }, orderBy: { createdAt: "desc" }, distinct: ["requisitionId"], select: { id: true, requisitionId: true, createdAt: true } }) : [];
  const resumes = reqs.length ? await prisma.recRequisitionEvent.groupBy({ by: ["requisitionId"], where: { requisitionId: { in: reqs.map((r) => r.id) }, kind: "RESUMED" }, _max: { createdAt: true } }) : [];
  const cals = reqs.length ? await loadUserCalendars(reqs.map((r) => r.ownerUserId), new Date(now.getTime() - 30 * DAY), new Date(now.getTime() + DAY)) : new Map();
  const requisitions: RequisitionActivity[] = reqs.map((r) => {
    const ev = lastEvents.find((e) => e.requisitionId === r.id);
    const resumed = resumes.find((x) => x.requisitionId === r.id)?._max.createdAt ?? null;
    const candidates: { at: Date; ref: Ref | null }[] = [{ at: r.approvedAt!, ref: null }, ...(ev ? [{ at: ev.createdAt, ref: { type: "RecStageEvent", id: ev.id } }] : []), ...(resumed ? [{ at: resumed, ref: null }] : [])];
    const last = candidates.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    return {
      ref: { type: "RecRequisition", id: r.id, label: r.jobOpening.postingTitle },
      companyId: r.legalEntityId,
      ownerUserId: r.ownerUserId,
      running: true,
      lastActivityAt: last.at,
      lastActivity: last.ref,
      cal: cals.get(r.ownerUserId) ?? HR_DEFAULT_CALENDAR,
      openDelayFlags: r.delayFlags.map((f) => ({ type: "RecDelayFlag", id: f.id })),
    };
  });

  return { tasks: taskRows, changes, extensions: [...extByTask.values()], histories, requisitions };
}

async function dailyFacts(dayKey: string) {
  const start = istTime(dayKey, "00:00");
  const end = istTime(shiftDayKey(dayKey, 1), "00:00");
  const [reports, refused, matches] = await Promise.all([
    prisma.hrEodReport.findMany({ where: { dayKey }, select: { id: true, employeeId: true, legalEntityId: true, generated: true, employee: { select: { userId: true } } } }),
    prisma.hrOpsAuditEvent.findMany({ where: { action: "GUARD_REFUSED", createdAt: { gte: start, lt: end } }, select: { id: true, actorId: true, entityType: true, entityId: true, createdAt: true, reason: true } }),
    prisma.recConflict.findMany({ where: { source: "HARD_MATCH", status: { not: "DISMISSED" } }, select: { id: true, candidateId: true, userId: true, employeeId: true, status: true, detail: true } }),
  ]);

  // End-of-day claims against the CRM as it stands now.
  const eodReports: EodReportClaims[] = [];
  for (const r of reports) {
    const g = r.generated as unknown as EodSnapshot;
    const userId = r.employee.userId;
    const codes = (g.tasks?.completed ?? []).map((t) => t.code);
    const [claimedTasks, stillDone, interviews, offers] = await Promise.all([
      codes.length ? prisma.hrTask.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } }) : [],
      prisma.hrTask.findMany({ where: { assigneeEmployeeId: r.employeeId, status: "COMPLETED", completedAt: { gte: start, lt: end } }, select: { id: true, code: true } }),
      userId ? prisma.recInterview.findMany({ where: { status: "COMPLETED", scheduledAt: { gte: start, lt: end }, OR: [{ interviewerId: userId }, { createdById: userId }] }, select: { id: true } }) : [],
      userId ? prisma.recOffer.findMany({ where: { createdById: userId, createdAt: { gte: start, lt: end }, status: { not: "DRAFT" } }, select: { id: true } }) : [],
    ]);
    eodReports.push({
      report: { type: "HrEodReport", id: r.id, label: `Report ${dayKey}` },
      companyId: r.legalEntityId,
      employeeId: r.employeeId,
      userId,
      dayKey,
      claims: [
        { key: "tasks", label: "Tasks completed", claimed: claimedTasks.map((t) => ({ type: "HrTask", id: t.id, label: t.code })), actual: stillDone.map((t) => ({ type: "HrTask", id: t.id, label: t.code })) },
        { key: "interviews", label: "Interviews completed", claimedCount: g.recruitment?.interviewsCompleted ?? 0, actualCount: interviews.length, actualRefs: interviews.map((i) => ({ type: "RecInterview", id: i.id })) },
        { key: "offers", label: "Offers released", claimedCount: g.recruitment?.offersReleased ?? 0, actualCount: offers.length, actualRefs: offers.map((o) => ({ type: "RecOffer", id: o.id })) },
      ],
    });
  }

  const refusedAttempts: RefusedAttempt[] = refused.map((a) => ({ ref: { type: "HrOpsAuditEvent", id: a.id }, actorId: a.actorId, record: { type: a.entityType, id: a.entityId }, at: a.createdAt, message: a.reason ?? "" }));

  const candidateIds = Array.from(new Set(matches.map((m) => m.candidateId)));
  const userIds = Array.from(new Set(matches.map((m) => m.userId).filter((u): u is string => !!u)));
  const [decls, stage, scorecards, approvals] = candidateIds.length && userIds.length
    ? await Promise.all([
        prisma.recDeclaration.findMany({ where: { candidateId: { in: candidateIds }, declarerUserId: { in: userIds } }, select: { id: true, candidateId: true, declarerUserId: true, relationship: true, createdAt: true } }),
        prisma.recStageEvent.findMany({ where: { candidateId: { in: candidateIds }, actorId: { in: userIds } }, select: { id: true, candidateId: true, actorId: true, createdAt: true } }),
        prisma.recScorecard.findMany({ where: { candidateId: { in: candidateIds }, interviewerUserId: { in: userIds } }, select: { id: true, candidateId: true, interviewerUserId: true, createdAt: true } }),
        prisma.recApproval.findMany({ where: { candidateId: { in: candidateIds }, decidedById: { in: userIds } }, select: { id: true, candidateId: true, decidedById: true, decidedAt: true } }),
      ])
    : [[], [], [], []];
  const hardMatches: HardMatch[] = matches.map((m) => ({ ref: { type: "RecConflict", id: m.id }, candidateId: m.candidateId, userId: m.userId, employeeId: m.employeeId, status: m.status as HardMatch["status"], detail: m.detail }));
  const declarations: DeclarationRow[] = decls.map((d) => ({ ref: { type: "RecDeclaration", id: d.id }, candidateId: d.candidateId, declarerUserId: d.declarerUserId, relationship: d.relationship, at: d.createdAt }));
  const actions: CandidateAction[] = [
    ...stage.filter((s) => s.actorId).map((s) => ({ ref: { type: "RecStageEvent", id: s.id }, candidateId: s.candidateId, actorUserId: s.actorId!, at: s.createdAt })),
    ...scorecards.map((s) => ({ ref: { type: "RecScorecard", id: s.id }, candidateId: s.candidateId, actorUserId: s.interviewerUserId, at: s.createdAt })),
    ...approvals.filter((a) => a.decidedById && a.decidedAt).map((a) => ({ ref: { type: "RecApproval", id: a.id }, candidateId: a.candidateId, actorUserId: a.decidedById!, at: a.decidedAt! })),
  ];
  return { eodReports, refusedAttempts, links: { matches: hardMatches, declarations, actions } };
}

// ------------------------------------------------------------
// Insert and notify
// ------------------------------------------------------------
async function insertFlags(found: IntegrityFlag[]): Promise<{ id: string; flag: IntegrityFlag }[]> {
  if (!found.length) return [];
  const existing = new Set((await prisma.hrIntegrityFlag.findMany({ where: { dedupeKey: { in: found.map((f) => f.dedupeKey) } }, select: { dedupeKey: true } })).map((f) => f.dedupeKey));
  // D122: a burst already flagged under another first event is the same burst.
  const bulkActors = Array.from(new Set(found.filter((f) => f.kind === "BULK_UPDATE" && f.subjectUserId).map((f) => f.subjectUserId!)));
  const priorBursts = bulkActors.length
    ? await prisma.hrIntegrityFlag.findMany({ where: { kind: "BULK_UPDATE", subjectUserId: { in: bulkActors }, raisedAt: { gte: new Date(Date.now() - 2 * 86_400_000) } }, select: { subjectUserId: true, evidence: true, recordIds: true } })
    : [];
  const fresh = dropRepeatedBursts(newFlags(found, existing), priorBursts.map((p) => ({ subjectUserId: p.subjectUserId, evidence: (p.evidence as unknown as Ref[]) ?? [], recordIds: p.recordIds })));
  const made: { id: string; flag: IntegrityFlag }[] = [];
  for (const f of fresh) {
    try {
      const row = await prisma.hrIntegrityFlag.create({
        data: {
          dedupeKey: f.dedupeKey, kind: f.kind, severity: f.severity, subjectUserId: f.subjectUserId, subjectEmployeeId: f.subjectEmployeeId, legalEntityId: f.companyId,
          title: f.title, detail: f.detail, evidence: f.evidence as unknown as Prisma.InputJsonValue, recordIds: f.recordIds,
        },
        select: { id: true },
      });
      made.push({ id: row.id, flag: f });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e; // a parallel run made it
    }
  }
  return made;
}

/** HIGH: management at once; others: management's daily digest (LOW). The person concerned is told a flag needs review (D101). */
async function flagMessages(made: { id: string; flag: IntegrityFlag }[]): Promise<Message[]> {
  if (!made.length) return [];
  const grants = await liveGrants(["CEO", "MANAGEMENT"]);
  const out: Message[] = [];
  for (const { id, flag } of made) {
    const reviewers = (flag.companyId ? holdersFor(grants, flag.companyId, ["CEO", "MANAGEMENT"]) : grants.filter((g) => g.legalEntityId == null)).map((h) => h.userId);
    const base = { entityType: "HrIntegrityFlag", entityId: id, occurrence: "raised", link: LINK(id) };
    for (const u of new Set(reviewers)) {
      if (u === flag.subjectUserId) continue;
      out.push({ ...base, userId: u, kind: "APPROVAL", ruleKey: flag.severity === "HIGH" ? "integrity-high" : "integrity-digest", title: flag.title, priority: flag.severity === "HIGH" ? "HIGH" : "LOW" });
    }
    if (flag.subjectUserId) out.push({ ...base, userId: flag.subjectUserId, kind: "INFO", ruleKey: "integrity-subject", title: "A record of yours needs review — you can add an explanation", priority: "NORMAL" });
  }
  return out;
}

/** Every tick: the detectors that need no closed day. */
export async function runIntegrityFast(now: Date): Promise<{ messages: Message[]; raised: number }> {
  await ensureHrOpsGuards(prisma);
  const [facts, settings] = await Promise.all([fastFacts(now), loadIntegritySettings()]);
  const made = await insertFlags(runIntegrityScan(facts, now, settings));
  return { messages: await flagMessages(made), raised: made.length };
}

/** Once per IST day, after 00:30, for the day before (keys are stable once the day has closed). */
export async function runIntegrityDaily(now: Date, force = false): Promise<{ messages: Message[]; raised: number; day: string | null }> {
  const today = istDayKey(now);
  if (!force && now < istTime(today, "00:30")) return { messages: [], raised: 0, day: null };
  const day = shiftDayKey(today, -1);
  const done = await prisma.hrOpsSetting.findUnique({ where: { key: DAILY_KEY }, select: { value: true } });
  if (!force && done?.value === day) return { messages: [], raised: 0, day: null };
  await ensureHrOpsGuards(prisma);
  const [facts, settings] = await Promise.all([dailyFacts(day), loadIntegritySettings()]);
  const made = await insertFlags(runIntegrityScan(facts, now, settings));
  await prisma.hrOpsSetting.upsert({ where: { key: DAILY_KEY }, create: { key: DAILY_KEY, value: day }, update: { value: day } });
  return { messages: await flagMessages(made), raised: made.length, day };
}

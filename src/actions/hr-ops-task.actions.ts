"use server";

// ============================================================
// HR-ops tasks — server actions (docs/hr-ops/SPEC.md §3).
// Every action: signed in → module switched on → access checked on the
// server (lib/hr-ops/access) → transition checked (lib/hr-ops/task-machine)
// → guarded write → append-only event. Times that matter (acknowledged,
// submitted, completed, verified, cancelled) are stamped by the database.
// Notifications carry a title and a link only (spec 2.4).
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { storeIncomingFile, readFileValueAsDataUrl } from "@/lib/storage/data-url";
import { checkEvidence } from "@/lib/hr-ops/evidence";
import { canAssignTasks, grantCovers, holdsAnywhere, taskAccess, type HrOpsRole, type Scope, type Viewer } from "@/lib/hr-ops/access";
import { ASSIGNEE_CLOCK_STATUSES, HR_TASK_STATUSES, OPEN_STATUSES, allowedNextStatuses, checkTransition, isOpen, isOverdue, type HrTaskStatus } from "@/lib/hr-ops/task-machine";
import { likelyDuplicates } from "@/lib/hr-ops/duplicates";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, logConfidentialView, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { loadRules, notifyNow } from "@/lib/hr-ops/server/engine-runner";
import { loadEmployeeCalendars } from "@/lib/hr-ops/server/calendars";
import { HR_DEFAULT_CALENDAR } from "@/lib/hr-ops/calendar";
import { explanationPending } from "@/lib/hr-ops/engine";
import { dueWords, isDueToday, taskNextStep, type TaskStepAction } from "@/lib/hr-ops/task-next-step";
import { ensureTaskCategories, generalCategory } from "@/lib/hr-ops/server/task-categories";
import { isExplanationPending } from "@/lib/hr-ops/server/explanations";
import { mayVerifyTask, taskVerifiers, type HolderGrant } from "@/lib/hr-ops/task-verifier";
import { loadVerifyGrants } from "@/lib/hr-ops/server/task-verifiers";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

const PRIORITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
const TASK_PATHS = ["/hr-ops/tasks", "/hr-ops"];
const revalidate = (id?: string) => {
  for (const p of TASK_PATHS) revalidatePath(p);
  if (id) revalidatePath(`/hr-ops/tasks/${id}`);
};

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("tasks"))) return no("HR tasks are switched off. Management can turn them on in HR-ops settings.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const TASK_SCOPE_SELECT = {
  id: true, code: true, title: true, status: true, legalEntityId: true, departmentId: true, location: true,
  assigneeEmployeeId: true, assignedById: true, currentDueAt: true, evidenceRequired: true, categoryId: true,
  updatedAt: true, assignee: { select: { userId: true } },
} as const;

/**
 * The task, if the viewer may see it, with what they may do. Who verifies
 * comes from one rule (task-verifier.ts, D189): the Verifier covering the
 * task, else CEO/Management covering it — never the assignee.
 */
async function loadTaskFor(ctx: HrOpsContext, id: string) {
  const t = await prisma.hrTask.findUnique({ where: { id }, select: TASK_SCOPE_SELECT });
  if (!t) return null;
  const base = taskAccess(ctx.viewer, t);
  if (!base.canView) return null;
  const target = { ...t, assigneeUserId: t.assignee.userId };
  const verifiers = taskVerifiers(await loadVerifyGrants(), target);
  const isVerifier = mayVerifyTask(ctx.viewer, target, verifiers);
  const access = { ...base, actor: { ...base.actor, isVerifier }, canWork: base.canWork || isVerifier };
  return { t, access, verifiers };
}

/** Users holding a role that covers this scope (for notifications). */
async function usersHolding(roles: HrOpsRole[], scope: Scope): Promise<string[]> {
  const grants = await prisma.hrOpsRoleGrant.findMany({
    where: { role: { in: roles }, revokedAt: null, user: { isActive: true } },
    select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true },
  });
  return Array.from(new Set(grants.filter((g) => grantCovers({ ...g, role: g.role as HrOpsRole }, scope)).map((g) => g.userId)));
}

async function employeeUserId(employeeId: string): Promise<string | null> {
  const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { userId: true } });
  return e?.userId ?? null;
}

/**
 * Tell people about an event on a task — through the HR-ops outbox, so every
 * message is a stored, keyed record (spec 2.4): the in-app entry lands at
 * once, email follows the delivery rules. Title + link only.
 */
async function tell(userIds: (string | null | undefined)[], title: string, taskId: string, event = "event", link = `/hr-ops/tasks/${taskId}`) {
  const ids = Array.from(new Set(userIds.filter((x): x is string => !!x)));
  if (!ids.length) return;
  const occurrence = new Date().toISOString();
  await notifyNow(
    ids.map((userId) => ({ userId, kind: event === "assigned" ? "ASSIGNMENT" : "EVENT", ruleKey: event, occurrence, entityType: "HrTask", entityId: taskId, title, link, priority: "NORMAL" as const })),
  );
}

/**
 * Which of these tasks owe a reason for delay now — the batch form of
 * isExplanationPending() (lib/hr-ops/server/explanations.ts), with the same
 * rule, calendars, rules and exclusions, in a fixed number of queries.
 */
async function explanationsOwed(tasks: { id: string; status: string; currentDueAt: Date; assigneeEmployeeId: string }[], now: Date): Promise<Set<string>> {
  const late = tasks.filter((t) => now > t.currentDueAt && (ASSIGNEE_CLOCK_STATUSES as readonly string[]).includes(t.status));
  if (!late.length) return new Set();
  const ids = late.map((t) => t.id);
  const earliest = Math.min(...late.map((t) => t.currentDueAt.getTime()));
  const [given, withExclusions, rules, cals] = await Promise.all([
    prisma.hrDelayExplanation.findMany({ where: { taskId: { in: ids } }, select: { taskId: true, dueAtExplained: true } }),
    prisma.hrTask.findMany({ where: { id: { in: ids } }, select: { id: true, exclusions: { select: { startedAt: true, endedAt: true } } } }),
    loadRules(),
    loadEmployeeCalendars(late.map((t) => t.assigneeEmployeeId), new Date(earliest - 86_400_000), new Date(now.getTime() + 86_400_000)),
  ]);
  const givenFor = new Set(given.map((g) => `${g.taskId}|${g.dueAtExplained.getTime()}`));
  const exclusions = new Map(withExclusions.map((t) => [t.id, t.exclusions]));
  const out = new Set<string>();
  for (const t of late) {
    if (givenFor.has(`${t.id}|${t.currentDueAt.getTime()}`)) continue;
    const owed = explanationPending(
      { status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt },
      rules,
      { now, calendar: cals.get(t.assigneeEmployeeId) ?? HR_DEFAULT_CALENDAR, exclusions: exclusions.get(t.id) ?? [], explanationGiven: false },
    );
    if (owed) out.add(t.id);
  }
  return out;
}

async function nextCode(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('hr_task_code_seq') AS n`;
  return `HR-${String(Number(rows[0].n)).padStart(6, "0")}`;
}

// ------------------------------------------------------------
// Reads
// ------------------------------------------------------------
export interface HrTaskRow {
  id: string;
  code: string;
  title: string;
  status: HrTaskStatus;
  priority: (typeof PRIORITIES)[number];
  category: string;
  company: string;
  assigneeName: string;
  assigneeEmployeeId: string;
  assignedByName: string;
  originalDueAt: string;
  currentDueAt: string;
  extensionCount: number;
  overdue: boolean;
  latestUpdate: string | null;
  verificationStatus: string;
  completedAt: string | null;
  updatedAt: string;
  /** Assigned to the viewer. */
  isMine: boolean;
  /** "3 days late", "due today, 6:00 pm", "waiting to be checked" — worded on the server (no hydration drift). */
  dueWords: string;
  /** Deadline is today (India date), not yet late. */
  dueToday: boolean;
  /** The one thing this viewer may do on this row now (server-decided, re-checked by the action). */
  action: { kind: TaskStepAction; label: string; to: HrTaskStatus | null } | null;
  /** The viewer may check this submitted task (task-verifier.ts, D189). */
  mayCheck: boolean;
}

const fullName = (e: { firstName: string; lastName: string } | null | undefined) => (e ? `${e.firstName} ${e.lastName}`.trim() : "—");

const READ_ALL: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD", "VERIFIER", "AUDITOR"];
const LIST_LIMIT = 2000;

/**
 * The database filter for "tasks this viewer may see" — the same rule as
 * taskAccess(), so nothing is fetched only to be thrown away (and no visible
 * task can fall off the end of a capped list). taskAccess() still re-checks
 * every row.
 */
function visibleWhere(v: Viewer): Prisma.HrTaskWhereInput {
  const or: Prisma.HrTaskWhereInput[] = [{ assignedById: v.userId }];
  if (v.employeeId) or.push({ assigneeEmployeeId: v.employeeId });
  if (v.managedEmployeeIds.size) or.push({ assigneeEmployeeId: { in: [...v.managedEmployeeIds] } });
  for (const g of v.grants.filter((g) => READ_ALL.includes(g.role))) {
    if (g.legalEntityId == null && g.departmentId == null && g.location == null) return {}; // sees everything
    or.push({
      ...(g.legalEntityId ? { legalEntityId: g.legalEntityId } : {}),
      ...(g.departmentId ? { departmentId: g.departmentId } : {}),
      ...(g.location ? { location: g.location } : {}),
    });
  }
  return { OR: or };
}

/** Every task the viewer may see (access decided per row), soonest due first. */
export async function listHrTasks(filter?: { status?: string; mine?: boolean; q?: string }): Promise<Result<{ rows: HrTaskRow[]; canAssign: boolean; truncated: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const { viewer } = s.data;
  const where: Prisma.HrTaskWhereInput = { AND: [visibleWhere(viewer)] };
  if (filter?.status && (HR_TASK_STATUSES as readonly string[]).includes(filter.status)) where.status = filter.status as HrTaskStatus;
  if (filter?.mine) where.assigneeEmployeeId = viewer.employeeId ?? "__none__";
  if (filter?.q?.trim()) (where.AND as Prisma.HrTaskWhereInput[]).push({ OR: [{ title: { contains: filter.q.trim(), mode: "insensitive" } }, { code: { contains: filter.q.trim(), mode: "insensitive" } }] });
  const rows = await prisma.hrTask.findMany({
    where,
    orderBy: [{ currentDueAt: "asc" }],
    take: LIST_LIMIT + 1,
    include: {
      category: { select: { name: true, autoVerify: true } },
      legalEntity: { select: { name: true } },
      assignee: { select: { firstName: true, lastName: true, userId: true } },
      assignedBy: { select: { name: true } },
    },
  });
  const now = new Date();
  const truncated = rows.length > LIST_LIMIT;
  const visible = rows.slice(0, LIST_LIMIT).filter((t) => taskAccess(viewer, t).canView);

  // What this viewer may do on each open row — the same rules getHrTask() uses, batched.
  const open = visible.filter((t) => isOpen(t.status as HrTaskStatus));
  const openIds = open.map((t) => t.id);
  const [grants, owed, evidence, pendingExt] = await Promise.all([
    open.some((t) => t.status === "SUBMITTED") ? loadVerifyGrants() : Promise.resolve([] as HolderGrant[]),
    explanationsOwed(open, now),
    prisma.hrTaskAttachment.groupBy({ by: ["taskId"], where: { taskId: { in: openIds } }, _count: { _all: true } }),
    prisma.hrTaskExtension.findMany({ where: { taskId: { in: openIds }, status: "PENDING" }, select: { taskId: true, requestedById: true, requestedDueAt: true } }),
  ]);
  const evidenceCount = new Map(evidence.map((e) => [e.taskId, e._count._all]));
  const extFor = new Map(pendingExt.map((x) => [x.taskId, x]));
  const rowStep = (t: (typeof visible)[number]) => {
    if (!isOpen(t.status as HrTaskStatus)) return { action: null, mayCheck: false };
    const base = taskAccess(viewer, t);
    if (base.isAuditorOnly) return { action: null, mayCheck: false };
    const target = { ...t, assigneeUserId: t.assignee.userId };
    const isVerifier = t.status === "SUBMITTED" && mayVerifyTask(viewer, target, taskVerifiers(grants, target));
    const actor = { ...base.actor, isVerifier };
    const explanationDue = actor.isAssignee && owed.has(t.id);
    const count = evidenceCount.get(t.id) ?? 0;
    const ext = extFor.get(t.id);
    const s = taskNextStep({
      status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt, now,
      next: allowedNextStatuses(t.status as HrTaskStatus, actor, { evidenceRequired: t.evidenceRequired, evidenceCount: count, explanationPending: explanationDue }),
      isAssignee: actor.isAssignee, assigneeName: fullName(t.assignee), checkedBy: "VERIFIER",
      canDecideExtension: actor.isManagement && !!ext && ext.requestedById !== viewer.userId,
      pendingExtension: ext ? { requestedDueAt: ext.requestedDueAt, requestedBy: "", byViewer: ext.requestedById === viewer.userId } : null,
      explanationDue, evidenceRequired: t.evidenceRequired, evidenceCount: count, autoVerify: t.category.autoVerify,
      dependsOnText: t.dependsOnText,
    });
    return { action: s.action && s.label ? { kind: s.action, label: s.label, to: s.to } : null, mayCheck: isVerifier };
  };

  return ok({
    truncated,
    canAssign: holdsAnywhere(viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]),
    rows: visible.map((t) => ({
      id: t.id,
      code: t.code,
      title: t.title,
      status: t.status as HrTaskStatus,
      priority: t.priority,
      category: t.category.name,
      company: t.legalEntity.name,
      assigneeName: fullName(t.assignee),
      assigneeEmployeeId: t.assigneeEmployeeId,
      assignedByName: t.assignedBy.name ?? "—",
      originalDueAt: t.originalDueAt.toISOString(),
      currentDueAt: t.currentDueAt.toISOString(),
      extensionCount: t.extensionCount,
      overdue: isOverdue({ status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt }, now),
      latestUpdate: t.latestUpdate,
      verificationStatus: t.verificationStatus,
      completedAt: t.completedAt?.toISOString() ?? null,
      updatedAt: t.updatedAt.toISOString(),
      isMine: viewer.employeeId != null && viewer.employeeId === t.assigneeEmployeeId,
      dueWords: dueWords(t.status as HrTaskStatus, t.currentDueAt, now, t.completedAt),
      dueToday: isDueToday(t.status as HrTaskStatus, t.currentDueAt, now),
      ...rowStep(t),
    })),
  });
}

export async function getHrTask(id: string) {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const found = await loadTaskFor(ctx, id);
  if (!found) return no("Task not found, or you don't have access to it.");
  const t = await prisma.hrTask.findUniqueOrThrow({
    where: { id },
    include: {
      category: { select: { name: true, autoVerify: true } },
      legalEntity: { select: { name: true } },
      assignee: { select: { firstName: true, lastName: true, userId: true } },
      assignedBy: { select: { name: true } },
      events: { orderBy: { createdAt: "asc" } },
      attachments: { orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, uploadedById: true } },
      extensions: { orderBy: { createdAt: "asc" } },
      exclusions: { orderBy: { createdAt: "asc" } },
    },
  });
  const actorIds = Array.from(new Set([
    ...t.events.map((e) => e.actorId),
    ...t.extensions.flatMap((x) => [x.requestedById, x.decidedById]),
    ...t.attachments.map((a) => a.uploadedById),
    ...(await prisma.hrDelayExplanation.findMany({ where: { taskId: t.id }, select: { submittedById: true } })).map((x) => x.submittedById),
    t.verifiedById,
  ].filter((x): x is string => !!x)));
  const names = new Map((await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name ?? "—"]));
  const a = found.access;
  const pendingExtension = t.extensions.find((x) => x.status === "PENDING") ?? null;
  const now = new Date();
  const overdue = isOverdue({ status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt }, now);
  // Owed by the assignee; everyone else sees "waiting for the reason for delay" from the same rule.
  const explanationOwed = overdue ? await isExplanationPending(t.id, now) : false;
  const explanationDue = a.actor.isAssignee && explanationOwed;
  const explanations = await prisma.hrDelayExplanation.findMany({ where: { taskId: t.id }, orderBy: { createdAt: "asc" } });
  const next = a.isAuditorOnly ? [] : allowedNextStatuses(t.status as HrTaskStatus, a.actor, { evidenceRequired: t.evidenceRequired, evidenceCount: t.attachments.length, explanationPending: explanationDue });
  const decideExtension = a.actor.isManagement && !!pendingExtension && pendingExtension.requestedById !== ctx.userId;
  const verifiedBy = t.verifiedById ? names.get(t.verifiedById) ?? "—" : null;
  /** One sentence on what happens next and who it waits on (UX proposal 4.4), with the one action this viewer may take. */
  const nextStep = taskNextStep({
    status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt, now, next, isAssignee: a.actor.isAssignee, readOnly: a.isAuditorOnly,
    canDecideExtension: decideExtension, assigneeName: fullName(t.assignee), checkedBy: found.verifiers.by,
    submittedAt: t.submittedAt, completedAt: t.completedAt, verificationStatus: t.verificationStatus, verifiedBy,
    cancelledReason: t.cancelledReason, dependsOnText: t.dependsOnText, explanationDue: explanationOwed,
    evidenceRequired: t.evidenceRequired, evidenceCount: t.attachments.length, autoVerify: t.category.autoVerify,
    pendingExtension: pendingExtension ? { requestedDueAt: pendingExtension.requestedDueAt, requestedBy: names.get(pendingExtension.requestedById) ?? "Someone", byViewer: pendingExtension.requestedById === ctx.userId } : null,
  });
  return ok({
    id: t.id, code: t.code, title: t.title, description: t.description, status: t.status as HrTaskStatus, priority: t.priority,
    category: t.category.name, autoVerify: t.category.autoVerify, company: t.legalEntity.name, location: t.location,
    assigneeName: fullName(t.assignee), assigneeEmployeeId: t.assigneeEmployeeId, assignedByName: t.assignedBy.name ?? "—",
    assignedAt: t.assignedAt.toISOString(), originalDueAt: t.originalDueAt.toISOString(), currentDueAt: t.currentDueAt.toISOString(),
    extensionCount: t.extensionCount, estimatedMinutes: t.estimatedMinutes, latestUpdate: t.latestUpdate,
    evidenceRequired: t.evidenceRequired, dependsOnText: t.dependsOnText, delayReason: t.delayReason,
    acknowledgedAt: t.acknowledgedAt?.toISOString() ?? null, submittedAt: t.submittedAt?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null, verificationStatus: t.verificationStatus,
    verifiedBy, verifiedAt: t.verifiedAt?.toISOString() ?? null,
    managementComment: t.managementComment, cancelledReason: t.cancelledReason,
    overdue,
    nextStep,
    events: t.events.map((e) => ({ id: e.id, kind: e.kind, fromStatus: e.fromStatus, toStatus: e.toStatus, field: e.field, oldValue: e.oldValue, newValue: e.newValue, note: e.note, actor: e.actorId ? names.get(e.actorId) ?? "—" : "System", source: e.source, at: e.createdAt.toISOString() })),
    attachments: t.attachments.map((x) => ({ id: x.id, fileName: x.fileName, mimeType: x.mimeType, sizeBytes: x.sizeBytes, at: x.createdAt.toISOString(), by: names.get(x.uploadedById) ?? "—" })),
    extensions: t.extensions.map((x) => ({ id: x.id, requestedDueAt: x.requestedDueAt.toISOString(), reason: x.reason, status: x.status, requestedBy: names.get(x.requestedById) ?? "—", decidedBy: x.decidedById ? names.get(x.decidedById) ?? "—" : null, decidedAt: x.decidedAt?.toISOString() ?? null, decisionNote: x.decisionNote, dueAt: x.dueAt.toISOString(), at: x.createdAt.toISOString() })),
    // What this viewer may do — the server re-checks every one of these.
    can: {
      next,
      explain: explanationDue,
      update: a.actor.isAssignee && isOpen(t.status as HrTaskStatus),
      addEvidence: a.actor.isAssignee && isOpen(t.status as HrTaskStatus),
      // Not while a delay explanation is owed: its form asks for the new date instead (spec 4.2).
      requestExtension: a.actor.isAssignee && isOpen(t.status as HrTaskStatus) && t.status !== "SUBMITTED" && !pendingExtension && !explanationDue,
      decideExtension,
      reassign: a.actor.isManagement && isOpen(t.status as HrTaskStatus),
      comment: a.actor.isManagement || a.actor.isVerifier,
      readOnly: a.isAuditorOnly,
    },
    pendingExtensionId: pendingExtension?.id ?? null,
    /** Who checks it once submitted: a named Verifier, management while none is named (D189), or nobody yet. */
    checkedBy: found.verifiers.by,
    explanations: explanations.map((x) => ({
      id: x.id, dueAtExplained: x.dueAtExplained.toISOString(), whyNotCompleted: x.whyNotCompleted, completedSoFar: x.completedSoFar,
      whatIsPreventing: x.whatIsPreventing, responsibleOther: x.responsibleOther, actionsTaken: x.actionsTaken,
      proposedCompletion: x.proposedCompletion?.toISOString() ?? null, managementNeeded: x.managementNeeded,
      by: names.get(x.submittedById) ?? "—", at: x.createdAt.toISOString(),
    })),
  });
}

/** What the "new task" form needs: companies the viewer may assign in, categories, people. */
export async function getHrTaskFormOptions() {
  const s = await start();
  if (!s.success) return s;
  const { viewer } = s.data;
  // A task always needs a category: on first use, add the standard ones (never changes existing ones).
  await ensureTaskCategories();
  const [entities, categories, employees, departments] = await Promise.all([
    prisma.legalEntity.findMany({ where: { isActive: true }, orderBy: [{ order: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    prisma.hrTaskCategory.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, evidenceRequired: true } }),
    prisma.employee.findMany({
      where: { deletedAt: null, status: { notIn: ["EXITED"] } },
      orderBy: [{ firstName: "asc" }],
      select: { id: true, firstName: true, lastName: true, empCode: true, userId: true, legalEntityId: true, legalEntity: { select: { name: true } } },
    }),
    prisma.department.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const assignable = entities.filter((e) => canAssignTasks(viewer, { legalEntityId: e.id }));
  if (assignable.length === 0) return no("You can't assign HR tasks. Management grants this in HR-ops settings.");
  // People are listed only from companies the viewer may assign in (DECISIONS D28).
  const inScope = new Set(assignable.map((e) => e.id));
  return ok({
    entities: assignable,
    categories,
    departments,
    employees: employees.filter((e) => inScope.has(e.legalEntityId)).map((e) => ({ id: e.id, label: `${fullName(e)} · ${e.empCode}`, company: e.legalEntity.name, legalEntityId: e.legalEntityId, hasLogin: !!e.userId })),
  });
}

// ------------------------------------------------------------
// Create
// ------------------------------------------------------------
const CreateSchema = z.object({
  title: z.string().trim().min(3, "Give the task a title.").max(200),
  description: z.string().trim().max(5000).optional(),
  /** Empty: General. */
  categoryId: z.string().optional().nullable(),
  /** Empty: the person's own company. */
  legalEntityId: z.string().optional().nullable(),
  departmentId: z.string().optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  assigneeEmployeeId: z.string().min(1, "Pick who does it."),
  priority: z.enum(PRIORITIES),
  dueAt: z.string().min(1, "Set the deadline."),
  estimatedMinutes: z.number().int().min(1).max(60 * 24 * 30).optional().nullable(),
  evidenceRequired: z.boolean().optional(),
  dependsOnText: z.string().trim().max(300).optional().nullable(),
  /** Create anyway after seeing the likely-duplicate warning. */
  confirmDuplicate: z.boolean().optional(),
});
export type CreateHrTaskInput = z.input<typeof CreateSchema>;

export async function createHrTask(input: CreateHrTaskInput): Promise<Result<{ id: string; code: string; assigneeNotified: boolean } | { duplicates: { id: string; code: string; title: string }[] }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const parsed = CreateSchema.safeParse(input);
  if (!parsed.success) return no(parsed.error.issues[0]?.message ?? "Check the form.");
  const d = parsed.data;

  const dueAt = new Date(d.dueAt);
  if (Number.isNaN(dueAt.getTime())) return no("The deadline isn't a valid date and time.");
  if (dueAt.getTime() <= Date.now() + 5 * 60_000) return no("The deadline must be in the future.");
  const [category, assignee] = await Promise.all([
    d.categoryId
      ? prisma.hrTaskCategory.findFirst({ where: { id: d.categoryId, isActive: true }, select: { id: true, evidenceRequired: true } })
      : generalCategory(),
    prisma.employee.findFirst({ where: { id: d.assigneeEmployeeId, deletedAt: null, status: { notIn: ["EXITED"] } }, select: { id: true, userId: true, legalEntityId: true } }),
  ]);
  if (!category) return no(d.categoryId ? "That category no longer exists. Pick another." : "No task category is available. Add one in HR settings.");
  if (!assignee) return no("That person is not an active employee.");
  // The task belongs to the person's own company unless another was chosen.
  const legalEntityId = d.legalEntityId || assignee.legalEntityId;
  const scope = { legalEntityId, departmentId: d.departmentId ?? null, location: d.location ?? null };
  if (!canAssignTasks(ctx.viewer, scope)) return no("You can't assign HR tasks for this company.");
  if (!canAssignTasks(ctx.viewer, { legalEntityId: assignee.legalEntityId })) return no("You can't assign tasks to people in that person's company.");
  if (d.departmentId && !(await prisma.department.findFirst({ where: { id: d.departmentId, isActive: true }, select: { id: true } }))) return no("That department no longer exists.");

  if (!d.confirmDuplicate) {
    const open = await prisma.hrTask.findMany({
      where: { assigneeEmployeeId: assignee.id, status: { in: [...OPEN_STATUSES] } },
      select: { id: true, code: true, title: true, assigneeEmployeeId: true, assignedAt: true, currentDueAt: true },
    });
    const dups = likelyDuplicates({ assigneeEmployeeId: assignee.id, title: d.title, startAt: new Date(), dueAt }, open);
    if (dups.length) {
      // Show titles only of tasks the viewer may open.
      const scopes = await prisma.hrTask.findMany({ where: { id: { in: dups.map((x) => x.id) } }, select: TASK_SCOPE_SELECT });
      const canSee = new Set(scopes.filter((t) => taskAccess(ctx.viewer, t).canView).map((t) => t.id));
      return ok({ duplicates: dups.map((x) => (canSee.has(x.id) ? { id: x.id, code: x.code, title: x.title } : { id: x.id, code: "—", title: "A similar task you can't open" })) });
    }
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const code = await nextCode(tx);
      const task = await tx.hrTask.create({
        data: {
          code, title: d.title, description: d.description || null, categoryId: category.id, legalEntityId,
          departmentId: d.departmentId || null, location: d.location || null, assignedById: ctx.userId, assigneeEmployeeId: assignee.id,
          priority: d.priority, originalDueAt: dueAt, currentDueAt: dueAt, estimatedMinutes: d.estimatedMinutes ?? null,
          evidenceRequired: d.evidenceRequired ?? category.evidenceRequired, dependsOnText: d.dependsOnText || null,
        },
        select: { id: true, code: true },
      });
      await tx.hrTaskEvent.create({ data: { taskId: task.id, kind: "CREATED", toStatus: "ASSIGNED", actorId: ctx.userId, note: d.confirmDuplicate ? "Created after a likely-duplicate warning" : null } });
      return task;
    });
    await tell([assignee.userId], `New task assigned: ${created.code}`, created.id, "assigned");
    revalidate(created.id);
    return ok({ id: created.id, code: created.code, assigneeNotified: !!assignee.userId });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: "new" }));
  }
}

// ------------------------------------------------------------
// Status changes
// ------------------------------------------------------------
export async function changeHrTaskStatus(id: string, input: { to: string; note?: string; expectedStatus?: string }): Promise<Result<{ status: HrTaskStatus }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const found = await loadTaskFor(ctx, id);
  if (!found) return no("Task not found, or you don't have access to it.");
  const { t, access, verifiers } = found;
  if (access.isAuditorOnly) return no("Auditors can read tasks but not change them.");
  if (!(HR_TASK_STATUSES as readonly string[]).includes(input.to)) return no("Unknown status.");
  const from = t.status as HrTaskStatus;
  if (input.expectedStatus && input.expectedStatus !== from) return no("This task changed since you opened it — refresh to see where it is now.");
  const to = input.to as HrTaskStatus;
  const evidenceCount = await prisma.hrTaskAttachment.count({ where: { taskId: id } });
  const note = input.note?.trim() || null;
  if (note && note.length > 2000) return no("Keep the note under 2,000 characters.");
  // An overdue task whose delay explanation is due: no other status change by the assignee until it is given (spec 4.2).
  const explanationDue = access.actor.isAssignee ? await isExplanationPending(id) : false;
  const check = checkTransition({ from, to, actor: access.actor, note, evidenceRequired: t.evidenceRequired, evidenceCount, explanationPending: explanationDue });
  if (!check.ok) return no(check.error);

  const now = new Date(); // replaced by the database clock in the guard trigger
  const eff = check.effect;
  const data: Prisma.HrTaskUpdateManyMutationInput = { status: eff.status };
  if (eff.verificationStatus) data.verificationStatus = eff.verificationStatus;
  for (const col of eff.stamp ?? []) (data as Record<string, unknown>)[col] = now;
  for (const col of eff.clear ?? []) (data as Record<string, unknown>)[col] = null;
  if (eff.noteField && note) (data as Record<string, unknown>)[eff.noteField] = note;
  if (to === "COMPLETED" || (from === "SUBMITTED" && to === "REOPENED")) data.verifiedById = ctx.userId;
  if (to === "AWAITING_INFO" || to === "BLOCKED") data.dependsOnText = note;
  if (note && (to === "AWAITING_INFO" || to === "BLOCKED")) data.latestUpdate = note;

  try {
    const done = await prisma.$transaction(async (tx) => {
      const upd = await tx.hrTask.updateMany({ where: { id, status: from }, data });
      if (upd.count === 0) return false;
      await tx.hrTaskEvent.create({ data: { taskId: id, kind: "STATUS", fromStatus: from, toStatus: to, note, actorId: ctx.userId } });
      return true;
    });
    if (!done) return no("This task changed since you opened it — refresh to see where it is now.");
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: id }));
  }

  let final: HrTaskStatus = to;
  // Auto-verify: low-risk categories complete themselves on submission (management controls the list).
  if (to === "SUBMITTED") {
    const cat = await prisma.hrTaskCategory.findUnique({ where: { id: t.categoryId }, select: { autoVerify: true } });
    if (cat?.autoVerify) {
      const sys = checkTransition({ from: "SUBMITTED", to: "COMPLETED", actor: { isAssignee: false, isAssigner: false, isManagement: false, isVerifier: false, isSystem: true }, evidenceRequired: false, evidenceCount });
      if (sys.ok) {
        try {
          const auto = await prisma.$transaction(async (tx) => {
            const upd = await tx.hrTask.updateMany({ where: { id, status: "SUBMITTED" }, data: { status: "COMPLETED", verificationStatus: "AUTO_VERIFIED", completedAt: new Date(), verifiedAt: new Date() } });
            if (upd.count) await tx.hrTaskEvent.create({ data: { taskId: id, kind: "STATUS", fromStatus: "SUBMITTED", toStatus: "COMPLETED", note: "Auto-verified (low-risk category)", source: "SYSTEM" } });
            return upd.count > 0;
          });
          if (auto) final = "COMPLETED";
        } catch (e) {
          // The submission itself is saved; it now waits for the verifier instead.
          console.error("[HR_OPS] auto-verify", id, e);
        }
      }
    }
  }

  // Who needs to know.
  const assigneeUser = await employeeUserId(t.assigneeEmployeeId);
  if (final === "SUBMITTED") {
    // Whoever may verify it (D189): the Verifier, else management covering the task. Never the assignee.
    // Title kept as is: the integration test and the approval inbox look for "Task waiting for verification".
    await tell(verifiers.userIds.filter((u) => u !== assigneeUser), `Task waiting for verification: ${t.code}`, id);
  } else if (final === "REOPENED" || final === "CANCELLED" || final === "COMPLETED") {
    const title =
      final === "REOPENED" ? (from === "SUBMITTED" ? `Sent back with a note: ${t.code}` : `Task reopened: ${t.code}`)
      : final === "CANCELLED" ? `Task cancelled: ${t.code}`
      : to === "COMPLETED" ? `Checked and done: ${t.code}` : `Marked done: ${t.code}`;
    if (assigneeUser !== ctx.userId) await tell([assigneeUser], title, id);
  }
  revalidate(id);
  return ok({ status: final });
}

// ------------------------------------------------------------
// Progress update, evidence, comments
// ------------------------------------------------------------
export async function postHrTaskUpdate(id: string, text: string): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const found = await loadTaskFor(ctx, id);
  if (!found) return no("Task not found, or you don't have access to it.");
  if (!found.access.actor.isAssignee) return no("Only the person doing the task posts progress updates.");
  if (!isOpen(found.t.status as HrTaskStatus)) return no("This task is closed.");
  const note = text.trim();
  if (note.length < 3) return no("Write the update.");
  if (note.length > 2000) return no("Keep the update under 2,000 characters.");
  try {
    await prisma.$transaction([
      prisma.hrTask.update({ where: { id }, data: { latestUpdate: note } }),
      prisma.hrTaskEvent.create({ data: { taskId: id, kind: "UPDATE", note, actorId: ctx.userId } }),
    ]);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: id }));
  }
  revalidate(id);
  return ok({ id });
}

export async function addHrTaskComment(id: string, text: string): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const found = await loadTaskFor(ctx, id);
  if (!found) return no("Task not found, or you don't have access to it.");
  if (!found.access.actor.isManagement && !found.access.actor.isVerifier) return no("Only management or the checker can add a note here.");
  if (found.t.status === "CANCELLED") return no("A cancelled task can't be commented on.");
  const note = text.trim();
  if (note.length < 2 || note.length > 2000) return no("Write a comment (up to 2,000 characters).");
  try {
    await prisma.$transaction([
      prisma.hrTask.update({ where: { id }, data: { managementComment: note } }),
      prisma.hrTaskEvent.create({ data: { taskId: id, kind: "COMMENT", note, actorId: ctx.userId } }),
    ]);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: id }));
  }
  await tell([await employeeUserId(found.t.assigneeEmployeeId)], `New note on ${found.t.code}`, id);
  revalidate(id);
  return ok({ id });
}

export async function addHrTaskEvidence(id: string, files: unknown): Promise<Result<{ added: number }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const found = await loadTaskFor(ctx, id);
  if (!found) return no("Task not found, or you don't have access to it.");
  if (!found.access.actor.isAssignee) return no("Only the person doing the task attaches evidence.");
  if (!isOpen(found.t.status as HrTaskStatus) || found.t.status === "SUBMITTED") return no("Evidence can be added while the task is in progress.");
  // Judged by the bytes, not the browser's claim: only real JPG/PNG/WEBP/PDF (lib/hr-ops/evidence).
  const checked = checkEvidence(files);
  if (!checked.ok) return no(checked.error);
  const list = checked.files;
  try {
    const stored = await Promise.all(list.map((f) => storeIncomingFile(f.data, { prefix: "hr-ops/evidence", ownerType: "HrTask", ownerId: id, createdById: ctx.userId })));
    await prisma.$transaction([
      ...list.map((f, i) =>
        prisma.hrTaskAttachment.create({ data: { taskId: id, fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, data: stored[i], uploadedById: ctx.userId } }),
      ),
      prisma.hrTaskEvent.create({ data: { taskId: id, kind: "EVIDENCE", note: list.map((f) => f.fileName).join(", ").slice(0, 1000), actorId: ctx.userId } }),
    ]);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: id }));
  }
  revalidate(id);
  return ok({ added: list.length });
}

export async function getHrTaskAttachment(attachmentId: string): Promise<Result<{ fileName: string; mimeType: string; data: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const att = await prisma.hrTaskAttachment.findUnique({ where: { id: attachmentId }, select: { taskId: true, fileName: true, mimeType: true, data: true } });
  if (!att) return no("File not found.");
  const found = await loadTaskFor(ctx, att.taskId);
  if (!found) return no("File not found, or you don't have access to it.");
  await logConfidentialView(ctx.userId, "HrTaskAttachment", [attachmentId], "opened");
  return ok({ fileName: att.fileName, mimeType: att.mimeType, data: await readFileValueAsDataUrl(att.data) });
}

// ------------------------------------------------------------
// Deadlines: requests and decisions (spec 3.3)
// ------------------------------------------------------------
async function approvalDueHours(): Promise<number> {
  const row = await prisma.hrOpsSetting.findUnique({ where: { key: "approval.dueHours" }, select: { value: true } });
  const n = typeof row?.value === "number" ? row.value : Number((row?.value as { hours?: number } | null)?.hours);
  return Number.isFinite(n) && n > 0 ? n : 24;
}

export async function requestHrTaskExtension(id: string, input: { newDueAt: string; reason: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const found = await loadTaskFor(ctx, id);
  if (!found) return no("Task not found, or you don't have access to it.");
  const { t, access } = found;
  if (!access.actor.isAssignee) return no("Only the person doing the task can ask for more time.");
  if (!isOpen(t.status as HrTaskStatus) || t.status === "SUBMITTED") return no("This task can't be extended now.");
  // An overdue task's delay must be explained first; the explanation form asks for the new date (spec 4.2).
  if (await isExplanationPending(id)) return no("Give the reason for delay first — that form also asks when it will be done.");
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 10) return no("Explain why more time is needed (at least a sentence).");
  const newDue = new Date(input.newDueAt);
  if (Number.isNaN(newDue.getTime())) return no("Pick a valid new deadline.");
  if (newDue.getTime() <= t.currentDueAt.getTime()) return no("The new deadline must be later than the current one.");
  if (newDue.getTime() <= Date.now()) return no("The new deadline must be in the future.");
  const pending = await prisma.hrTaskExtension.count({ where: { taskId: id, status: "PENDING" } });
  if (pending) return no("You've already asked for more time. It's waiting for a decision.");
  const dueAt = new Date(Date.now() + (await approvalDueHours()) * 3_600_000);
  try {
    const ext = await prisma.$transaction(async (tx) => {
      const x = await tx.hrTaskExtension.create({ data: { taskId: id, requestedById: ctx.userId, requestedDueAt: newDue, reason, dueAt }, select: { id: true } });
      await tx.hrTaskEvent.create({ data: { taskId: id, kind: "EXTENSION_REQUESTED", field: "currentDueAt", oldValue: t.currentDueAt.toISOString(), newValue: newDue.toISOString(), note: reason, actorId: ctx.userId } });
      return x;
    });
    const mgmt = (await usersHolding(["MANAGEMENT", "CEO"], t)).filter((u) => u !== ctx.userId);
    await tell(mgmt, `Asked for more time: ${t.code}`, id);
    revalidate(id);
    return ok({ id: ext.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: id }));
  }
}

export async function decideHrTaskExtension(extensionId: string, input: { approve: boolean; note?: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const ext = await prisma.hrTaskExtension.findUnique({ where: { id: extensionId }, select: { id: true, taskId: true, status: true, requestedDueAt: true, requestedById: true } });
  if (!ext) return no("Request not found.");
  const found = await loadTaskFor(ctx, ext.taskId);
  if (!found) return no("Request not found, or you don't have access to it.");
  const { t, access } = found;
  if (!access.actor.isManagement) return no("Only management decides on more time.");
  if (ext.requestedById === ctx.userId) return no("You can't decide your own request.");
  if (ext.status !== "PENDING") return no("This request was already decided.");
  const note = input.note?.trim() || null;
  if (!input.approve && (!note || note.length < 3)) return no("Give the reason for rejecting.");
  try {
    const done = await prisma.$transaction(async (tx) => {
      const upd = await tx.hrTaskExtension.updateMany({ where: { id: ext.id, status: "PENDING" }, data: { status: input.approve ? "APPROVED" : "REJECTED", decidedById: ctx.userId, decisionNote: note, decidedAt: new Date() } });
      if (upd.count === 0) return false;
      if (input.approve) {
        const moved = await tx.hrTask.updateMany({
          where: { id: t.id, currentDueAt: t.currentDueAt, status: { in: [...OPEN_STATUSES] } },
          data: { currentDueAt: ext.requestedDueAt, extensionCount: { increment: 1 } },
        });
        if (moved.count === 0) throw new Error("TASK_MOVED");
      }
      await tx.hrTaskEvent.create({
        data: { taskId: t.id, kind: "EXTENSION_DECIDED", field: "currentDueAt", oldValue: t.currentDueAt.toISOString(), newValue: input.approve ? ext.requestedDueAt.toISOString() : t.currentDueAt.toISOString(), note: `${input.approve ? "Approved" : "Rejected"}${note ? ` — ${note}` : ""}`, actorId: ctx.userId },
      });
      return true;
    });
    if (!done) return no("This request was already decided.");
  } catch (e) {
    if (e instanceof Error && e.message === "TASK_MOVED") return no("The task changed meanwhile — refresh and decide again.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTaskExtension", entityId: ext.id }));
  }
  await tell([ext.requestedById], `${input.approve ? "More time given" : "More time not given"}: ${t.code}`, t.id);
  revalidate(t.id);
  return ok({ id: ext.id });
}

// ------------------------------------------------------------
// Reassign (management) — the history is kept.
// ------------------------------------------------------------
export async function reassignHrTask(id: string, input: { assigneeEmployeeId: string; reason: string }): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const found = await loadTaskFor(ctx, id);
  if (!found) return no("Task not found, or you don't have access to it.");
  const { t, access } = found;
  if (!access.actor.isManagement) return no("Only management reassigns tasks.");
  if (!isOpen(t.status as HrTaskStatus)) return no("Only an open task can be reassigned.");
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 3) return no("Give the reason for reassigning.");
  if (input.assigneeEmployeeId === t.assigneeEmployeeId) return no("That person already has the task.");
  const next = await prisma.employee.findFirst({ where: { id: input.assigneeEmployeeId, deletedAt: null, status: { notIn: ["EXITED"] } }, select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true } });
  if (!next) return no("That person is not an active employee.");
  if (!canAssignTasks(ctx.viewer, { legalEntityId: next.legalEntityId })) return no("You can't assign tasks to people in that person's company.");
  const prev = await prisma.employee.findUnique({ where: { id: t.assigneeEmployeeId }, select: { firstName: true, lastName: true, userId: true } });
  try {
    const done = await prisma.$transaction(async (tx) => {
      const upd = await tx.hrTask.updateMany({ where: { id, assigneeEmployeeId: t.assigneeEmployeeId, status: t.status }, data: { assigneeEmployeeId: next.id } });
      if (upd.count === 0) return false;
      await tx.hrTaskEvent.create({ data: { taskId: id, kind: "REASSIGNED", field: "assignee", oldValue: fullName(prev), newValue: fullName(next), note: reason, actorId: ctx.userId } });
      return true;
    });
    if (!done) return no("This task changed since you opened it — refresh to see where it is now.");
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: id }));
  }
  await tell([next.userId], `Task reassigned to you: ${t.code}`, id, "assigned");
  // The previous assignee may no longer open the task, so the link goes to their task list.
  await tell([prev?.userId], `Task reassigned to someone else: ${t.code}`, id, "event", "/hr-ops/tasks");
  revalidate(id);
  return ok({ id });
}

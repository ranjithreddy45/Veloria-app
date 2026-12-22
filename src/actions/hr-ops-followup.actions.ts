"use server";

// ============================================================
// HR-ops follow-up (spec §4): the delay explanation, the approval centre,
// people's own message preferences, My Work, and — for management — the
// reminder rules, calendar membership and the delivery log. Every action
// checks access on the server.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { canAdministerHrOps, grantCovers, taskAccess, type HrOpsRole } from "@/lib/hr-ops/access";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { isOverdue, OPEN_STATUSES, type HrTaskStatus } from "@/lib/hr-ops/task-machine";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { loadRules, notifyNow } from "@/lib/hr-ops/server/engine-runner";
import { requestHrTaskExtension } from "./hr-ops-task.actions";
import { Prisma } from "@prisma/client";
import { dayLengthMinutes, ruleMinutes, type RuleUnit } from "@/lib/hr-ops/engine";
import { HR_DEFAULT_CALENDAR } from "@/lib/hr-ops/calendar";
import { isExplanationPending } from "@/lib/hr-ops/server/explanations";
import { mayVerifyTask, taskVerifiers } from "@/lib/hr-ops/task-verifier";
import { loadVerifyGrants } from "@/lib/hr-ops/server/task-verifiers";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("tasks"))) return no("HR tasks are switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

async function admin(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management can change HR-ops settings.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

// ------------------------------------------------------------
// Delay explanation (spec 4.2)
// ------------------------------------------------------------
const ExplainSchema = z.object({
  whyNotCompleted: z.string().trim().min(5, "Say why it wasn't completed.").max(2000),
  completedSoFar: z.string().trim().min(2, "Say what has been done so far.").max(2000),
  whatIsPreventing: z.string().trim().min(2, "Say what is preventing completion.").max(2000),
  responsibleOther: z.string().trim().max(500).optional().nullable(),
  actionsTaken: z.string().trim().min(2, "Say what you've done to resolve it.").max(2000),
  proposedCompletion: z.string().optional().nullable(),
  managementNeeded: z.boolean(),
});

export async function submitDelayExplanation(taskId: string, input: z.input<typeof ExplainSchema>): Promise<Result<{ extensionRequested: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const t = await prisma.hrTask.findUnique({
    where: { id: taskId },
    select: { id: true, code: true, status: true, legalEntityId: true, departmentId: true, location: true, assigneeEmployeeId: true, assignedById: true, currentDueAt: true },
  });
  if (!t || !taskAccess(ctx.viewer, t).canView) return no("Task not found, or you don't have access to it.");
  if (!taskAccess(ctx.viewer, t).actor.isAssignee) return no("Only the person doing the task explains its delay.");
  if (!isOverdue({ status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt }, new Date())) return no("This task isn't overdue.");
  const p = ExplainSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Answer every question.");
  const d = p.data;
  const proposed = d.proposedCompletion ? new Date(d.proposedCompletion) : null;
  if (proposed && (Number.isNaN(proposed.getTime()) || proposed <= new Date())) return no("The new completion date must be in the future.");
  if (await prisma.hrDelayExplanation.count({ where: { taskId, dueAtExplained: t.currentDueAt } })) return no("You've already explained the delay for this deadline.");
  try {
    await prisma.$transaction([
      prisma.hrDelayExplanation.create({
        data: {
          taskId, dueAtExplained: t.currentDueAt, whyNotCompleted: d.whyNotCompleted, completedSoFar: d.completedSoFar,
          whatIsPreventing: d.whatIsPreventing, responsibleOther: d.responsibleOther || null, actionsTaken: d.actionsTaken,
          proposedCompletion: proposed, managementNeeded: d.managementNeeded, submittedById: ctx.userId,
        },
      }),
      prisma.hrTask.update({ where: { id: taskId }, data: { delayReason: d.whyNotCompleted } }),
      prisma.hrTaskEvent.create({ data: { taskId, kind: "UPDATE", field: "delayReason", note: `Delay explained: ${d.whyNotCompleted}`, actorId: ctx.userId } }),
    ]);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return no("You've already explained the delay for this deadline.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrTask", entityId: taskId }));
  }
  // A new date is a request, never a deadline change (spec 4.2).
  let extensionRequested = false;
  if (proposed && proposed > t.currentDueAt) {
    const pending = await prisma.hrTaskExtension.count({ where: { taskId, status: "PENDING" } });
    if (!pending) {
      const r = await requestHrTaskExtension(taskId, { newDueAt: proposed.toISOString(), reason: `From the delay explanation: ${d.whyNotCompleted}`.slice(0, 2000) });
      extensionRequested = r.success;
    }
  }
  if (d.managementNeeded) {
    const grants = await prisma.hrOpsRoleGrant.findMany({ where: { role: { in: ["MANAGEMENT", "CEO"] }, revokedAt: null, user: { isActive: true } }, select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true } });
    const mgmt = Array.from(new Set(grants.filter((g) => grantCovers({ ...g, role: g.role as HrOpsRole }, t)).map((g) => g.userId)));
    await notifyNow(mgmt.map((userId) => ({ userId, kind: "EXPLANATION", ruleKey: "management-needed", occurrence: t.currentDueAt.toISOString(), entityType: "HrTask", entityId: taskId, title: `${t.code}: management help requested`, link: `/hr-ops/tasks/${taskId}`, priority: "HIGH" as const })));
  }
  revalidatePath(`/hr-ops/tasks/${taskId}`);
  revalidatePath("/hr-ops/approvals");
  return ok({ extensionRequested });
}

// ------------------------------------------------------------
// Approval centre (spec 4.3) — everything waiting for this person's decision
// ------------------------------------------------------------
export async function getApprovalCentre() {
  const s = await start();
  if (!s.success) return s;
  const { viewer, userId } = s.data;
  const now = Date.now();
  const approvalHours = Number((await prisma.hrOpsSetting.findUnique({ where: { key: "approval.dueHours" } }))?.value ?? 24) || 24;
  const [extensions, submitted, leaveMine, verifyGrants] = await Promise.all([
    prisma.hrTaskExtension.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "asc" },
      select: { id: true, dueAt: true, createdAt: true, requestedDueAt: true, requestedById: true, task: { select: { id: true, code: true, title: true, legalEntityId: true, departmentId: true, location: true, assigneeEmployeeId: true, assignedById: true, currentDueAt: true } } },
    }),
    prisma.hrTask.findMany({
      where: { status: "SUBMITTED" },
      orderBy: { submittedAt: "asc" },
      select: { id: true, code: true, title: true, legalEntityId: true, departmentId: true, location: true, assigneeEmployeeId: true, assignedById: true, submittedAt: true, assignee: { select: { userId: true } } },
    }),
    viewer.employeeId ? prisma.leaveRequest.count({ where: { approverId: viewer.employeeId, status: "PENDING" } }) : Promise.resolve(0),
    loadVerifyGrants(),
  ]);
  // The Verifier, else management covering the task while no Verifier is named (D189) — the rule the status action applies.
  const mayVerify = (t: (typeof submitted)[number]) => {
    const target = { ...t, assigneeUserId: t.assignee.userId };
    return mayVerifyTask(viewer, target, taskVerifiers(verifyGrants, target));
  };
  const items = [
    ...extensions
      .filter((x) => x.requestedById !== userId && taskAccess(viewer, x.task).actor.isManagement)
      .map((x) => ({ kind: "Deadline request" as const, id: x.id, taskId: x.task.id, code: x.task.code, title: x.task.title, waitingSince: x.createdAt.toISOString(), dueAt: x.dueAt.toISOString(), detail: `New deadline asked: ${x.requestedDueAt.toISOString()}`, overdue: x.dueAt.getTime() < now })),
    ...submitted
      .filter(mayVerify)
      .map((t) => {
        const since = t.submittedAt ?? new Date();
        const due = new Date(since.getTime() + approvalHours * 3_600_000);
        return { kind: "Verification" as const, id: t.id, taskId: t.id, code: t.code, title: t.title, waitingSince: since.toISOString(), dueAt: due.toISOString(), detail: "Submitted for verification", overdue: due.getTime() < now };
      }),
  ].sort((a, b) => a.waitingSince.localeCompare(b.waitingSince));
  return ok({ items, elsewhere: { leaveApprovals: leaveMine } });
}

// ------------------------------------------------------------
// My open HR tasks (for My Work) and my message preferences
// ------------------------------------------------------------
export async function listMyOpenHrTasks() {
  const ctx = await getHrOpsContext();
  if (!ctx || !ctx.viewer.employeeId || !(await isHrOpsFlagOn("tasks"))) return [];
  const rows = await prisma.hrTask.findMany({
    where: { assigneeEmployeeId: ctx.viewer.employeeId, status: { in: [...OPEN_STATUSES] } },
    orderBy: { currentDueAt: "asc" },
    take: 50,
    select: { id: true, code: true, title: true, status: true, priority: true, currentDueAt: true },
  });
  const now = new Date();
  return Promise.all(
    rows.map(async (r) => {
      const overdue = isOverdue({ status: r.status as HrTaskStatus, currentDueAt: r.currentDueAt }, now);
      // The persistent prompt (spec 4.2) follows the person into My Work, not just the task page.
      return { ...r, currentDueAt: r.currentDueAt.toISOString(), overdue, explanationDue: overdue ? await isExplanationPending(r.id, now) : false };
    }),
  );
}

export async function getMyHrOpsPrefs(): Promise<Result<{ email: boolean }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  const row = await prisma.hrNotificationPref.findUnique({ where: { userId_channel: { userId: ctx.userId, channel: "EMAIL" } } });
  return ok({ email: row?.enabled ?? true });
}

/** Switch HR-ops email on or off for yourself. In-app entries and escalations always arrive (spec 2.4). */
export async function setMyHrOpsEmail(enabled: unknown): Promise<Result<{ email: boolean }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (typeof enabled !== "boolean") return no("Choose on or off.");
  await prisma.hrNotificationPref.upsert({
    where: { userId_channel: { userId: ctx.userId, channel: "EMAIL" } },
    create: { userId: ctx.userId, channel: "EMAIL", enabled },
    update: { enabled },
  });
  await writeHrOpsAudit({ entityType: "HrNotificationPref", entityId: ctx.userId, action: "PREF_SET", field: "EMAIL", newValue: enabled, actorId: ctx.userId });
  revalidatePath("/hr-ops/approvals"); // the switch: approvals page (release 1)
  revalidatePath("/hr-ops/me"); // and My HR view (release 2, simple_home)
  revalidatePath("/hr-ops/settings");
  return ok({ email: enabled });
}

// ------------------------------------------------------------
// Management: rules, calendar membership, delivery log
// ------------------------------------------------------------
export async function getHrOpsRules() {
  const a = await admin();
  if (!a.success) return a;
  await loadRules(); // seeds the spec defaults on first use
  const [rules, employees, calendars, deliveries] = await Promise.all([
    prisma.hrOpsReminderRule.findMany({ orderBy: { key: "asc" } }),
    prisma.employee.findMany({ where: { deletedAt: null, status: { notIn: ["EXITED"] } }, orderBy: { firstName: "asc" }, select: { id: true, firstName: true, lastName: true, empCode: true, hrWorkCalendarMember: { select: { calendarId: true } } } }),
    prisma.hrWorkCalendar.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }], select: { id: true, name: true, isDefault: true } }),
    prisma.hrOpsDelivery.groupBy({ by: ["status"], _count: { _all: true }, where: { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
  ]);
  const failed = await prisma.hrOpsDelivery.findMany({ where: { status: "FAILED" }, orderBy: { updatedAt: "desc" }, take: 20, select: { id: true, channel: true, kind: true, title: true, lastError: true, attempts: true, updatedAt: true } });
  return ok({
    rules: rules.map((r) => ({ key: r.key, label: r.label, trigger: r.trigger, amount: r.amount, unit: r.unit, workingTime: r.workingTime, active: r.active, version: r.version })),
    employees: employees.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName}`.trim() + ` · ${e.empCode}`, calendarId: e.hrWorkCalendarMember?.calendarId ?? null })),
    calendars,
    deliveries7d: Object.fromEntries(deliveries.map((d) => [d.status, d._count._all])),
    failed: failed.map((f) => ({ ...f, updatedAt: f.updatedAt.toISOString() })),
  });
}

const RuleSchema = z.object({
  key: z.string().min(1),
  amount: z.number().int().min(0).max(1000),
  unit: z.enum(["MINUTES", "HOURS", "WORKING_DAYS"]),
  active: z.boolean(),
});

/** Rule changes apply from then on and are audited (spec 4.1). Escalation steps must rise: manager ≤ management ≤ CEO. */
export async function saveHrOpsRule(input: z.input<typeof RuleSchema>): Promise<Result<{ version: number }>> {
  const a = await admin();
  if (!a.success) return a;
  const p = RuleSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the values.");
  const before = await prisma.hrOpsReminderRule.findUnique({ where: { key: p.data.key } });
  if (!before) return no("Rule not found.");
  const next = { amount: p.data.amount, unit: p.data.unit as RuleUnit };
  if (ruleMinutes(next, HR_DEFAULT_CALENDAR) > 30 * dayLengthMinutes(HR_DEFAULT_CALENDAR)) return no("A rule can wait at most 30 working days.");
  if (["UNACKNOWLEDGED", "OVERDUE_EXPLAIN"].includes(before.trigger) && ruleMinutes(next, HR_DEFAULT_CALENDAR) < 1) return no("This rule needs a time above zero.");
  if (before.trigger.startsWith("ESCALATE_")) {
    const all = await prisma.hrOpsReminderRule.findMany({ where: { trigger: { in: ["ESCALATE_MANAGER", "ESCALATE_MANAGEMENT", "ESCALATE_CEO"] } } });
    const minutes = (t: string) => {
      const r = t === before.trigger ? next : all.find((x) => x.trigger === t);
      return r ? ruleMinutes({ amount: r.amount, unit: r.unit as RuleUnit }, HR_DEFAULT_CALENDAR) : null;
    };
    const [m, g, c] = [minutes("ESCALATE_MANAGER"), minutes("ESCALATE_MANAGEMENT"), minutes("ESCALATE_CEO")];
    if ((m != null && g != null && m > g) || (g != null && c != null && g > c)) return no("Escalation must rise: manager first, then management, then the CEO.");
    if (ruleMinutes(next, HR_DEFAULT_CALENDAR) < 1) return no("An escalation needs a time above zero.");
  }
  const r = await prisma.hrOpsReminderRule.update({ where: { key: p.data.key }, data: { amount: next.amount, unit: next.unit, active: p.data.active, version: { increment: 1 }, updatedById: a.data.userId } });
  await writeHrOpsAudit({ entityType: "HrOpsReminderRule", entityId: r.key, action: "RULE_CHANGED", oldValue: { amount: before.amount, unit: before.unit, active: before.active, version: before.version }, newValue: { amount: r.amount, unit: r.unit, active: r.active, version: r.version }, actorId: a.data.userId });
  revalidatePath("/hr-ops/settings");
  return ok({ version: r.version });
}

/** Put a person on a working calendar (null = back to the default). */
export async function setEmployeeCalendar(employeeId: string, calendarId: string | null): Promise<Result<{ employeeId: string }>> {
  const a = await admin();
  if (!a.success) return a;
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, deletedAt: null }, select: { id: true, hrWorkCalendarMember: { select: { calendarId: true } } } });
  if (!emp) return no("Employee not found.");
  if (calendarId && !(await prisma.hrWorkCalendar.findUnique({ where: { id: calendarId }, select: { id: true } }))) return no("Calendar not found.");
  const before = emp.hrWorkCalendarMember?.calendarId ?? null;
  if (calendarId) {
    await prisma.hrWorkCalendarMember.upsert({ where: { employeeId }, create: { employeeId, calendarId }, update: { calendarId } });
  } else {
    await prisma.hrWorkCalendarMember.deleteMany({ where: { employeeId } });
  }
  await writeHrOpsAudit({ entityType: "HrWorkCalendarMember", entityId: employeeId, action: "CALENDAR_ASSIGNED", oldValue: before, newValue: calendarId, actorId: a.data.userId });
  revalidatePath("/hr-ops/settings");
  return ok({ employeeId });
}

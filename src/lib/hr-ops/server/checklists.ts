// ============================================================
// Checklist generation, auto-completion and missed marking (spec 5.1), and
// recurring tasks (spec 3.4) — the period generator both share. Runs in the
// HR-ops cron tick; every write is idempotent (unique keys), so a repeated
// or overlapping run creates nothing twice (AC 5).
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HR_DEFAULT_CALENDAR, istDayKey } from "../calendar";
import { AUTO_RULES, autoMayComplete, shouldGenerate, type Frequency } from "../checklist";
import { OPEN_STATUSES } from "../task-machine";
import { loadEmployeeCalendars } from "./calendars";
import { isExplanationPending } from "./explanations";
import { roleHolders } from "./people";
import { loadEodSettings, loadPendingLimitHours } from "./settings";
import type { Message } from "./engine-runner";

const DAY = 86_400_000;

/** Create the items due in the current period for every owner. Returns how many were new. */
export async function generateChecklists(now: Date): Promise<{ created: number }> {
  const templates = await prisma.hrChecklistTemplate.findMany({ where: { active: true }, include: { items: { where: { active: true } } } });
  const live = templates.filter((t) => t.items.length);
  if (!live.length) return { created: 0 };
  const holders = await roleHolders(Array.from(new Set(live.map((t) => t.ownerRole))));
  if (!holders.length) return { created: 0 };
  const cals = await loadEmployeeCalendars(holders.map((h) => h.employeeId), new Date(now.getTime() - 2 * DAY), new Date(now.getTime() + 40 * DAY));
  const today = istDayKey(now);
  // The "report submitted" item is due when the report is (a setting), not at a time fixed in the template.
  const eodDueTime = (await loadEodSettings()).dueAt;
  const rows: Prisma.HrChecklistInstanceCreateManyInput[] = [];
  for (const t of live) {
    for (const h of holders.filter((x) => x.role === t.ownerRole)) {
      const companies = t.legalEntityId ? (h.coversAll || h.companies.has(t.legalEntityId) ? [t.legalEntityId] : []) : [...h.companies];
      const cal = cals.get(h.employeeId) ?? HR_DEFAULT_CALENDAR;
      for (const item of t.items) {
        const dueTime = item.verification === "AUTO" && item.autoRuleKey === "eod-submitted" && item.frequency === "DAILY" ? eodDueTime : item.dueTime;
        const g = shouldGenerate({ frequency: item.frequency as Frequency, dueDay: item.dueDay, dueTime }, today, cal, now);
        if (!g) continue;
        for (const legalEntityId of companies) {
          rows.push({
            itemId: item.id, itemVersion: item.version, title: item.title, frequency: item.frequency, ownerEmployeeId: h.employeeId, legalEntityId,
            verification: item.verification, evidenceRule: item.evidenceRule, completionCriteria: item.completionCriteria, autoRuleKey: item.autoRuleKey,
            periodKey: g.period.key, dueAt: g.dueAt, periodEndsAt: g.period.endsAt,
          });
        }
      }
    }
  }
  if (!rows.length) return { created: 0 };
  const r = await prisma.hrChecklistInstance.createMany({ data: rows, skipDuplicates: true });
  return { created: r.count };
}

/** How far back a missed automatic item can still be closed late by the data. */
const MISSED_AUTO_LOOKBACK_DAYS = 45;

/**
 * Complete AUTO items the data now proves (spec 5.1), and keep their "what the
 * system sees" line current. A missed AUTO item can't be ticked by hand, so the
 * data closes it too — the DB records it as done late.
 */
export async function autoCompleteChecklists(now: Date): Promise<{ autoDone: number }> {
  const open = await prisma.hrChecklistInstance.findMany({
    where: {
      verification: "AUTO",
      // Only the report rule is tied to the item's own day, so only it can prove a missed item was done late.
      OR: [{ status: "OPEN", periodEndsAt: { gt: now } }, { status: "MISSED", autoRuleKey: "eod-submitted", periodEndsAt: { gt: new Date(now.getTime() - MISSED_AUTO_LOOKBACK_DAYS * DAY) } }],
    },
    select: { id: true, status: true, dueAt: true, periodKey: true, frequency: true, ownerEmployeeId: true, legalEntityId: true, autoDetail: true, autoRuleKey: true },
  });
  if (!open.length) return { autoDone: 0 };
  const limitHours = await loadPendingLimitHours();
  const cutoff = new Date(now.getTime() - limitHours * 3_600_000);
  const companies = Array.from(new Set(open.map((o) => o.legalEntityId)));
  const owners = Array.from(new Set(open.map((o) => o.ownerEmployeeId)));
  const today = istDayKey(now);
  // A daily item's report is that day's; a weekly/monthly one's is today's while open, its last day once missed.
  const dayOf = (o: (typeof open)[number]) => (o.frequency === "DAILY" ? o.periodKey : o.status === "MISSED" ? null : today);
  const [leave, regs, eods, overdue] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { status: "PENDING", createdAt: { lt: cutoff }, employee: { legalEntityId: { in: companies } } }, select: { employee: { select: { legalEntityId: true } } } }),
    prisma.regularization.findMany({ where: { status: "PENDING", cancelledAt: null, createdAt: { lt: cutoff }, employee: { legalEntityId: { in: companies } } }, select: { employee: { select: { legalEntityId: true } } } }),
    prisma.hrEodReport.findMany({ where: { employeeId: { in: owners }, dayKey: { in: Array.from(new Set(open.map(dayOf).filter((d): d is string => !!d))) } }, select: { employeeId: true, dayKey: true } }),
    prisma.hrTask.findMany({ where: { assigneeEmployeeId: { in: owners }, status: { in: [...OPEN_STATUSES] }, currentDueAt: { lt: now } }, select: { id: true, assigneeEmployeeId: true } }),
  ]);
  const countBy = (rows: { employee: { legalEntityId: string } }[]) => rows.reduce((m, r) => m.set(r.employee.legalEntityId, (m.get(r.employee.legalEntityId) ?? 0) + 1), new Map<string, number>());
  const leaveBy = countBy(leave);
  const regBy = countBy(regs);
  const eodSet = new Set(eods.map((e) => `${e.employeeId}|${e.dayKey}`));
  const pendingBy = new Map<string, number>();
  for (const t of overdue) if (await isExplanationPending(t.id, now)) pendingBy.set(t.assigneeEmployeeId, (pendingBy.get(t.assigneeEmployeeId) ?? 0) + 1);

  let autoDone = 0;
  for (const o of open) {
    const rule = o.autoRuleKey ? AUTO_RULES[o.autoRuleKey] : undefined;
    if (!rule) continue;
    const r = rule.check({
      leavePendingBeyondLimit: leaveBy.get(o.legalEntityId) ?? 0,
      regularizationsPendingBeyondLimit: regBy.get(o.legalEntityId) ?? 0,
      eodSubmitted: dayOf(o) !== null && eodSet.has(`${o.ownerEmployeeId}|${dayOf(o)}`),
      explanationsPending: pendingBy.get(o.ownerEmployeeId) ?? 0,
      pendingLimitHours: limitHours,
    });
    try {
      if (r.done && autoMayComplete(rule, o, now)) {
        // The DB stamps the time and turns it into "done late" if the deadline has passed.
        const u = await prisma.hrChecklistInstance.updateMany({ where: { id: o.id, status: o.status, completedAt: null }, data: { status: "AUTO_DONE", completedAt: now, completedById: null, autoDetail: r.detail, verificationStatus: "AUTO_VERIFIED" } });
        autoDone += u.count;
      } else if (r.detail !== o.autoDetail) {
        await prisma.hrChecklistInstance.updateMany({ where: { id: o.id, status: o.status, completedAt: null }, data: { autoDetail: r.detail } });
      }
    } catch (e) {
      console.error("[HR_OPS_CHECKLIST] auto", o.id, e);
    }
  }
  return { autoDone };
}

/** Items still open when their period has ended become MISSED (spec 5.1) — still visible, still closable, never on time. */
export async function markMissed(now: Date): Promise<{ missed: number }> {
  const r = await prisma.hrChecklistInstance.updateMany({ where: { status: "OPEN", periodEndsAt: { lte: now } }, data: { status: "MISSED" } });
  return { missed: r.count };
}

/** Make this period's task for every active recurring task (spec 3.4). Returns the assignment messages. */
export async function generateRecurringTasks(now: Date): Promise<Message[]> {
  const recs = await prisma.hrTaskRecurrence.findMany({
    where: { active: true, category: { isActive: true }, assignee: { deletedAt: null, status: { not: "EXITED" } } },
    include: { assignee: { select: { userId: true } } },
  });
  if (!recs.length) return [];
  const cals = await loadEmployeeCalendars(recs.map((r) => r.assigneeEmployeeId), new Date(now.getTime() - 2 * DAY), new Date(now.getTime() + 40 * DAY));
  const today = istDayKey(now);
  const messages: Message[] = [];
  for (const r of recs) {
    const g = shouldGenerate({ frequency: r.frequency as Frequency, dueDay: r.dueDay, dueTime: r.dueTime }, today, cals.get(r.assigneeEmployeeId) ?? HR_DEFAULT_CALENDAR, now);
    if (!g) continue;
    if (await prisma.hrTaskRecurrenceRun.findUnique({ where: { recurrenceId_periodKey: { recurrenceId: r.id, periodKey: g.period.key } }, select: { id: true } })) continue;
    try {
      const task = await prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('hr_task_code_seq') AS n`;
        const code = `HR-${String(Number(rows[0].n)).padStart(6, "0")}`;
        const t = await tx.hrTask.create({
          data: {
            code, title: r.title, description: r.description, categoryId: r.categoryId, legalEntityId: r.legalEntityId, assignedById: r.createdById,
            assigneeEmployeeId: r.assigneeEmployeeId, priority: r.priority, originalDueAt: g.dueAt, currentDueAt: g.dueAt,
            evidenceRequired: r.evidenceRequired, recurrenceId: r.id,
          },
          select: { id: true, code: true },
        });
        // The unique (recurrence, period) row: a second run in parallel fails here and rolls back its task.
        await tx.hrTaskRecurrenceRun.create({ data: { recurrenceId: r.id, periodKey: g.period.key, taskId: t.id } });
        await tx.hrTaskEvent.create({ data: { taskId: t.id, kind: "CREATED", toStatus: "ASSIGNED", actorId: r.createdById, note: `Generated from a recurring task (${g.period.key})` } });
        return t;
      });
      if (r.assignee.userId) {
        messages.push({ userId: r.assignee.userId, kind: "ASSIGNMENT", ruleKey: "assigned", occurrence: g.period.key, entityType: "HrTask", entityId: task.id, title: `New task assigned: ${task.code}`, link: `/hr-ops/tasks/${task.id}`, priority: "NORMAL" });
      }
    } catch (e) {
      // Another run made it first (unique recurrence + period).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      console.error("[HR_OPS_RECURRING]", r.id, e);
    }
  }
  return messages;
}

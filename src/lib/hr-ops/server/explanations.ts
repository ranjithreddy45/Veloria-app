// ============================================================
// Is a task's delay explanation due and not yet given? (spec 4.2) The same
// rule the engine uses, on the task's own calendar, rules and exclusions.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { HR_DEFAULT_CALENDAR } from "../calendar";
import { explanationPending } from "../engine";
import type { HrTaskStatus } from "../task-machine";
import { loadEmployeeCalendars } from "./calendars";
import { loadRules } from "./engine-runner";

export async function isExplanationPending(taskId: string, now = new Date()): Promise<boolean> {
  const t = await prisma.hrTask.findUnique({
    where: { id: taskId },
    select: { status: true, currentDueAt: true, assigneeEmployeeId: true, exclusions: { select: { startedAt: true, endedAt: true } } },
  });
  if (!t || now <= t.currentDueAt) return false;
  const given = await prisma.hrDelayExplanation.count({ where: { taskId, dueAtExplained: t.currentDueAt } });
  if (given) return false;
  const [rules, cals] = await Promise.all([
    loadRules(),
    loadEmployeeCalendars([t.assigneeEmployeeId], new Date(t.currentDueAt.getTime() - 86_400_000), new Date(now.getTime() + 86_400_000)),
  ]);
  return explanationPending(
    { status: t.status as HrTaskStatus, currentDueAt: t.currentDueAt },
    rules,
    { now, calendar: cals.get(t.assigneeEmployeeId) ?? HR_DEFAULT_CALENDAR, exclusions: t.exclusions, explanationGiven: false },
  );
}

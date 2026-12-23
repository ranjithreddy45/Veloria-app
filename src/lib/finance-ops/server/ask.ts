// ============================================================
// finance-ops step 3: "ask the person responsible" (spec §5). The person gets
// an HR-ops task with a deadline (the existing HrTask, no second task system)
// and a message through the HR-ops outbox. Without an employee record the
// message still goes, and the item still shows who it waits for.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generalCategory } from "@/lib/hr-ops/server/task-categories";
import { notifyNow } from "@/lib/hr-ops/server/engine-runner";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { addWorkingDays } from "@/lib/hr-ops/calendar";
import { financeCalendar } from "./receivables";

export interface AskInput {
  askedById: string;
  userId: string;
  /** What is asked, in a short plain sentence (no customer names). */
  title: string;
  /** Detail for the task description (internal). */
  detail: string;
  /** Where the record is. */
  link: string;
  /** For the message key: what the ask is about. */
  entityId: string;
  now?: Date;
}

/** The task an ask created, kept in the audit row so the accountability page knows when it was answered. */
export const askField = (taskId: string | null) => (taskId ? `task:${taskId}` : "waitingForUserId");
export const taskOfAsk = (field: string | null) => (field?.startsWith("task:") ? field.slice(5) : null);

/** HR task states that mean the person has answered. */
export const ANSWERED_TASK = ["SUBMITTED", "COMPLETED", "CANCELLED"] as const;

/** Deadline: the end of the next Finance working day. */
export async function askPerson(a: AskInput): Promise<{ taskId: string | null; dueAt: Date }> {
  const now = a.now ?? new Date();
  const cal = await financeCalendar(now);
  const dueAt = addWorkingDays(cal, now, 1);
  const emp = await prisma.employee.findFirst({ where: { userId: a.userId, deletedAt: null, status: { notIn: ["EXITED"] } }, select: { id: true, legalEntityId: true } });
  let taskId: string | null = null;
  let code: string | null = null;
  if (emp) {
    const category = await generalCategory();
    if (category) {
      const t = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const rows = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('hr_task_code_seq') AS n`;
        const c = `HR-${String(Number(rows[0].n)).padStart(6, "0")}`;
        const task = await tx.hrTask.create({
          data: {
            code: c, title: a.title.slice(0, 200), description: `${a.detail}\n\nOpen: ${a.link}`, categoryId: category.id, legalEntityId: emp.legalEntityId,
            assignedById: a.askedById, assigneeEmployeeId: emp.id, priority: "HIGH", originalDueAt: dueAt, currentDueAt: dueAt, evidenceRequired: false,
          },
          select: { id: true, code: true },
        });
        await tx.hrTaskEvent.create({ data: { taskId: task.id, kind: "CREATED", toStatus: "ASSIGNED", actorId: a.askedById, note: "Asked by Finance (finance-ops)" } });
        return task;
      });
      taskId = t.id;
      code = t.code;
    }
  }
  // The task page only works with HR tasks switched on; otherwise point at the record.
  const tasksOn = await isHrOpsFlagOn("tasks");
  await notifyNow(
    [{
      userId: a.userId, kind: "ASSIGNMENT", ruleKey: "finance-ask", occurrence: now.toISOString(), entityType: "FinAsk", entityId: taskId ?? a.entityId,
      title: `Finance asks you: ${a.title}${code ? ` (${code})` : ""}`.slice(0, 200), link: taskId && tasksOn ? `/hr-ops/tasks/${taskId}` : a.link, priority: "HIGH",
    }],
    now,
  );
  return { taskId, dueAt };
}

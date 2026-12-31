// Server side of the same-day week-off limit (rules in ../work-week.ts): how
// many colleagues in the person's department are already off on that day.

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { weekOffDayFull, weekOffFullMessage, weekOffLimitFor } from "../work-week";

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * The refusal message when a new week off for this employee on this day would
 * go over the department's limit, or null when it is allowed.
 * `countPending`: when asking, a colleague's week off still waiting for
 * approval takes a place too, so three people can't all ask for the same day
 * and two get approved; when approving, only days already granted count.
 */
export async function weekOffLimitError(db: Db, employeeId: string, date: Date, countPending: boolean): Promise<string | null> {
  const emp = await db.employee.findUnique({
    where: { id: employeeId },
    select: { departmentId: true, department: { select: { name: true } } },
  });
  const limit = weekOffLimitFor(emp?.department?.name);
  if (!emp?.departmentId || limit == null) return null;

  const colleagues = { departmentId: emp.departmentId, status: "ACTIVE" as const, deletedAt: null, id: { not: employeeId } };
  const [granted, asked] = await Promise.all([
    db.attendanceRecord.findMany({
      where: { date, status: "WEEKEND", employee: colleagues },
      select: { employeeId: true },
    }),
    countPending
      ? db.regularization.findMany({
          where: { date, status: "PENDING", requestedStatus: "WEEKEND", employee: colleagues },
          select: { employeeId: true },
        })
      : Promise.resolve([] as { employeeId: string }[]),
  ]);
  const off = new Set([...granted, ...asked].map((r) => r.employeeId)).size;
  return weekOffDayFull(off, limit) ? weekOffFullMessage(emp.department!.name, limit) : null;
}

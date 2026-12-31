// ============================================================
// The system-filled part of the end-of-day report (spec 7): built from the
// CRM's own records for one person and one IST day. HR adds only the
// explanations. Recruitment counts read the ATS as it is today (candidates
// added, interviews completed, offers sent); Phase 4 adds candidates contacted,
// read from the recruitment stage history.
// ============================================================

import { prisma } from "@/lib/prisma";
import { HR_DEFAULT_CALENDAR, istTime, shiftDayKey, isWorkingDay, type WorkCalendar } from "../calendar";
import type { EodSnapshot } from "../eod";
import { OPEN_STATUSES } from "../task-machine";

export async function buildEodSnapshot(p: { employeeId: string; userId: string; dayKey: string; now: Date; cal?: WorkCalendar }): Promise<EodSnapshot> {
  const start = istTime(p.dayKey, "00:00");
  const end = istTime(shiftDayKey(p.dayKey, 1), "00:00");
  const cal = p.cal ?? HR_DEFAULT_CALENDAR;
  let next: string | null = null;
  for (let d = shiftDayKey(p.dayKey, 1), i = 0; i < 14; d = shiftDayKey(d, 1), i++) if (isWorkingDay(cal, d)) { next = d; break; }
  const nextEnd = next ? istTime(shiftDayKey(next, 1), "00:00") : end;
  const open = [...OPEN_STATUSES];

  const [completed, openTasks, checklist, nextChecklist, candidates, interviews, offers, regsDecided, leavePending, regsPending, contacted] = await Promise.all([
    prisma.hrTask.findMany({ where: { assigneeEmployeeId: p.employeeId, completedAt: { gte: start, lt: end } }, select: { code: true, title: true, category: { select: { key: true } } }, orderBy: { completedAt: "asc" } }),
    prisma.hrTask.findMany({ where: { assigneeEmployeeId: p.employeeId, status: { in: open } }, select: { id: true, code: true, title: true, status: true, priority: true, currentDueAt: true }, orderBy: { currentDueAt: "asc" } }),
    prisma.hrChecklistInstance.findMany({ where: { ownerEmployeeId: p.employeeId, OR: [{ periodKey: p.dayKey }, { dueAt: { gte: start, lt: end } }] }, select: { title: true, status: true, dueAt: true, autoRuleKey: true } }),
    next ? prisma.hrChecklistInstance.findMany({ where: { ownerEmployeeId: p.employeeId, status: "OPEN", frequency: { not: "DAILY" }, dueAt: { gte: end, lt: nextEnd } }, select: { title: true } }) : [],
    prisma.recCandidate.count({ where: { createdById: p.userId, createdAt: { gte: start, lt: end } } }),
    prisma.recInterview.count({ where: { status: "COMPLETED", scheduledAt: { gte: start, lt: end }, OR: [{ interviewerId: p.userId }, { createdById: p.userId }] } }),
    prisma.recOffer.count({ where: { createdById: p.userId, createdAt: { gte: start, lt: end }, status: { not: "DRAFT" } } }),
    prisma.regularization.count({ where: { approverId: p.employeeId, decidedAt: { gte: start, lt: end }, status: { in: ["APPROVED", "REJECTED"] } } }),
    prisma.leaveRequest.count({ where: { approverId: p.employeeId, status: "PENDING" } }),
    prisma.regularization.count({ where: { approverId: p.employeeId, status: "PENDING", cancelledAt: null } }),
    prisma.recStageEvent.findMany({ where: { actorId: p.userId, createdAt: { gte: start, lt: end }, kind: { in: ["ADDED", "STAGE", "EXIT", "INTERVIEW_HELD", "OFFER"] } }, select: { candidateId: true }, distinct: ["candidateId"] }),
  ]);

  const overdueTasks = openTasks.filter((t) => t.currentDueAt < p.now && t.status !== "SUBMITTED");
  const reasons = overdueTasks.length
    ? await prisma.hrDelayExplanation.findMany({ where: { taskId: { in: overdueTasks.map((t) => t.id) } }, orderBy: { createdAt: "desc" }, select: { taskId: true, whyNotCompleted: true } })
    : [];
  const reasonOf = (id: string) => reasons.find((r) => r.taskId === id)?.whyNotCompleted ?? null;
  const dueToday = openTasks.filter((t) => t.currentDueAt >= start && t.currentDueAt < end && !overdueTasks.includes(t));
  const nextTasks = openTasks.filter((t) => !overdueTasks.includes(t) && !dueToday.includes(t) && (t.currentDueAt < nextEnd || t.priority === "CRITICAL" || t.priority === "HIGH"));
  // "Submit the end-of-day report" is done by the very submission this snapshot is for.
  const closed = new Set(["DONE", "AUTO_DONE", "LATE_DONE"]);
  const isDone = (c: (typeof checklist)[number]) => closed.has(c.status) || c.autoRuleKey === "eod-submitted";
  const stillOpen = checklist.filter((c) => c.status === "OPEN" && !isDone(c));

  return {
    dayKey: p.dayKey,
    generatedAt: p.now.toISOString(),
    tasks: {
      completed: completed.map((t) => ({ code: t.code, title: t.title })),
      dueToday: dueToday.map((t) => ({ code: t.code, title: t.title, status: t.status })),
      overdue: overdueTasks.map((t) => ({ code: t.code, title: t.title, dueAt: t.currentDueAt.toISOString(), reason: reasonOf(t.id) })),
      otherOpen: openTasks.length - overdueTasks.length - dueToday.length,
    },
    checklist: {
      done: checklist.filter(isDone).length,
      total: checklist.length,
      open: stillOpen.map((c) => c.title),
      pastDue: stillOpen.filter((c) => c.dueAt <= p.now).map((c) => c.title),
      missed: checklist.filter((c) => c.status === "MISSED" && !isDone(c)).map((c) => c.title),
    },
    recruitment: { candidatesAdded: candidates, interviewsCompleted: interviews, offersReleased: offers, candidatesContacted: contacted.length },
    employeeIssuesResolved: completed.filter((t) => t.category.key === "employee-relations").map((t) => ({ code: t.code, title: t.title })),
    attendanceCorrectionsDecided: regsDecided,
    pendingApprovals: { leave: leavePending, attendanceCorrections: regsPending },
    nextDay: {
      dayKey: next,
      tasks: nextTasks.slice(0, 15).map((t) => ({ code: t.code, title: t.title, priority: t.priority, dueAt: t.currentDueAt.toISOString() })),
      checklist: nextChecklist.map((c) => c.title),
    },
  };
}

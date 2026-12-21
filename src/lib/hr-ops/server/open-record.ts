// ============================================================
// Drill-down (spec 10.5, review A5): where a record behind a scorecard number
// opens when it has no page of its own under its id. Most types redirect to the
// page that shows that exact record (which does its own access check); a
// checklist item and a leave request have no single-record page, so they are
// shown here, after this file's own access check. Ids only in the URL.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { holds, ownedAccess, type Viewer } from "../access";
import { rowIdOf } from "../scorecard-links";

export type Opened =
  | { kind: "redirect"; href: string }
  | { kind: "checklist"; title: string; status: string; dueAt: Date; periodKey: string; completedAt: Date | null; attachments: number }
  | { kind: "leave"; from: Date; to: Date; days: number; status: string }
  | { kind: "none" };

export async function openRecord(viewer: Viewer, type: string, rawId: string): Promise<Opened> {
  const id = rowIdOf(rawId);
  switch (type) {
    case "RecStageEvent": {
      const e = await prisma.recStageEvent.findUnique({ where: { id }, select: { requisitionId: true, candidateId: true } });
      if (!e) return { kind: "none" };
      return { kind: "redirect", href: e.requisitionId ? `/hr-ops/recruitment/${e.requisitionId}?event=${id}` : `/recruitment/candidates/${e.candidateId}` };
    }
    case "RecManagementClock": {
      const c = await prisma.recManagementClock.findUnique({ where: { id }, select: { requisitionId: true } });
      return c ? { kind: "redirect", href: `/hr-ops/recruitment/${c.requisitionId}` } : { kind: "none" };
    }
    case "RecBenchRole":
      return { kind: "redirect", href: `/hr-ops/recruitment/bench?role=${id}` };
    case "RecBenchEntry": {
      const b = await prisma.recBenchEntry.findUnique({ where: { id }, select: { roleId: true } });
      return b ? { kind: "redirect", href: `/hr-ops/recruitment/bench?role=${b.roleId}` } : { kind: "none" };
    }
    case "JourneyTask": {
      const t = await prisma.journeyTask.findUnique({ where: { id }, select: { journeyId: true } });
      return t ? { kind: "redirect", href: `/people/lifecycle/${t.journeyId}` } : { kind: "none" };
    }
    case "ExitInterview": {
      const x = await prisma.exitInterview.findUnique({ where: { id }, select: { journeyId: true } });
      return x ? { kind: "redirect", href: `/people/lifecycle/${x.journeyId}` } : { kind: "none" };
    }
    case "HrPayrollRun":
      return { kind: "redirect", href: `/people/payroll/${id}` };
    case "HrKraDocument":
      return { kind: "redirect", href: `/api/hr/kra-documents/${id}` };
    case "HrTaskExclusion": {
      const x = await prisma.hrTaskExclusion.findUnique({ where: { id }, select: { taskId: true } });
      return x ? { kind: "redirect", href: `/hr-ops/tasks/${x.taskId}` } : { kind: "none" };
    }
    case "HrTaskExtension": {
      const x = await prisma.hrTaskExtension.findUnique({ where: { id }, select: { taskId: true } });
      return x ? { kind: "redirect", href: `/hr-ops/tasks/${x.taskId}` } : { kind: "none" };
    }
    case "HrChecklistInstance": {
      const c = await prisma.hrChecklistInstance.findUnique({ where: { id }, select: { title: true, status: true, dueAt: true, periodKey: true, completedAt: true, ownerEmployeeId: true, legalEntityId: true, _count: { select: { attachments: true } } } });
      if (!c || !ownedAccess(viewer, c).canView) return { kind: "none" };
      return { kind: "checklist", title: c.title, status: c.status, dueAt: c.dueAt, periodKey: c.periodKey, completedAt: c.completedAt, attachments: c._count.attachments };
    }
    case "LeaveRequest": {
      // Dates and status only (the reason is not shown here): the employee, their managers, and the HR read roles.
      const l = await prisma.leaveRequest.findUnique({ where: { id }, select: { startDate: true, endDate: true, days: true, status: true, employeeId: true, employee: { select: { legalEntityId: true } } } });
      if (!l) return { kind: "none" };
      const ok = viewer.employeeId === l.employeeId || viewer.managedEmployeeIds.has(l.employeeId) || holds(viewer, ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"], { legalEntityId: l.employee.legalEntityId });
      return ok ? { kind: "leave", from: l.startDate, to: l.endDate, days: l.days, status: l.status } : { kind: "none" };
    }
    // Phase 6 drill-downs: each opens the page that shows the record, which does its own access check.
    case "RecDelayFlag": {
      const f = await prisma.recDelayFlag.findUnique({ where: { id }, select: { requisitionId: true } });
      return f ? { kind: "redirect", href: `/hr-ops/recruitment/${f.requisitionId}` } : { kind: "none" };
    }
    case "RecApplication": {
      const a = await prisma.recApplication.findUnique({ where: { id }, select: { candidateId: true } });
      return a ? { kind: "redirect", href: `/recruitment/candidates/${a.candidateId}` } : { kind: "none" };
    }
    case "RecInterview": {
      const i = await prisma.recInterview.findUnique({ where: { id }, select: { candidateId: true } });
      return i ? { kind: "redirect", href: `/recruitment/candidates/${i.candidateId}` } : { kind: "none" };
    }
    case "RecApproval": {
      const a = await prisma.recApproval.findUnique({ where: { id }, select: { requisitionId: true, candidateId: true } });
      return a ? { kind: "redirect", href: a.requisitionId ? `/hr-ops/recruitment/${a.requisitionId}` : `/recruitment/candidates/${a.candidateId}` } : { kind: "none" };
    }
    case "RecConflict": {
      const c = await prisma.recConflict.findUnique({ where: { id }, select: { candidateId: true } });
      return c ? { kind: "redirect", href: `/recruitment/candidates/${c.candidateId}` } : { kind: "none" };
    }
    case "HrScorecardSnapshot": {
      const s = await prisma.hrScorecardSnapshot.findUnique({ where: { id }, select: { subjectEmployeeId: true, periodKey: true } });
      return s ? { kind: "redirect", href: `/hr-ops/scorecard?employee=${s.subjectEmployeeId}&month=${s.periodKey}&snapshot=${id}` } : { kind: "none" };
    }
    case "HrExitDetail": {
      const x = await prisma.hrExitDetail.findUnique({ where: { id }, select: { journeyId: true } });
      return x ? { kind: "redirect", href: `/people/lifecycle/${x.journeyId}` } : { kind: "none" };
    }
    case "HrEmployeeProbation":
    case "HrNewHireFeedback": {
      const r = type === "HrEmployeeProbation"
        ? await prisma.hrEmployeeProbation.findUnique({ where: { id }, select: { employeeId: true } })
        : await prisma.hrNewHireFeedback.findUnique({ where: { id }, select: { employeeId: true } });
      return r ? { kind: "redirect", href: `/hr-ops/reviews?employee=${r.employeeId}` } : { kind: "none" };
    }
    default:
      return { kind: "none" };
  }
}

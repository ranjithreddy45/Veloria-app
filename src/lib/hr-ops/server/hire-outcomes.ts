// ============================================================
// Hire outcomes for quality of hire (spec 6.4): one row per linked hire with
// the day-90 review, probation, exit type and the new employee's feedback.
// Shared by the quality-of-hire analysis (Phase 5) and the dashboards and
// reports (Phase 6), so both count the same hires. Read-only; never reads pay.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { isMilestone, type HireOutcome, type NewHireFeedback } from "../quality-of-hire";
import type { HireRating } from "../scorecard";
import { fullName } from "./people";

/** Linked hires in these companies ("all" = every company). */
export async function loadHireOutcomes(companies: "all" | string[]): Promise<HireOutcome[]> {
  if (companies !== "all" && !companies.length) return [];
  const links = await prisma.hrHireLink.findMany();
  if (!links.length) return [];
  const emps = await prisma.employee.findMany({
    where: { id: { in: links.map((l) => l.employeeId) }, deletedAt: null, dateOfJoining: { not: null }, ...(companies === "all" ? {} : { legalEntityId: { in: companies } }) },
    select: { id: true, firstName: true, lastName: true, legalEntityId: true, departmentId: true, department: { select: { name: true } }, dateOfJoining: true, dateOfExit: true },
  });
  const ids = emps.map((e) => e.id);
  const [reviews, probations, feedback, journeys, recruiters] = await Promise.all([
    prisma.hrHireReview.findMany({ where: { employeeId: { in: ids }, milestoneDay: 90 }, select: { id: true, employeeId: true, overall: true, submittedAt: true } }),
    prisma.hrEmployeeProbation.findMany({ where: { employeeId: { in: ids } }, select: { id: true, employeeId: true, outcome: true } }),
    prisma.hrNewHireFeedback.findMany({ where: { employeeId: { in: ids } }, select: { id: true, employeeId: true, milestoneDay: true, onboardingQuality: true, managementSupport: true, roleClarity: true } }),
    prisma.employeeJourney.findMany({ where: { employeeId: { in: ids }, type: "OFFBOARDING" }, select: { id: true, employeeId: true } }),
    prisma.user.findMany({ where: { id: { in: links.map((l) => l.recruiterUserId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
  ]);
  const exits = journeys.length ? await prisma.hrExitDetail.findMany({ where: { journeyId: { in: journeys.map((j) => j.id) } }, select: { employeeId: true, exitType: true } }) : [];
  return emps.map((e) => {
    const l = links.find((x) => x.employeeId === e.id)!;
    const r = reviews.find((x) => x.employeeId === e.id);
    const pr = probations.find((x) => x.employeeId === e.id);
    const ex = exits.find((x) => x.employeeId === e.id);
    return {
      employee: { type: "Employee", id: e.id, label: fullName(e) },
      companyId: e.legalEntityId,
      recruiterUserId: l.recruiterUserId,
      recruiterLabel: recruiters.find((u) => u.id === l.recruiterUserId)?.name ?? null,
      departmentId: e.departmentId,
      departmentLabel: e.department?.name ?? null,
      source: l.source,
      role: l.role,
      joinedAt: e.dateOfJoining!,
      exitAt: e.dateOfExit,
      voluntaryExit: e.dateOfExit ? ex?.exitType !== "INVOLUNTARY" : null,
      review90: r ? { ref: { type: "HrHireReview", id: r.id }, overall: (r.overall as HireRating | null) ?? null, submittedAt: r.submittedAt } : null,
      probation: pr ? { ref: { type: "HrEmployeeProbation", id: pr.id }, outcome: (pr.outcome as "CONFIRMED" | "EXTENDED" | "NOT_CONFIRMED" | null) ?? null } : null,
      feedback: feedback.filter((f) => f.employeeId === e.id && isMilestone(f.milestoneDay)).map((f) => ({ ref: { type: "HrNewHireFeedback", id: f.id }, milestoneDay: f.milestoneDay as NewHireFeedback["milestoneDay"], onboardingQuality: f.onboardingQuality, managementSupport: f.managementSupport, roleClarity: f.roleClarity })),
    };
  });
}

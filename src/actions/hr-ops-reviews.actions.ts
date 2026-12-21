"use server";

// ============================================================
// Quality of hire (spec 6.4, AC 11): the reviews I owe, a review with its
// system-filled fields (attendance, retention), submitting it once (after
// that only corrections are added), the new employee's own feedback, and the
// analysis by recruiter, department, source and role. Checks the
// "hire_reviews" switch and record access on the server; the new employee
// never sees their own review. Every change is audited. All exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { companiesHolding, hireReviewAccess, holdsAnywhere, type HireReviewAccess } from "@/lib/hr-ops/access";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import {
  NEW_HIRE_FORM,
  analyseQualityOfHire,
  checkAnswers,
  checkReviewAnswers,
  formFor,
  isMilestone,
  ratingInContext,
  systemFields,
  type AnalysisGroup,
  type AttendanceDayStatus,
  type Dimension,
  type FormField,
  type HireOutcome,
  type NewHireFeedback,
  type SystemFields,
} from "@/lib/hr-ops/quality-of-hire";
import type { HireRating } from "@/lib/hr-ops/scorecard";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, logConfidentialView, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { fullName } from "@/lib/hr-ops/server/people";
import { loadFeedbackMilestones, loadQohMinSample } from "@/lib/hr-ops/server/settings";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("hire_reviews"))) return no("New-employee reviews are switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const refresh = () => {
  revalidatePath("/hr-ops/reviews");
  revalidatePath("/hr-ops/reviews/quality");
};

// ------------------------------------------------------------
// Lists
// ------------------------------------------------------------
export interface ReviewRowView {
  id: string;
  employeeId: string;
  employeeName: string;
  milestoneDay: number;
  dueAt: string;
  submittedAt: string | null;
  overdue: boolean;
  owner: string | null;
  canSubmit: boolean;
}

export interface ReviewsHome {
  mine: ReviewRowView[];
  others: ReviewRowView[];
  feedbackAsks: number[];
  canSeeQuality: boolean;
}

export async function getReviewsHome(): Promise<Result<ReviewsHome>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const v = ctx.viewer;
  const scope = companiesHolding(v, ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"]);
  const managed = [...v.managedEmployeeIds];
  const rows = await prisma.hrHireReview.findMany({
    where: {
      OR: [
        ...(v.employeeId ? [{ ownerEmployeeId: v.employeeId }] : []),
        ...(managed.length ? [{ employeeId: { in: managed } }] : []),
        ...(scope === "all" ? [{}] : scope.length ? [{ legalEntityId: { in: scope } }] : []),
      ],
    },
    orderBy: { dueAt: "asc" },
    take: 500,
  });
  const people = await prisma.employee.findMany({ where: { id: { in: Array.from(new Set([...rows.map((r) => r.employeeId), ...rows.map((r) => r.ownerEmployeeId).filter((x): x is string => !!x)])) } }, select: { id: true, firstName: true, lastName: true } });
  const name = (id: string | null) => (id ? (people.find((p) => p.id === id) ? fullName(people.find((p) => p.id === id)!) : null) : null);
  const now = new Date();
  const views = rows
    .map((r) => ({ r, a: hireReviewAccess(v, { employeeId: r.employeeId, ownerEmployeeId: r.ownerEmployeeId, legalEntityId: r.legalEntityId }) }))
    .filter(({ a }) => a.canView)
    .map(({ r, a }) => ({ id: r.id, employeeId: r.employeeId, employeeName: name(r.employeeId) ?? "Employee", milestoneDay: r.milestoneDay, dueAt: r.dueAt.toISOString(), submittedAt: r.submittedAt?.toISOString() ?? null, overdue: !r.submittedAt && r.dueAt < now, owner: name(r.ownerEmployeeId), canSubmit: a.canSubmit && !r.submittedAt }));
  return ok({
    mine: views.filter((x) => x.canSubmit),
    others: views.filter((x) => !x.canSubmit),
    feedbackAsks: await feedbackAsks(ctx),
    canSeeQuality: holdsAnywhere(v, ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"]),
  });
}

/** The day-30/90 feedback the signed-in new employee may give now. */
async function feedbackAsks(ctx: HrOpsContext): Promise<number[]> {
  if (!ctx.viewer.employeeId) return [];
  const milestones = await loadFeedbackMilestones();
  const [due, given] = await Promise.all([
    prisma.hrHireReview.findMany({ where: { employeeId: ctx.viewer.employeeId, milestoneDay: { in: milestones } }, select: { milestoneDay: true, dueAt: true } }),
    prisma.hrNewHireFeedback.findMany({ where: { employeeId: ctx.viewer.employeeId }, select: { milestoneDay: true } }),
  ]);
  const today = istDayKey(new Date());
  return due.filter((d) => istDayKey(d.dueAt) <= today && !given.some((g) => g.milestoneDay === d.milestoneDay)).map((d) => d.milestoneDay).sort((a, b) => a - b);
}

// ------------------------------------------------------------
// One review
// ------------------------------------------------------------
export interface ReviewDetail {
  id: string;
  employeeName: string;
  milestoneDay: number;
  dueAt: string;
  form: FormField[];
  answers: Record<string, unknown> | null;
  system: SystemFields;
  submittedAt: string | null;
  submittedBy: string | null;
  corrections: { note: string; at: string; by: string | null }[];
  feedback: { milestoneDay: number; onboardingQuality: number; managementSupport: number; roleClarity: number; comment: string | null }[];
  context: { lowAreas: string[]; note: string | null };
  access: HireReviewAccess;
}

async function attendanceDays(employeeId: string, from: Date, to: Date) {
  const rows = await prisma.attendanceRecord.findMany({ where: { employeeId, date: { gte: from, lte: to } }, select: { id: true, date: true, status: true }, orderBy: { date: "asc" } });
  return rows.map((r) => ({ ref: { type: "AttendanceRecord", id: r.id, label: r.date.toISOString().slice(0, 10) }, status: r.status as AttendanceDayStatus }));
}

export async function getHireReview(id: string): Promise<Result<ReviewDetail>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!z.string().min(1).safeParse(id).success) return no("Invalid request.");
  const r = await prisma.hrHireReview.findUnique({ where: { id }, include: { appendices: { orderBy: { createdAt: "asc" } } } });
  if (!r) return no("Review not found.");
  const access = hireReviewAccess(ctx.viewer, { employeeId: r.employeeId, ownerEmployeeId: r.ownerEmployeeId, legalEntityId: r.legalEntityId });
  if (!access.canView) return no("You can't see this review.");
  // S-2 / spec 2.1: a view of a confidential review is logged (ids only).
  await logConfidentialView(ctx.userId, "HrHireReview", [r.id]);
  const emp = await prisma.employee.findUnique({ where: { id: r.employeeId }, select: { id: true, firstName: true, lastName: true, dateOfJoining: true, dateOfExit: true } });
  if (!emp) return no("Employee not found.");
  const now = new Date();
  const until = r.submittedAt ?? (r.dueAt < now ? r.dueAt : now);
  const system = r.system ? (r.system as unknown as SystemFields) : systemFields({ employee: { type: "Employee", id: emp.id, label: fullName(emp) }, days: emp.dateOfJoining ? await attendanceDays(emp.id, emp.dateOfJoining, until) : [], exitAt: emp.dateOfExit, at: until });
  const fb = await prisma.hrNewHireFeedback.findMany({ where: { employeeId: r.employeeId, milestoneDay: { lte: r.milestoneDay } }, orderBy: { milestoneDay: "asc" } });
  const users = await prisma.user.findMany({ where: { id: { in: [r.submittedById, ...r.appendices.map((a) => a.actorId)].filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const userName = (uid: string | null) => users.find((u) => u.id === uid)?.name ?? null;
  const feedbackFacts: NewHireFeedback[] = fb.filter((f) => isMilestone(f.milestoneDay)).map((f) => ({ ref: { type: "HrNewHireFeedback", id: f.id }, milestoneDay: f.milestoneDay as NewHireFeedback["milestoneDay"], onboardingQuality: f.onboardingQuality, managementSupport: f.managementSupport, roleClarity: f.roleClarity }));
  const context = ratingInContext({ ref: { type: "HrHireReview", id: r.id }, overall: (r.overall as HireRating | null) ?? null }, feedbackFacts);
  return ok({
    id: r.id,
    employeeName: fullName(emp),
    milestoneDay: r.milestoneDay,
    dueAt: r.dueAt.toISOString(),
    form: isMilestone(r.milestoneDay) ? [...formFor(r.milestoneDay)] : [],
    answers: (r.answers as Record<string, unknown> | null) ?? null,
    system,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    submittedBy: userName(r.submittedById),
    corrections: r.appendices.map((a) => ({ note: a.note, at: a.createdAt.toISOString(), by: userName(a.actorId) })),
    // The manager sees the ratings; the new employee's own words only management and the HR head (owner question 34).
    feedback: fb.map((f) => ({ milestoneDay: f.milestoneDay, onboardingQuality: f.onboardingQuality, managementSupport: f.managementSupport, roleClarity: f.roleClarity, comment: access.canSeeFeedbackComment ? f.comment : null })),
    context: { lowAreas: context.lowAreas, note: context.note },
    access,
  });
}

const submitInput = z.object({ id: z.string().min(1), answers: z.record(z.string(), z.unknown()) });

/** Submit a review once. Attendance and retention are filled from system data at that moment. */
export async function submitHireReview(input: z.input<typeof submitInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = submitInput.safeParse(input);
  if (!p.success) return no("Invalid request.");
  const r = await prisma.hrHireReview.findUnique({ where: { id: p.data.id } });
  if (!r) return no("Review not found.");
  if (!hireReviewAccess(ctx.viewer, { employeeId: r.employeeId, ownerEmployeeId: r.ownerEmployeeId, legalEntityId: r.legalEntityId }).canSubmit) return no("Only the reporting manager (or management when there is none) submits this review.");
  if (r.submittedAt) return no("This review was already submitted — add a correction instead.");
  if (!isMilestone(r.milestoneDay)) return no("Unknown milestone.");
  const bad = checkReviewAnswers(r.milestoneDay, p.data.answers);
  if (bad) return no(bad);
  const emp = await prisma.employee.findUnique({ where: { id: r.employeeId }, select: { id: true, firstName: true, lastName: true, dateOfJoining: true, dateOfExit: true } });
  if (!emp) return no("Employee not found.");
  const now = new Date();
  const system = systemFields({ employee: { type: "Employee", id: emp.id, label: fullName(emp) }, days: emp.dateOfJoining ? await attendanceDays(emp.id, emp.dateOfJoining, now) : [], exitAt: emp.dateOfExit, at: now });
  try {
    await prisma.hrHireReview.update({
      where: { id: r.id },
      data: {
        answers: p.data.answers as never,
        system: system as never,
        overall: typeof p.data.answers.overall === "string" ? p.data.answers.overall : null,
        probationOutcome: typeof p.data.answers.probation === "string" ? p.data.answers.probation : null,
        submittedById: ctx.userId,
        submittedAt: now, // replaced by the database's time (guard)
      },
    });
    await writeHrOpsAudit({ entityType: "HrHireReview", entityId: r.id, action: "SUBMITTED", newValue: { milestoneDay: r.milestoneDay }, actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrHireReview", entityId: r.id }));
  }
}

const correctionInput = z.object({ id: z.string().min(1), note: z.string().trim().min(10, "Say what is corrected, in at least 10 characters.").max(2000) });

/** After submission a review is locked; a correction is added beside it (append-only). */
export async function addReviewCorrection(input: z.input<typeof correctionInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = correctionInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const r = await prisma.hrHireReview.findUnique({ where: { id: p.data.id }, select: { id: true, employeeId: true, ownerEmployeeId: true, legalEntityId: true, submittedAt: true, submittedById: true } });
  if (!r) return no("Review not found.");
  const a = hireReviewAccess(ctx.viewer, { employeeId: r.employeeId, ownerEmployeeId: r.ownerEmployeeId, legalEntityId: r.legalEntityId });
  if (!r.submittedAt) return no("Submit the review first.");
  if (!(a.canSubmit || r.submittedById === ctx.userId)) return no("Only the person who submits this review adds a correction.");
  try {
    await prisma.hrHireReviewAppendix.create({ data: { reviewId: r.id, note: p.data.note, actorId: ctx.userId } });
    await writeHrOpsAudit({ entityType: "HrHireReview", entityId: r.id, action: "CORRECTION_ADDED", newValue: p.data.note, actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrHireReview", entityId: r.id }));
  }
}

// ------------------------------------------------------------
// The new employee's own view (spec 6.4)
// ------------------------------------------------------------
const feedbackInput = z.object({
  milestoneDay: z.number().int(),
  onboardingQuality: z.number().int().min(1).max(5),
  managementSupport: z.number().int().min(1).max(5),
  roleClarity: z.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).optional(),
});

export async function submitNewHireFeedback(input: z.input<typeof feedbackInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = feedbackInput.safeParse(input);
  if (!p.success) return no("Rate each area from 1 to 5.");
  const bad = checkAnswers(NEW_HIRE_FORM, { onboardingQuality: p.data.onboardingQuality, managementSupport: p.data.managementSupport, roleClarity: p.data.roleClarity, comment: p.data.comment || undefined });
  if (bad) return no(bad);
  if (!(await feedbackAsks(ctx)).includes(p.data.milestoneDay)) return no("There's no feedback to give for this milestone.");
  const emp = await prisma.employee.findUnique({ where: { id: ctx.viewer.employeeId! }, select: { id: true, legalEntityId: true } });
  if (!emp) return no("Employee not found.");
  try {
    const f = await prisma.hrNewHireFeedback.create({
      data: { employeeId: emp.id, legalEntityId: emp.legalEntityId, milestoneDay: p.data.milestoneDay, onboardingQuality: p.data.onboardingQuality, managementSupport: p.data.managementSupport, roleClarity: p.data.roleClarity, comment: p.data.comment || null, createdById: ctx.userId },
      select: { id: true },
    });
    // The audit trail records that feedback was given, not what it said.
    await writeHrOpsAudit({ entityType: "HrNewHireFeedback", entityId: f.id, action: "CREATED", newValue: { milestoneDay: p.data.milestoneDay }, actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrNewHireFeedback", entityId: emp.id }));
  }
}

// ------------------------------------------------------------
// Analysis (spec 6.4): by recruiter, department, source, role
// ------------------------------------------------------------
export async function getQualityOfHire(dimension: Dimension): Promise<Result<{ dimension: Dimension; minSample: number; groups: AnalysisGroup[]; hires: number }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!z.enum(["recruiter", "department", "source", "role"]).safeParse(dimension).success) return no("Invalid request.");
  const scope = companiesHolding(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"]);
  if (scope !== "all" && !scope.length) return no("Only management, the HR head and auditors see quality of hire.");
  const links = await prisma.hrHireLink.findMany();
  const emps = await prisma.employee.findMany({
    where: { id: { in: links.map((l) => l.employeeId) }, deletedAt: null, dateOfJoining: { not: null }, ...(scope === "all" ? {} : { legalEntityId: { in: scope } }) },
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
  const hires: HireOutcome[] = emps.map((e) => {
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
  const a = analyseQualityOfHire(hires, dimension, new Date(), await loadQohMinSample());
  return ok({ ...a, hires: hires.length });
}

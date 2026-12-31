// ============================================================
// Quality of hire, server side (spec 6.4, AC 11): the hire → employee link,
// the six review milestones (scheduled automatically and only once), their
// reminders, and the new employee's own feedback requests. All messages go
// through the outbox, with a title and a link only.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HR_DEFAULT_CALENDAR, istDayKey } from "../calendar";
import { ensureHrOpsGuards } from "../db-guards";
import { evaluateApproval } from "../engine";
import { reviewSchedule, reviewsToCreate } from "../quality-of-hire";
import { loadRules, type Message } from "./engine-runner";
import { holdersFor, liveGrants } from "./recruitment";
import { loadFeedbackMilestones, reviewsStartedAt } from "./settings";

const DAY = 86_400_000;
const REVIEWS = "/hr-ops/reviews";
/** Joined within this many days: every milestone (up to day 180) may still need scheduling. */
const SCHEDULE_WINDOW_DAYS = 200;

// ------------------------------------------------------------
// Which recruitment brought the employee in (D106)
// ------------------------------------------------------------

/** Record the link once (the employee id is unique). Never throws for a repeat. */
export async function recordHireLink(p: { employeeId: string; candidateId: string; actorId: string | null }): Promise<boolean> {
  if (await prisma.hrHireLink.findUnique({ where: { employeeId: p.employeeId }, select: { id: true } })) return false;
  const [candidate, offer] = await Promise.all([
    prisma.recCandidate.findUnique({ where: { id: p.candidateId }, select: { source: true, ownerId: true } }),
    prisma.recOffer.findFirst({ where: { candidateId: p.candidateId, status: "ACCEPTED" }, orderBy: { createdAt: "desc" }, select: { id: true, jobOpeningId: true } }),
  ]);
  if (!candidate) return false;
  const app = await prisma.recApplication.findFirst({
    where: { candidateId: p.candidateId, ...(offer?.jobOpeningId ? { jobOpeningId: offer.jobOpeningId } : {}) },
    orderBy: { createdAt: "desc" },
    select: { id: true, jobOpening: { select: { postingTitle: true, requisition: { select: { id: true, ownerUserId: true } } } } },
  });
  const req = app?.jobOpening.requisition ?? null;
  try {
    await prisma.hrHireLink.create({
      data: {
        employeeId: p.employeeId,
        candidateId: p.candidateId,
        applicationId: app?.id ?? null,
        requisitionId: req?.id ?? null,
        offerId: offer?.id ?? null,
        recruiterUserId: req?.ownerUserId ?? candidate.ownerId ?? null,
        source: candidate.source ?? null,
        role: app?.jobOpening.postingTitle ?? null,
        createdById: p.actorId,
      },
    });
    return true;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false;
    throw e;
  }
}

/** Employees created from a candidate before links existed: the ATS wrote "recruitment candidate <id>" in their notes. */
export async function backfillHireLinks(): Promise<number> {
  const linked = new Set((await prisma.hrHireLink.findMany({ select: { employeeId: true } })).map((l) => l.employeeId));
  const emps = await prisma.employee.findMany({ where: { deletedAt: null, notes: { contains: "recruitment candidate " } }, select: { id: true, notes: true } });
  let n = 0;
  for (const e of emps) {
    if (linked.has(e.id)) continue;
    const m = /recruitment candidate (\S+?)\.?(\s|$)/.exec(e.notes ?? "");
    if (m && (await recordHireLink({ employeeId: e.id, candidateId: m[1], actorId: null }))) n++;
  }
  return n;
}

// ------------------------------------------------------------
// Scheduling (AC 11)
// ------------------------------------------------------------

/** Create every review milestone not yet created for recent joiners (or just these employees). Idempotent. */
export async function scheduleHireReviews(now: Date, employeeIds?: string[]): Promise<number> {
  await ensureHrOpsGuards(prisma);
  const [notBefore, feedbackMilestones] = await Promise.all([reviewsStartedAt(now), loadFeedbackMilestones()]);
  const emps = await prisma.employee.findMany({
    where: {
      deletedAt: null,
      dateOfJoining: { not: null, gte: new Date(now.getTime() - SCHEDULE_WINDOW_DAYS * DAY) },
      ...(employeeIds ? { id: { in: employeeIds } } : {}),
    },
    select: { id: true, legalEntityId: true, dateOfJoining: true, dateOfExit: true, reportingManager: { select: { id: true, deletedAt: true, status: true } } },
  });
  if (!emps.length) return 0;
  const existing = await prisma.hrHireReview.findMany({ where: { employeeId: { in: emps.map((e) => e.id) } }, select: { employeeId: true, milestoneDay: true } });
  const rows: Prisma.HrHireReviewCreateManyInput[] = [];
  for (const e of emps) {
    const mgr = e.reportingManager && !e.reportingManager.deletedAt && e.reportingManager.status !== "EXITED" ? e.reportingManager.id : null;
    if (!e.dateOfJoining) continue;
    const { scheduled } = reviewSchedule({ employeeId: e.id, joinedAt: e.dateOfJoining, reportingManagerEmployeeId: mgr, exitAt: e.dateOfExit, notBefore, feedbackMilestones });
    const have = existing.filter((x) => x.employeeId === e.id).map((x) => x.milestoneDay);
    for (const r of reviewsToCreate(scheduled, have)) {
      rows.push({ employeeId: e.id, legalEntityId: e.legalEntityId, milestoneDay: r.milestoneDay, dueAt: r.dueAt, ownerEmployeeId: r.ownerEmployeeId, form: r.form });
    }
  }
  return rows.length ? (await prisma.hrHireReview.createMany({ data: rows, skipDuplicates: true })).count : 0;
}

// ------------------------------------------------------------
// Reminders and the new employee's feedback requests
// ------------------------------------------------------------

/** Reviews past due: remind the owner (management when none); escalate to management, then the CEO. */
export async function hireReviewMessages(now: Date): Promise<Message[]> {
  const [rules, grants, feedbackMilestones] = await Promise.all([loadRules(), liveGrants(["CEO", "MANAGEMENT"]), loadFeedbackMilestones()]);
  const open = await prisma.hrHireReview.findMany({
    where: { submittedAt: null, dueAt: { lt: now, gte: new Date(now.getTime() - 120 * DAY) } },
    select: { id: true, employeeId: true, legalEntityId: true, milestoneDay: true, dueAt: true, ownerEmployeeId: true },
  });
  const people = await prisma.employee.findMany({
    where: { id: { in: Array.from(new Set([...open.map((r) => r.employeeId), ...open.map((r) => r.ownerEmployeeId).filter((x): x is string => !!x)])) } },
    select: { id: true, userId: true, firstName: true, dateOfExit: true, deletedAt: true },
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  const messages: Message[] = [];
  for (const r of open) {
    const emp = byId.get(r.employeeId);
    // D116: a review falling on or after the leaving day (or for a removed record) isn't owed — no reminder, and KPI 10 leaves it out.
    if (!emp || emp.deletedAt || (emp.dateOfExit && (emp.dateOfExit <= now || emp.dateOfExit <= r.dueAt))) continue;
    const ev = evaluateApproval({ dueAt: r.dueAt }, rules, { now, calendar: HR_DEFAULT_CALENDAR });
    const mgmt = holdersFor(grants, r.legalEntityId, ["CEO", "MANAGEMENT"]).map((h) => h.userId).filter((u) => u !== emp?.userId);
    const ownerUser = r.ownerEmployeeId ? byId.get(r.ownerEmployeeId)?.userId ?? null : null;
    const owners = ownerUser ? [ownerUser] : mgmt;
    const base = { entityType: "HrHireReview", entityId: r.id, occurrence: r.dueAt.toISOString(), link: `${REVIEWS}?review=${r.id}` };
    const title = `Day-${r.milestoneDay} review due for ${emp?.firstName ?? "a new employee"}`;
    if (ev.remind) for (const u of new Set(owners)) messages.push({ ...base, userId: u, kind: "REMINDER", ruleKey: "qoh-review-due", title, priority: "HIGH" });
    if (ev.escalate) {
      const up = ownerUser ? mgmt : holdersFor(grants, r.legalEntityId, ["CEO"]).map((h) => h.userId);
      for (const u of new Set(up)) if (!owners.includes(u)) messages.push({ ...base, userId: u, kind: "ESCALATION", ruleKey: "qoh-review-escalate", title: `Escalation: ${title}`, priority: "HIGH", isEscalation: true });
    }
  }

  // "Tell us about your start" at day 30 and 90 (in-app and email via the outbox), for two weeks after the day.
  const asks = await prisma.hrHireReview.findMany({
    where: { milestoneDay: { in: feedbackMilestones }, dueAt: { lte: new Date(now.getTime() + DAY), gte: new Date(now.getTime() - 14 * DAY) } },
    select: { id: true, employeeId: true, milestoneDay: true, dueAt: true },
  });
  if (asks.length) {
    const [given, emps] = await Promise.all([
      prisma.hrNewHireFeedback.findMany({ where: { employeeId: { in: asks.map((a) => a.employeeId) } }, select: { employeeId: true, milestoneDay: true } }),
      prisma.employee.findMany({ where: { id: { in: asks.map((a) => a.employeeId) }, deletedAt: null }, select: { id: true, userId: true, dateOfExit: true } }),
    ]);
    for (const a of asks) {
      const e = emps.find((x) => x.id === a.employeeId);
      if (!e?.userId || (e.dateOfExit && e.dateOfExit <= now)) continue;
      if (istDayKey(now) < istDayKey(a.dueAt)) continue;
      if (given.some((g) => g.employeeId === a.employeeId && g.milestoneDay === a.milestoneDay)) continue;
      messages.push({ userId: e.userId, kind: "INFO", ruleKey: "qoh-feedback-ask", occurrence: `day${a.milestoneDay}`, entityType: "HrNewHireFeedbackAsk", entityId: `${a.employeeId}:${a.milestoneDay}`, title: "Tell us how your first weeks have gone", link: `${REVIEWS}?feedback=${a.milestoneDay}`, priority: "NORMAL" });
    }
  }
  return messages;
}

/** The tick's step: link backfill, schedule, then messages. */
export async function runHireReviews(now: Date): Promise<{ messages: Message[]; scheduled: number; linked: number }> {
  const linked = await backfillHireLinks();
  const scheduled = await scheduleHireReviews(now);
  const messages = await hireReviewMessages(now);
  return { messages, scheduled, linked };
}

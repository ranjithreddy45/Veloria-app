// ============================================================
// HR scorecard loaders (spec 8, 10.5). Gather the facts the 13 KPIs and the
// discipline indicators read, from the real tables, each with the id of the
// record it came from. The engine (../scorecard.ts) decides which records
// belong to the month, so these may hand in more than the month.
//
// Record ids: a fact that is a row is that row's id. A fact that is an
// expectation with no row of its own (a joiner's personnel file, a KRA due,
// a headcount entry) is "<employeeId>@<what>" with type Employee, so it stays
// unique across KPIs and still resolves to its row (rowIdOf). A requisition
// gives two facts, "<id>@join" (KPIs 1, 5b) and "<id>@shortlist" (KPI 3a), so
// a dispute or flag on one never moves the other (D118). POSH complaints
// are never loaded (spec 2.1). No salary is read: payroll runs give only
// their id and date.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { HR_DEFAULT_CALENDAR, istDayKey, istTime, shiftDayKey, workingDaysBetween, type WorkCalendar } from "../calendar";
import { eodDueAt, eodDueOn } from "../eod";
import { day90Fact, kpi10Facts } from "../quality-of-hire";
import { CLOCK_LABEL, holdIntervals, isManagementClock, managementLostSpans, type ClockKind } from "../recruitment";
import {
  kraDueDayKey,
  monthPeriod,
  previousMonthKey,
  type BenchRoleFact,
  type CountFact,
  type Day90Fact,
  type DeadlineFact,
  type DisciplineActionFact,
  type DisciplineFacts,
  type ExitFact,
  type FilingFact,
  type GrievanceFact,
  type HeadcountFact,
  type HireRating,
  type OutcomeFact,
  type Ref,
  type ScorecardFacts,
  type TimeExclusion,
} from "../scorecard";
import type { HrOpsRole } from "../access";
import { loadEmployeeCalendars } from "./calendars";
import { fullName } from "./people";
import { liveGrants } from "./recruitment";
import { loadEodRoles, loadEodSettings } from "./settings";

const DAY = 86_400_000;
/** Deadline facts are loaded this far back: excluded time can move a deadline into a later month. */
export const LOOKBACK_DAYS = 120;
/** KPI 13's two reports (checklist-seed keys). */
export const REPORT_ITEM_KEYS = ["s-hiring-tracker", "s-monthly-report"] as const;
/** KPI 7a: the payroll-inputs checklist item (payroll items are checklist tasks, spec 13). */
export const PAYROLL_INPUT_ITEM_KEY = "s-payroll-inputs";
const DONE_STATUSES = ["DONE", "AUTO_DONE", "LATE_DONE"] as const;
const OPEN_TASK: ("ASSIGNED" | "ACKNOWLEDGED" | "IN_PROGRESS" | "AWAITING_INFO" | "BLOCKED" | "REOPENED")[] = ["ASSIGNED", "ACKNOWLEDGED", "IN_PROGRESS", "AWAITING_INFO", "BLOCKED", "REOPENED"];
const ACTIVE_REQ = ["APPROVED", "JD_FINALISED", "PUBLISHED", "SOURCING"] as const;
/** D104: "CRM compliance" — a record counts as kept up to date when touched within this many working days. */
export const CRM_FRESH_WORKING_DAYS = 3;

/** The row an id points at ("<rowId>@<what>" → rowId). */
export const rowIdOf = (id: string) => id.split("@")[0];
const dateKeyUtc = (d: Date) => d.toISOString().slice(0, 10);

// ------------------------------------------------------------
// Whose scorecard (D95)
// ------------------------------------------------------------
export interface ScorecardSubject {
  employeeId: string;
  userId: string;
  name: string;
  /** The employee's own company (for access checks). */
  legalEntityId: string;
  /** Companies the HR Head grant covers. */
  companies: string[];
}

/** Every HR Head grant holder with an employee record, over the companies their grant covers. */
export async function scorecardSubjects(): Promise<ScorecardSubject[]> {
  const grants = await liveGrants(["HR_HEAD"] as HrOpsRole[]);
  if (!grants.length) return [];
  const users = Array.from(new Set(grants.map((g) => g.userId)));
  const [emps, entities] = await Promise.all([
    prisma.employee.findMany({ where: { userId: { in: users }, deletedAt: null }, select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true } }),
    prisma.legalEntity.findMany({ where: { isActive: true }, select: { id: true } }),
  ]);
  return emps
    .filter((e) => e.userId)
    .map((e) => {
      const mine = grants.filter((g) => g.userId === e.userId);
      const companies = mine.some((g) => g.legalEntityId == null) ? entities.map((x) => x.id) : Array.from(new Set(mine.map((g) => g.legalEntityId!)));
      return { employeeId: e.id, userId: e.userId!, name: fullName(e), legalEntityId: e.legalEntityId, companies: companies.sort() };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function scorecardSubject(employeeId: string): Promise<ScorecardSubject | null> {
  return (await scorecardSubjects()).find((s) => s.employeeId === employeeId) ?? null;
}

// ------------------------------------------------------------
// Shared pieces
// ------------------------------------------------------------

/** The subject's approved leave as whole IST days, for HR-owned working deadlines only (D84). */
async function leaveExclusions(employeeId: string, from: Date, to: Date): Promise<TimeExclusion[]> {
  const rows = await prisma.leaveRequest.findMany({
    where: { employeeId, status: "APPROVED", startDate: { lte: to }, endDate: { gte: from } },
    select: { id: true, startDate: true, endDate: true, approverId: true, approver: { select: { userId: true } } },
  });
  return rows.map((l) => ({
    ref: { type: "LeaveRequest", id: l.id, label: `Leave ${istDayKey(l.startDate)} to ${istDayKey(l.endDate)}` },
    kind: "LEAVE" as const,
    start: istTime(istDayKey(l.startDate), "00:00"),
    end: istTime(shiftDayKey(istDayKey(l.endDate), 1), "00:00"),
    reason: "Approved leave",
    confirmedBy: l.approver?.userId ?? l.approverId ?? null,
  }));
}

/** The exclusions that overlap [from, to]. The engine also clips each one to the deadline's own window (windowStart, D117). */
const overlapping = (ex: TimeExclusion[], from: Date, to: Date | null) => ex.filter((e) => e.start < (to ?? new Date(8.64e15)) && (e.end ?? new Date(8.64e15)) > from);

/** Same rule as the required-documents checklist: a title or category that contains the name, or the other way round. */
export function docMatches(reqName: string, d: { title: string; categoryName: string | null }): boolean {
  const needle = reqName.trim().toLowerCase();
  if (!needle) return false;
  const title = d.title.toLowerCase();
  const cat = (d.categoryName ?? "").toLowerCase();
  return title.includes(needle) || needle.includes(title) || (!!cat && (cat.includes(needle) || needle.includes(cat)));
}

// ------------------------------------------------------------
// The 13 KPIs
// ------------------------------------------------------------
export interface LoadedFacts {
  facts: ScorecardFacts;
  discipline: DisciplineFacts;
}

/**
 * Facts for one subject and month, as of a moment. `asOf` is also "now" for
 * running clocks and open holds, so loading again with the same asOf gives
 * the same facts while the records are unchanged (AC 12).
 */
export async function loadScorecardFacts(subject: ScorecardSubject, periodKey: string, asOf: Date): Promise<LoadedFacts> {
  const period = monthPeriod(periodKey);
  const from = new Date(period.start.getTime() - LOOKBACK_DAYS * DAY);
  const to = period.end;
  const companies = subject.companies;
  const leave = await leaveExclusions(subject.employeeId, from, new Date(to.getTime() + 60 * DAY));

  const [recruitment, qoh, statutory, payroll, people, grievances, reports, discipline] = await Promise.all([
    recruitmentFacts(companies, from, to, asOf),
    hireFacts(subject, companies, periodKey, asOf),
    statutoryFacts(subject, companies, from, to),
    payrollFacts(subject, companies, from, to),
    peopleFacts(subject, companies, periodKey, from, to, leave),
    grievanceFacts(subject, companies, from, to, leave),
    checklistDeadlines(subject.employeeId, companies, [...REPORT_ITEM_KEYS], from, to),
    disciplineFacts(subject, periodKey, from, asOf, leave),
  ]);
  return {
    facts: {
      ...recruitment,
      ...qoh,
      ...statutory,
      ...payroll,
      ...people,
      ...grievances,
      reportSubmissions: reports,
    },
    discipline,
  };
}

/** KPIs 1, 3, 4, 5: requisitions with their management clocks (D69 spans), stage history, bench. */
async function recruitmentFacts(companies: string[], from: Date, to: Date, asOf: Date): Promise<Pick<ScorecardFacts, "positions" | "firstShortlists" | "interviewsHeld" | "offersReleased" | "offerDecisions" | "joinOutcomes" | "benchRoles" | "launchJoins">> {
  const [reqs, grants] = await Promise.all([
    prisma.recRequisition.findMany({
      where: { legalEntityId: { in: companies }, approvedAt: { not: null }, status: { not: "CANCELLED" } },
      select: {
        id: true, legalEntityId: true, band: true, ownerUserId: true, clockStartAt: true, heldAt: true, joinDueAt: true, joinedAt: true, shortlistDueAt: true, firstShortlistAt: true,
        jobOpening: { select: { postingTitle: true } },
        events: { where: { kind: { in: ["HELD", "RESUMED"] } }, select: { kind: true, createdAt: true } },
        clocks: { select: { id: true, kind: true, ownerUserId: true, dueAt: true, metAt: true, closedAt: true } },
      },
    }),
    liveGrants(["CEO", "MANAGEMENT", "DEPARTMENT_HEAD"]),
  ]);
  const positions: DeadlineFact[] = [];
  const launchJoins: DeadlineFact[] = [];
  const firstShortlists: DeadlineFact[] = [];
  for (const r of reqs) {
    const mgmt = new Set(grants.filter((g) => g.legalEntityId == null || g.legalEntityId === r.legalEntityId).map((g) => g.userId));
    const clocks = r.clocks.map((c) => ({ ...c, kind: c.kind as ClockKind, management: isManagementClock(c, { managementUserIds: mgmt, requisitionOwnerId: r.ownerUserId }) }));
    const spans = managementLostSpans(clocks, { clockStartAt: r.clockStartAt, holds: holdIntervals(r.events, r.heldAt) }, asOf);
    const exclusions: TimeExclusion[] = spans.map((s) => ({
      ref: { type: "RecManagementClock", id: s.clock.id, label: CLOCK_LABEL[s.clock.kind] },
      kind: "MANAGEMENT_DELAY",
      start: s.from,
      end: s.to,
      reason: `${CLOCK_LABEL[s.clock.kind]} past its due time`,
      confirmedBy: null,
    }));
    // D119: on hold now — the DB moves the deadlines only on resume, so the hold so far is taken off the clock.
    if (r.heldAt) exclusions.push({ ref: { type: "RecRequisition", id: r.id, label: "On hold" }, kind: "ON_HOLD", start: r.heldAt, end: null, reason: "Requisition on hold", confirmedBy: null });
    // D118: each fact has its own id, so a dispute or flag on one never moves the other.
    const ref: Ref = { type: "RecRequisition", id: `${r.id}@join`, label: r.jobOpening.postingTitle };
    const windowStart = r.clockStartAt;
    if (r.joinDueAt && r.joinDueAt >= from && r.joinDueAt < to) {
      (r.band === "LAUNCH" ? launchJoins : positions).push({ ref, companyId: r.legalEntityId, dueAt: r.joinDueAt, doneAt: r.joinedAt, timeExclusions: exclusions, windowStart });
    }
    if (r.band !== "LAUNCH" && r.shortlistDueAt && r.shortlistDueAt >= from && r.shortlistDueAt < to) {
      firstShortlists.push({ ref: { type: "RecRequisition", id: `${r.id}@shortlist`, label: `${r.jobOpening.postingTitle} — first shortlist` }, companyId: r.legalEntityId, dueAt: r.shortlistDueAt, doneAt: r.firstShortlistAt, timeExclusions: exclusions, windowStart });
    }
  }

  // Stage history of every requisition in the companies (hiring outside a requisition isn't scored).
  const companyOfReq = new Map((await prisma.recRequisition.findMany({ where: { legalEntityId: { in: companies } }, select: { id: true, legalEntityId: true } })).map((r) => [r.id, r.legalEntityId]));
  const reqIds = [...companyOfReq.keys()];
  const events = reqIds.length
    ? await prisma.recStageEvent.findMany({
        where: {
          requisitionId: { in: reqIds },
          // D120: every exit, so an offer that falls through (withdrawn, no-show, rejected) is counted.
          OR: [{ kind: "INTERVIEW_HELD" }, { toStage: { in: ["OFFER_RELEASED", "OFFER_ACCEPTED", "JOINED"] } }, { exitKind: { not: null } }],
        },
        select: { id: true, kind: true, toStage: true, exitKind: true, applicationId: true, requisitionId: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const co = (e: { requisitionId: string | null }) => (e.requisitionId ? companyOfReq.get(e.requisitionId) ?? null : null);
  const inWindow = (d: Date) => d >= from && d < to;
  const interviewsHeld: CountFact[] = events.filter((e) => e.kind === "INTERVIEW_HELD" && inWindow(e.createdAt)).map((e) => ({ ref: { type: "RecStageEvent", id: e.id, label: "Interview held" }, companyId: co(e), at: e.createdAt }));
  const offersReleased: CountFact[] = events.filter((e) => e.kind === "STAGE" && e.toStage === "OFFER_RELEASED" && inWindow(e.createdAt)).map((e) => ({ ref: { type: "RecStageEvent", id: e.id, label: "Offer released" }, companyId: co(e), at: e.createdAt }));
  const { offerDecisions, joinOutcomes } = offerOutcomes(events, co, inWindow);

  // KPI 5a: the bench at the cut-off (the end of the month, or now mid-month).
  const cutoff = new Date(Math.min(asOf.getTime(), to.getTime()));
  const roles = await prisma.recBenchRole.findMany({
    where: { active: true, OR: [{ legalEntityId: null }, { legalEntityId: { in: companies } }] },
    select: { id: true, name: true, legalEntityId: true, target: true, entries: { select: { id: true, prescreenedAt: true, removedAt: true } } },
  });
  const benchRoles: BenchRoleFact[] = roles.map((r) => ({
    ref: { type: "RecBenchRole", id: r.id, label: r.name },
    companyId: r.legalEntityId,
    target: r.target,
    activeEntries: r.entries.filter((x) => x.prescreenedAt < cutoff && (!x.removedAt || x.removedAt >= cutoff)).map((x) => ({ type: "RecBenchEntry", id: x.id })),
  }));
  return { positions, firstShortlists, interviewsHeld, offersReleased, offerDecisions, joinOutcomes, benchRoles, launchJoins };
}

/** A stage event as offerOutcomes reads it. */
export interface OfferEvent {
  id: string;
  kind: string;
  toStage: string | null;
  exitKind: string | null;
  applicationId: string | null;
  requisitionId: string | null;
  createdAt: Date;
}

const EXIT_LABEL: Record<string, string> = { OFFER_DECLINED: "Offer declined", FAILED_TO_JOIN: "Failed to join", WITHDRAWN: "Withdrew", NO_SHOW: "No-show", REJECTED: "Rejected" };

/**
 * KPI 4 (D87, D120), one decision per application, from its events in time order:
 *  (a) once an offer is released, the first of OFFER_ACCEPTED (accepted) or any
 *      exit (not accepted) decides it. An acceptance with no recorded release
 *      still counts as accepted.
 *  (b) once accepted, the first of JOINED (joined) or any exit (failed to join).
 */
export function offerOutcomes(events: OfferEvent[], companyOf: (e: OfferEvent) => string | null, inWindow: (d: Date) => boolean): { offerDecisions: OutcomeFact[]; joinOutcomes: OutcomeFact[] } {
  const offerDecisions: OutcomeFact[] = [];
  const joinOutcomes: OutcomeFact[] = [];
  const released = new Set<string>();
  const offerDone = new Set<string>();
  const accepted = new Set<string>();
  const joinDone = new Set<string>();
  const sorted = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  for (const e of sorted) {
    const app = e.applicationId;
    if (!app) continue;
    const isRelease = e.toStage === "OFFER_RELEASED";
    const isAccept = e.toStage === "OFFER_ACCEPTED";
    const isJoin = e.toStage === "JOINED";
    const isExit = !!e.exitKind;
    const exitLabel = isExit ? EXIT_LABEL[e.exitKind!] ?? `Exit (${e.exitKind})` : "";
    if (isRelease) released.add(app);
    if (!offerDone.has(app) && (isAccept || (isExit && released.has(app)))) {
      offerDone.add(app);
      if (inWindow(e.createdAt)) offerDecisions.push({ ref: { type: "RecStageEvent", id: e.id, label: isAccept ? "Offer accepted" : `${exitLabel} after the offer` }, companyId: companyOf(e), decidedAt: e.createdAt, success: isAccept });
    }
    if (isAccept) {
      accepted.add(app);
      continue;
    }
    if (accepted.has(app) && !joinDone.has(app) && (isJoin || isExit)) {
      joinDone.add(app);
      if (inWindow(e.createdAt)) joinOutcomes.push({ ref: { type: "RecStageEvent", id: e.id, label: isJoin ? "Joined" : `${exitLabel} after accepting` }, companyId: companyOf(e), decidedAt: e.createdAt, success: isJoin });
    }
  }
  return { offerDecisions, joinOutcomes };
}

/** KPI 2 (hires reaching day 90, this month and the two before) and KPI 10's reviews. The subject's own hire is never in their scorecard (D131). */
async function hireFacts(subject: ScorecardSubject, companies: string[], periodKey: string, asOf: Date): Promise<Pick<ScorecardFacts, "hiresDay90" | "probationReviews">> {
  const firstMonth = monthPeriod(previousMonthKey(previousMonthKey(periodKey)));
  const end = monthPeriod(periodKey).end;
  // Joined 90 days before the window (with a day either side for the IST/UTC date).
  const joinedFrom = new Date(firstMonth.start.getTime() - 92 * DAY);
  const joinedTo = new Date(end.getTime() - 88 * DAY);
  const links = await prisma.hrHireLink.findMany({ where: { employeeId: { not: subject.employeeId } }, select: { employeeId: true } });
  const linked = links.map((l) => l.employeeId);
  const emps = linked.length
    ? await prisma.employee.findMany({
        where: { id: { in: linked }, legalEntityId: { in: companies }, deletedAt: null, dateOfJoining: { gte: joinedFrom, lt: joinedTo } },
        select: { id: true, firstName: true, lastName: true, legalEntityId: true, dateOfJoining: true, dateOfExit: true },
      })
    : [];
  const reviews90 = emps.length
    ? await prisma.hrHireReview.findMany({ where: { employeeId: { in: emps.map((e) => e.id) }, milestoneDay: 90 }, select: { id: true, employeeId: true, overall: true, submittedAt: true } })
    : [];
  const hiresDay90: Day90Fact[] = emps.map((e) => {
    const r = reviews90.find((x) => x.employeeId === e.id);
    const f = day90Fact({
      employee: { type: "Employee", id: e.id, label: fullName(e) },
      companyId: e.legalEntityId,
      joinedAt: e.dateOfJoining!,
      exitAt: e.dateOfExit,
      review90: r ? { ref: { type: "HrHireReview", id: r.id, label: "Day-90 review" }, overall: (r.overall as HireRating | null) ?? null, submittedAt: r.submittedAt && r.submittedAt <= asOf ? r.submittedAt : null } : null,
    });
    return { ...f, ref: { ...f.ref, id: `${e.id}@day90` } };
  });

  // KPI 10: the day 30/60/90 reviews due in the lookback (documented by the end of their month).
  const reviewRows = await prisma.hrHireReview.findMany({
    where: { legalEntityId: { in: companies }, employeeId: { not: subject.employeeId }, milestoneDay: { in: [30, 60, 90] }, dueAt: { gte: new Date(end.getTime() - (LOOKBACK_DAYS + 31) * DAY), lt: end } },
    select: { id: true, employeeId: true, legalEntityId: true, milestoneDay: true, dueAt: true, submittedAt: true },
  });
  // D116: a review that fell due on or after the employee left (or was deleted) is left out.
  const reviewed = reviewRows.length ? await prisma.employee.findMany({ where: { id: { in: Array.from(new Set(reviewRows.map((r) => r.employeeId))) } }, select: { id: true, dateOfExit: true, deletedAt: true } }) : [];
  const empOf = new Map(reviewed.map((e) => [e.id, e]));
  const probationReviews = kpi10Facts(
    reviewRows.map((r) => ({
      ref: { type: "HrHireReview", id: r.id, label: `Day-${r.milestoneDay} review` },
      employeeId: r.employeeId,
      companyId: r.legalEntityId,
      milestoneDay: r.milestoneDay,
      dueAt: r.dueAt,
      submittedAt: r.submittedAt,
      employeeExitAt: empOf.get(r.employeeId)?.dateOfExit ?? null,
      employeeDeleted: !empOf.get(r.employeeId) || !!empOf.get(r.employeeId)?.deletedAt,
    })),
  );
  return { hiresDay90, probationReviews };
}

/** KPI 6: filings due (with proof) and notices received. No time is excluded (D89). */
async function statutoryFacts(_subject: ScorecardSubject, companies: string[], from: Date, to: Date): Promise<Pick<ScorecardFacts, "statutoryFilings" | "statutoryNotices">> {
  const [filings, notices] = await Promise.all([
    prisma.hrStatutoryFiling.findMany({
      where: { legalEntityId: { in: companies }, dueDate: { gte: new Date(from.getTime() - DAY), lt: to } },
      select: { id: true, legalEntityId: true, kind: true, periodKey: true, dueDate: true, filedAt: true, proofName: true, needsConfirmation: true, confirmedAt: true },
    }),
    prisma.hrStatutoryNotice.findMany({ where: { legalEntityId: { in: companies }, receivedAt: { gte: from, lt: to } }, select: { id: true, legalEntityId: true, kind: true, receivedAt: true } }),
  ]);
  const statutoryFilings: FilingFact[] = filings.map((f) => ({
    ref: { type: "HrStatutoryFiling", id: f.id, label: `${f.kind} ${f.periodKey}` },
    companyId: f.legalEntityId,
    dueAt: istTime(dateKeyUtc(f.dueDate), "23:59"),
    doneAt: f.filedAt,
    hasProof: !!f.filedAt && !!f.proofName,
    // D121: a due date the HR Head typed is not counted until management confirms it.
    ...(f.needsConfirmation && !f.confirmedAt ? { omit: { kind: "AWAITING_CONFIRMATION" as const, reason: "Due date typed by the HR Head; awaiting management confirmation" } } : {}),
  }));
  const statutoryNotices: CountFact[] = notices.map((n) => ({ ref: { type: "HrStatutoryNotice", id: n.id, label: n.kind === "PENALTY" ? "Penalty" : "Notice" }, companyId: n.legalEntityId, at: n.receivedAt }));
  return { statutoryFilings, statutoryNotices };
}

/** KPI 7: payroll inputs (the checklist item), runs and corrections after a run. No amounts are read. */
async function payrollFacts(subject: ScorecardSubject, companies: string[], from: Date, to: Date): Promise<Pick<ScorecardFacts, "payrollInputs" | "payrollRuns" | "payrollCorrections">> {
  const entities = await prisma.legalEntity.findMany({ where: { id: { in: companies } }, select: { id: true, shortCode: true } });
  const codes = entities.map((e) => e.shortCode).filter((c): c is string => !!c);
  const byCode = new Map(entities.map((e) => [e.shortCode ?? "", e.id]));
  const [payrollInputs, runs, corrections] = await Promise.all([
    checklistDeadlines(subject.employeeId, companies, [PAYROLL_INPUT_ITEM_KEY], from, to),
    codes.length ? prisma.hrPayrollRun.findMany({ where: { entityId: { in: codes } }, select: { id: true, entityId: true, label: true, createdAt: true, lockedAt: true } }) : Promise.resolve([]),
    prisma.hrPayrollCorrection.findMany({ where: { legalEntityId: { in: companies }, createdAt: { gte: from, lt: to } }, select: { id: true, legalEntityId: true, createdAt: true } }),
  ]);
  const payrollRuns: CountFact[] = runs
    .map((r) => ({ ref: { type: "HrPayrollRun", id: r.id, label: `Payroll ${r.label}` }, companyId: byCode.get(r.entityId) ?? null, at: r.lockedAt ?? r.createdAt }))
    .filter((r) => r.at >= from && r.at < to);
  const payrollCorrections: CountFact[] = corrections.map((c) => ({ ref: { type: "HrPayrollCorrection", id: c.id, label: "Payroll correction" }, companyId: c.legalEntityId, at: c.createdAt }));
  return { payrollInputs, payrollRuns, payrollCorrections };
}

/** The subject's own checklist items with these keys, due in the window. Done late or missed counts as late. */
async function checklistDeadlines(ownerEmployeeId: string, companies: string[], keys: string[], from: Date, to: Date): Promise<DeadlineFact[]> {
  const rows = await prisma.hrChecklistInstance.findMany({
    where: { ownerEmployeeId, legalEntityId: { in: companies }, item: { key: { in: keys } }, dueAt: { gte: from, lt: to } },
    select: { id: true, title: true, legalEntityId: true, dueAt: true, status: true, completedAt: true, periodKey: true },
  });
  return rows.map((r) => ({
    ref: { type: "HrChecklistInstance", id: r.id, label: `${r.title} (${r.periodKey})` },
    companyId: r.legalEntityId,
    dueAt: r.dueAt,
    doneAt: (DONE_STATUSES as readonly string[]).includes(r.status) ? r.completedAt : null,
  }));
}

/** KPIs 8, 9, 10 (inductions) and 11: joiners, KRA, headcount and exits. */
async function peopleFacts(subject: ScorecardSubject, companies: string[], periodKey: string, from: Date, to: Date, leave: TimeExclusion[]): Promise<Pick<ScorecardFacts, "joinerFiles" | "kraClosures" | "inductions" | "headcountOpening" | "headcountClosing" | "exits">> {
  const period = monthPeriod(periodKey);
  const emps = await prisma.employee.findMany({
    where: { legalEntityId: { in: companies }, deletedAt: null, OR: [{ dateOfExit: null }, { dateOfExit: { gte: new Date(from.getTime() - 62 * DAY) } }] },
    select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true, employmentType: true, dateOfJoining: true, dateOfExit: true },
  });
  const name = (e: { firstName: string; lastName: string | null }) => fullName(e);

  // KPI 8: complete personnel file within 7 days of joining (D84: leave and confirmed dependencies are excluded).
  let joinerFiles: DeadlineFact[] | undefined;
  const types = await prisma.hrRequiredDocType.findMany({ where: { active: true, mandatory: true }, select: { name: true, appliesTo: true } });
  if (types.length) {
    const joiners = emps.filter((e) => e.dateOfJoining && e.dateOfJoining >= new Date(from.getTime() - 8 * DAY) && e.dateOfJoining < to);
    const docs = joiners.length
      ? await prisma.hrDocument.findMany({
          where: { scope: "EMPLOYEE", isActive: true, employeeId: { in: joiners.map((j) => j.id) } },
          select: { employeeId: true, title: true, createdAt: true, category: { select: { name: true } } },
        })
      : [];
    joinerFiles = joiners.map((j) => {
      const needed = types.filter((t) => t.appliesTo === "ALL" || t.appliesTo === String(j.employmentType));
      const mine = docs.filter((d) => d.employeeId === j.id).map((d) => ({ title: d.title, categoryName: d.category?.name ?? null, at: d.createdAt }));
      const times = needed.map((t) => mine.filter((d) => docMatches(t.name, d)).map((d) => d.at.getTime()).sort((a, b) => a - b)[0]);
      const complete = needed.length > 0 && times.every((t) => t != null);
      const dueAt = istTime(shiftDayKey(istDayKey(j.dateOfJoining!), 7), "23:59");
      return {
        ref: { type: "Employee", id: `${j.id}@file`, label: `${name(j)} — personnel file` },
        companyId: j.legalEntityId,
        dueAt,
        doneAt: complete ? new Date(Math.max(...(times as number[]))) : needed.length ? null : j.dateOfJoining!,
        timeExclusions: overlapping(leave, j.dateOfJoining!, dueAt),
        windowStart: istTime(istDayKey(j.dateOfJoining!), "00:00"),
      };
    });
  }

  // KPI 9: a scored KRA by the 5th for every employee active the whole KRA month (D91).
  const kraMonths = [previousMonthKey(periodKey), previousMonthKey(previousMonthKey(periodKey)), previousMonthKey(previousMonthKey(previousMonthKey(periodKey)))];
  const kraFacts: DeadlineFact[] = [];
  const userIds = emps.map((e) => e.userId).filter((u): u is string => !!u);
  const [cards, kraDocs] = await Promise.all([
    userIds.length ? prisma.kraScorecard.findMany({ where: { employeeId: { in: userIds }, period: { in: kraMonths }, submittedAt: { not: null } }, select: { id: true, employeeId: true, period: true, submittedAt: true } }) : Promise.resolve([]),
    prisma.hrKraDocument.findMany({ where: { employeeId: { in: emps.map((e) => e.id) }, period: { in: kraMonths }, deletedAt: null }, select: { id: true, employeeId: true, period: true, createdAt: true } }),
  ]);
  for (const m of kraMonths) {
    const mp = monthPeriod(m);
    const dueAt = istTime(kraDueDayKey(m), "19:00");
    if (dueAt < from || dueAt >= to) continue;
    for (const e of emps) {
      const activeAll = (!e.dateOfJoining || e.dateOfJoining <= mp.start) && (!e.dateOfExit || e.dateOfExit >= mp.end);
      if (!activeAll) continue;
      const card = cards.filter((c) => c.employeeId === e.userId && c.period === m).sort((a, b) => a.submittedAt!.getTime() - b.submittedAt!.getTime())[0];
      const doc = kraDocs.filter((d) => d.employeeId === e.id && d.period === m).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
      const times = [card?.submittedAt?.getTime(), doc?.createdAt.getTime()].filter((t): t is number => t != null);
      kraFacts.push({
        ref: card ? { type: "KraScorecard", id: card.id, label: `${name(e)} — KRA ${m}` } : doc ? { type: "HrKraDocument", id: doc.id, label: `${name(e)} — KRA ${m}` } : { type: "Employee", id: `${e.id}@kra:${m}`, label: `${name(e)} — KRA ${m} (none yet)` },
        companyId: e.legalEntityId,
        dueAt,
        doneAt: times.length ? new Date(Math.min(...times)) : null,
        timeExclusions: overlapping(leave, mp.end, dueAt),
        windowStart: mp.end,
      });
    }
  }

  // KPI 10: day-1 induction tasks of onboarding journeys.
  const inductionRows = await prisma.journeyTask.findMany({
    where: { journey: { type: "ONBOARDING", employeeId: { not: subject.employeeId }, employee: { legalEntityId: { in: companies }, deletedAt: null } }, OR: [{ blocksDay1: true }, { category: { contains: "induction", mode: "insensitive" } }] },
    select: { id: true, title: true, completedAt: true, status: true, journey: { select: { targetDate: true, employee: { select: { id: true, legalEntityId: true, dateOfJoining: true } } } } },
  });
  const inductions: DeadlineFact[] = inductionRows
    .map((t) => {
      const day = t.journey.employee.dateOfJoining ?? t.journey.targetDate;
      if (!day) return null;
      return { ref: { type: "JourneyTask", id: t.id, label: t.title }, companyId: t.journey.employee.legalEntityId, dueAt: istTime(istDayKey(day), "23:59"), doneAt: t.status === "DONE" ? t.completedAt : null };
    })
    .filter((x): x is NonNullable<typeof x> => !!x && x.dueAt >= from && x.dueAt < to);

  // KPI 11: headcount at the start and end of the month, and exits (D92: no recorded type counts as voluntary).
  const activeAt = (e: (typeof emps)[number], at: Date) => (!e.dateOfJoining || e.dateOfJoining < at) && (!e.dateOfExit || e.dateOfExit >= at);
  const headcountOpening: HeadcountFact[] = emps.filter((e) => activeAt(e, period.start)).map((e) => ({ ref: { type: "Employee", id: `${e.id}@open`, label: name(e) }, companyId: e.legalEntityId }));
  const headcountClosing: HeadcountFact[] = emps.filter((e) => activeAt(e, period.end)).map((e) => ({ ref: { type: "Employee", id: `${e.id}@close`, label: name(e) }, companyId: e.legalEntityId }));
  const leavers = emps.filter((e) => e.dateOfExit && e.dateOfExit >= period.start && e.dateOfExit < period.end);
  const journeys = leavers.length
    ? await prisma.employeeJourney.findMany({ where: { employeeId: { in: leavers.map((l) => l.id) }, type: "OFFBOARDING" }, select: { id: true, employeeId: true, createdAt: true, exitInterview: { select: { id: true } } }, orderBy: { createdAt: "desc" } })
    : [];
  const details = journeys.length ? await prisma.hrExitDetail.findMany({ where: { journeyId: { in: journeys.map((j) => j.id) } }, select: { journeyId: true, exitType: true, needsConfirmation: true, confirmedAt: true } }) : [];
  const exits: ExitFact[] = leavers.map((e) => {
    const j = journeys.find((x) => x.employeeId === e.id);
    const d = j ? details.find((x) => x.journeyId === j.id) : undefined;
    // D121: an "involuntary" the HR Head recorded counts only once management confirms it.
    const unconfirmed = d?.exitType === "INVOLUNTARY" && d.needsConfirmation && !d.confirmedAt;
    return {
      ref: { type: "Employee", id: `${e.id}@exit`, label: `${name(e)} — left${unconfirmed ? " (involuntary, awaiting management confirmation: counted as a resignation)" : ""}` },
      companyId: e.legalEntityId,
      exitAt: e.dateOfExit!,
      voluntary: d?.exitType !== "INVOLUNTARY" || unconfirmed,
      exitInterview: j?.exitInterview ? { type: "ExitInterview", id: j.exitInterview.id } : null,
    };
  });
  return { joinerFiles, kraClosures: kraFacts, inductions, headcountOpening, headcountClosing, exits };
}

/** KPI 12: general grievances (7 working days) and disciplinary actions. POSH is never read (D93). */
async function grievanceFacts(subject: ScorecardSubject, companies: string[], from: Date, to: Date, leave: TimeExclusion[]): Promise<Pick<ScorecardFacts, "grievances" | "disciplinaryActions">> {
  const rows = await prisma.hrGrievance.findMany({
    // A grievance about the HR Head is not theirs to close, so not in their scorecard (spec 2.1, A1).
    where: { legalEntityId: { in: companies }, type: { in: ["GENERAL", "DISCIPLINE"] }, NOT: { aboutEmployeeId: subject.employeeId }, OR: [{ dueAt: { gte: from, lt: to } }, { raisedAt: { gte: from, lt: to } }] },
    select: { id: true, legalEntityId: true, type: true, raisedAt: true, dueAt: true, closedAt: true, outcomeNote: true, needsConfirmation: true, confirmedAt: true },
  });
  return grievanceFactsOf(rows, from, to, leave);
}

export interface GrievanceRow {
  id: string;
  legalEntityId: string;
  type: string;
  raisedAt: Date;
  dueAt: Date;
  closedAt: Date | null;
  outcomeNote: string | null;
  needsConfirmation: boolean;
  confirmedAt: Date | null;
}

/**
 * KPI 12's facts from grievance rows (pure). A DISCIPLINE entry the HR Head
 * recorded counts as a general grievance on the 7-working-day clock until
 * management confirms it is a disciplinary action (D121, review A7).
 */
export function grievanceFactsOf(rows: GrievanceRow[], from: Date, to: Date, leave: TimeExclusion[]): Pick<ScorecardFacts, "grievances" | "disciplinaryActions"> {
  const asDiscipline = (g: GrievanceRow) => g.type === "DISCIPLINE" && !(g.needsConfirmation && !g.confirmedAt);
  const grievances: GrievanceFact[] = rows
    .filter((g) => (g.type === "GENERAL" || (g.type === "DISCIPLINE" && !asDiscipline(g))) && g.dueAt >= from && g.dueAt < to)
    .map((g) => ({
      ref: { type: "HrGrievance", id: g.id, label: g.type === "DISCIPLINE" ? `Disciplinary entry ${istDayKey(g.raisedAt)} (awaiting management confirmation: on the 7-day clock)` : `Grievance raised ${istDayKey(g.raisedAt)}` },
      companyId: g.legalEntityId,
      dueAt: g.dueAt,
      doneAt: g.closedAt,
      timeExclusions: overlapping(leave, g.raisedAt, g.dueAt),
      windowStart: g.raisedAt,
    }));
  const disciplinaryActions: DisciplineActionFact[] = rows
    .filter(asDiscipline)
    .map((g) => ({ ref: { type: "HrGrievance", id: g.id, label: `Disciplinary action ${istDayKey(g.raisedAt)}` }, companyId: g.legalEntityId, at: g.raisedAt, documented: !!g.outcomeNote?.trim() }));
  return { grievances, disciplinaryActions };
}

// ------------------------------------------------------------
// Discipline indicators (8.2): shown, never scored
// ------------------------------------------------------------
async function disciplineFacts(subject: ScorecardSubject, periodKey: string, from: Date, asOf: Date, leave: TimeExclusion[]): Promise<DisciplineFacts> {
  const period = monthPeriod(periodKey);
  const [done, open, checklist, extensions, reqs, eodRoles, eodSettings, eodGrants, cals] = await Promise.all([
    prisma.hrTask.findMany({
      where: { assigneeEmployeeId: subject.employeeId, status: "COMPLETED", completedAt: { gte: from, lt: period.end } },
      select: { id: true, code: true, title: true, legalEntityId: true, assignedAt: true, currentDueAt: true, completedAt: true, events: { where: { toStatus: "SUBMITTED" }, select: { createdAt: true } }, exclusions: { select: { id: true, startedAt: true, endedAt: true, reason: true, confirmedById: true } } },
    }),
    prisma.hrTask.findMany({ where: { assigneeEmployeeId: subject.employeeId, status: { in: OPEN_TASK } }, select: { id: true, code: true, title: true, legalEntityId: true, events: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } } }),
    prisma.hrChecklistInstance.findMany({ where: { ownerEmployeeId: subject.employeeId, periodEndsAt: { gt: period.start, lte: period.end } }, select: { id: true, title: true, legalEntityId: true, periodEndsAt: true, status: true } }),
    prisma.hrTaskExtension.findMany({ where: { status: "APPROVED", task: { assigneeEmployeeId: subject.employeeId } }, select: { id: true, taskId: true, decidedAt: true, task: { select: { code: true, legalEntityId: true } } } }),
    prisma.recRequisition.findMany({ where: { ownerUserId: subject.userId, status: { in: [...ACTIVE_REQ] } }, select: { id: true, legalEntityId: true, approvedAt: true, jobOpening: { select: { postingTitle: true } } } }),
    loadEodRoles(),
    loadEodSettings(),
    prisma.hrOpsRoleGrant.findMany({ where: { userId: subject.userId, revokedAt: null }, select: { role: true } }),
    loadEmployeeCalendars([subject.employeeId], period.start, period.end),
  ]);
  const cal: WorkCalendar = cals.get(subject.employeeId) ?? HR_DEFAULT_CALENDAR;

  const tasks: DeadlineFact[] = done.map((t) => {
    const accepted = t.events.map((e) => e.createdAt).filter((d) => !t.completedAt || d <= t.completedAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? t.completedAt;
    const deps: TimeExclusion[] = t.exclusions.map((x) => ({ ref: { type: "HrTaskExclusion", id: x.id }, kind: "EXTERNAL_DEPENDENCY", start: x.startedAt, end: x.endedAt, reason: x.reason, confirmedBy: x.confirmedById }));
    return { ref: { type: "HrTask", id: t.id, label: `${t.code} ${t.title}` }, companyId: t.legalEntityId, dueAt: t.currentDueAt, doneAt: accepted, timeExclusions: [...deps, ...overlapping(leave, t.assignedAt, accepted)], windowStart: t.assignedAt };
  });

  // CRM compliance (D104): open tasks and running requisitions touched within N working days.
  const lastActivity = reqs.length ? await prisma.recStageEvent.groupBy({ by: ["requisitionId"], where: { requisitionId: { in: reqs.map((r) => r.id) }, meaningful: true }, _max: { createdAt: true } }) : [];
  const fresh = (last: Date | null | undefined) => !!last && workingDaysBetween(cal, last, asOf) < CRM_FRESH_WORKING_DAYS;
  const crm = [
    ...open.map((t) => ({ ref: { type: "HrTask", id: t.id, label: `${t.code} ${t.title}` }, companyId: t.legalEntityId, fresh: fresh(t.events[0]?.createdAt) })),
    ...reqs.map((r) => {
      const last = [r.approvedAt, lastActivity.find((x) => x.requisitionId === r.id)?._max.createdAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
      return { ref: { type: "RecRequisition", id: r.id, label: r.jobOpening.postingTitle }, companyId: r.legalEntityId, fresh: fresh(last) };
    }),
  ];

  // End-of-day reports: one per due day up to asOf (only for people who write one).
  let eod: DeadlineFact[] = [];
  if (eodGrants.some((g) => eodRoles.includes(g.role as HrOpsRole))) {
    const days: string[] = [];
    for (let d = istDayKey(period.start); istTime(d, "00:00") < period.end && eodDueAt(d, eodSettings) <= asOf; d = shiftDayKey(d, 1)) if (eodDueOn(cal, d)) days.push(d);
    const reports = await prisma.hrEodReport.findMany({ where: { employeeId: subject.employeeId, dayKey: { in: days } }, select: { id: true, dayKey: true, legalEntityId: true, submittedAt: true } });
    eod = days.map((d) => {
      const r = reports.find((x) => x.dayKey === d);
      return { ref: r ? { type: "HrEodReport", id: r.id, label: `Report ${d}` } : { type: "Employee", id: `${subject.employeeId}@eod:${d}`, label: `Report ${d} (missing)` }, companyId: r?.legalEntityId ?? subject.legalEntityId, dueAt: eodDueAt(d, eodSettings), doneAt: r?.submittedAt ?? null };
    });
  }

  const byTask = new Map<string, { task: Ref; companyId: string | null; extensions: Ref[]; lastAt: Date }>();
  for (const x of extensions) {
    const cur = byTask.get(x.taskId) ?? { task: { type: "HrTask", id: x.taskId, label: x.task.code }, companyId: x.task.legalEntityId, extensions: [], lastAt: new Date(0) };
    cur.extensions.push({ type: "HrTaskExtension", id: x.id });
    if (x.decidedAt && x.decidedAt > cur.lastAt) cur.lastAt = x.decidedAt;
    byTask.set(x.taskId, cur);
  }

  return {
    tasks,
    checklist: checklist.map((c) => ({ ref: { type: "HrChecklistInstance", id: c.id, label: c.title }, companyId: c.legalEntityId, periodEndsAt: c.periodEndsAt, status: c.status as "OPEN" | "DONE" | "AUTO_DONE" | "LATE_DONE" | "MISSED" })),
    crm,
    eod,
    extensions: [...byTask.values()],
  };
}

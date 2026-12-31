// ============================================================
// Reports (spec 11): build a report for one viewer, the default schedules,
// and the scheduled runs (from the HR-ops tick, behind the "reports" switch).
//
//  • A run is stored once per schedule and period (HrReportRun's unique key),
//    so a tick that runs twice delivers once (spec 2.4, AC 13).
//  • The run stores each figure's value and sorted record ids (runDigest) and
//    whether the report reconciled with its records (reconcileReport). A run
//    that does not reconcile is stored as FAILED, nothing is sent and admins
//    are alerted once. A report that could not be built is not stored, so the
//    next tick retries it (D173).
//  • The message is a title and a link, never a figure (spec 2.4). The link
//    builds the report for whoever opens it, with their own permissions.
//  • No backfill: a run more than 24 hours late is skipped (it shows as
//    missing in the run history; management can save one on demand).
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { reportSystemFailure } from "@/lib/ops-alert";
import type { HrOpsRole, Viewer } from "../access";
import { HR_DEFAULT_CALENDAR, type WorkCalendar } from "../calendar";
import { ATTENTION_DEFAULTS, type DateRange, type MetricKey } from "../dashboards";
import {
  REPORTS,
  REPORT_BY_KEY,
  buildReport,
  deliveryKey,
  deliveryMessage,
  lastScheduledRun,
  nextRuns,
  rangeForRun,
  reconcileReport,
  recipientGrantMatches,
  reportAsOf,
  resolveRecipients,
  runDigest,
  type Frequency,
  type ReportKey,
  type ReportModel,
  type ScheduleRule,
  type TableKey,
} from "../reports";
import { ATTENTION_FACTS, factsFor, loadDashboardFacts, loadDashboardOptions, type FactName, type Loaded } from "./dashboard-data";
import { liveGrants } from "./recruitment";

const HOUR = 3_600_000;
/** D162: a run more than this late is not sent (no backfill after an outage). */
export const MAX_LATE_MS = 24 * HOUR;

/** The facts each report table reads, beyond its metrics. */
const TABLE_FACTS: Record<TableKey, FactName[]> = {
  tasks_by_person: ["tasks"],
  overdue_tasks: ["tasks"],
  missed_checklist: ["checklist"],
  missed_by_person: ["checklist"],
  approvals_overdue: ["approvals"],
  open_positions: ["requisitions"],
  by_source: ["recEvents"],
  delay_reasons: ["delayFlags", "requisitions"],
  stuck_by_stage: ["applications"],
  attention: ATTENTION_FACTS,
  scorecards: ["scorecards"],
  quality_measures: ["hires"],
  quality_by_source: ["hires"],
  quality_by_recruiter: ["hires"],
  exits: ["people"],
  headcount_by_department: ["people"],
  late_tasks: ["tasks"],
  repeated_extensions: ["tasks"],
  reopened_repeatedly: ["tasks"],
  integrity_flags: ["integrityFlags"],
};

/** Every fact list a report reads. */
export function reportNeeds(key: ReportKey): { need: FactName[]; scorecard: boolean } {
  const def = REPORT_BY_KEY[key];
  const metrics = def.sections.flatMap((s) => s.metrics ?? []) as MetricKey[];
  const tables = def.sections.flatMap((s) => s.tables ?? []);
  const need = Array.from(new Set([...factsFor(metrics), ...tables.flatMap((t) => TABLE_FACTS[t])]));
  return { need, scorecard: def.sections.some((s) => (s.kpis ?? []).length > 0) };
}

/** Build one report for one viewer and period, from fresh facts (writes nothing). */
export async function buildReportFor(viewer: Viewer, key: ReportKey, range: DateRange, asOf: Date): Promise<{ model: ReportModel | null; loaded: Loaded }> {
  const { need, scorecard } = reportNeeds(key);
  const [loaded, opts] = await Promise.all([loadDashboardFacts({ viewer, range, asOf, need, scorecardFacts: scorecard }), loadDashboardOptions()]);
  const model = buildReport(key, viewer, loaded.facts, { range, asOf }, { settings: opts.settings, attention: opts.attention ?? ATTENTION_DEFAULTS, calendarFor: loaded.calendarFor, departmentLabel: loaded.departmentLabel });
  return { model, loaded };
}

/** The viewer a scheduled run is built for: a CEO grant scoped to the schedule's company (all companies when it has none). */
export function systemViewer(legalEntityId: string | null): Viewer {
  return {
    userId: "system:hr-reports",
    employeeId: null,
    grants: [{ role: "CEO", legalEntityId, departmentId: null, location: null }],
    isSuperAdmin: false,
    bootstrapOpen: false,
    managedEmployeeIds: new Set(),
  };
}

// ------------------------------------------------------------
// Schedules
// ------------------------------------------------------------
export interface ScheduleRow {
  id: string;
  reportKey: string;
  legalEntityId: string | null;
  frequency: string;
  weekday: number | null;
  monthDay: number | null;
  time: string;
  workingDaysOnly: boolean;
  recipientRoles: string[];
  recipientUserIds: string[];
  channels: string[];
  active: boolean;
}

export const ruleOf = (s: Pick<ScheduleRow, "frequency" | "weekday" | "monthDay" | "time" | "workingDaysOnly">): ScheduleRule => ({
  frequency: s.frequency as Frequency,
  time: s.time,
  weekday: s.frequency === "WEEKLY" ? s.weekday ?? undefined : undefined,
  monthDay: s.frequency === "MONTHLY" ? s.monthDay ?? undefined : undefined,
  workingDaysOnly: s.workingDaysOnly,
});

/**
 * D155: the default schedules, one per report for every company, created once
 * (never overwriting an edited one). The core five are on; the rest stay off
 * until management switches them on. In-app only until the owner answers
 * owner question 47 (email).
 */
export async function seedReportSchedules(actorId: string | null): Promise<number> {
  // One seeder at a time (a page view and a tick can race): schedules are never
  // deleted, so a duplicate would deliver every report twice for good.
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hr-ops:report-schedule-seed'))`;
    const have = new Set((await tx.hrReportSchedule.findMany({ where: { legalEntityId: null }, select: { reportKey: true } })).map((r) => r.reportKey));
    const missing = REPORTS.filter((r) => !have.has(r.key));
    for (const r of missing) {
      await tx.hrReportSchedule.create({
        data: {
          reportKey: r.key,
          legalEntityId: null,
          frequency: r.schedule.frequency,
          weekday: r.schedule.weekday ?? null,
          monthDay: r.schedule.monthDay ?? null,
          time: r.schedule.time,
          workingDaysOnly: r.schedule.workingDaysOnly,
          recipientRoles: r.recipients,
          recipientUserIds: [],
          channels: ["IN_APP"],
          active: r.activeByDefault,
          createdById: actorId,
          updatedById: actorId,
        },
      });
    }
    return missing.length;
  });
}

/** The HR calendar with the holidays that apply to every company (or to this one): when a scheduled run moves. */
export async function scheduleCalendar(legalEntityId: string | null, around: Date): Promise<WorkCalendar> {
  const hol = await prisma.holiday.findMany({
    where: { date: { gte: new Date(around.getTime() - 45 * 24 * HOUR), lte: new Date(around.getTime() + 120 * 24 * HOUR) }, location: null, OR: [{ legalEntityId: null }, ...(legalEntityId ? [{ legalEntityId }] : [])] },
    select: { date: true },
  });
  return { ...HR_DEFAULT_CALENDAR, holidays: hol.map((h) => h.date.toISOString().slice(0, 10)) };
}

/** The next run times of a schedule (for the editor). */
export async function upcomingRuns(s: ScheduleRow, now: Date, count = 3): Promise<Date[]> {
  return nextRuns(ruleOf(s), now, count, await scheduleCalendar(s.legalEntityId, now));
}

/**
 * Active users holding the schedule's recipient roles, plus the named users
 * (D175). An all-company schedule reaches holders in any company; a company's
 * schedule reaches holders for that company or for all companies. Department-
 * or location-scoped holders are included: the message is only a link, and
 * the report it opens shows each reader only what their grant covers.
 */
export async function recipientsOf(s: Pick<ScheduleRow, "legalEntityId" | "recipientRoles" | "recipientUserIds">): Promise<string[]> {
  const roles = s.recipientRoles as HrOpsRole[];
  const grants = roles.length ? await liveGrants(roles) : [];
  const holders = grants.filter((g) => recipientGrantMatches(s.legalEntityId, g.legalEntityId));
  const named = s.recipientUserIds.length ? (await prisma.user.findMany({ where: { id: { in: s.recipientUserIds }, isActive: true }, select: { id: true } })).map((u) => u.id) : [];
  return resolveRecipients(roles, holders, named);
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/**
 * Store a run (append-only). Returns null when the same schedule and period
 * already has one (a second tick). Only a report that was built is stored:
 * FAILED means it did not reconcile with its records (D173); a report that
 * could not be built is not stored, so the next tick tries again.
 */
export async function recordRun(p: { scheduleId: string | null; key: ReportKey; legalEntityId: string | null; range: DateRange; runFor: Date; asOf: Date; model: ReportModel; recipients: string[]; actorId: string | null }) {
  const errors = reconcileReport(p.model);
  try {
    return await prisma.hrReportRun.create({
      data: {
        scheduleId: p.scheduleId,
        reportKey: p.key,
        legalEntityId: p.legalEntityId,
        rangeKind: p.range.kind,
        rangeKey: p.range.key,
        runFor: p.runFor,
        status: errors.length ? "FAILED" : "OK",
        recipientUserIds: errors.length ? [] : p.recipients,
        digest: { asOf: p.asOf.toISOString(), figures: runDigest(p.model) } as Prisma.InputJsonValue,
        reconcileErrors: errors as Prisma.InputJsonValue,
        error: null,
        createdById: p.actorId,
      },
    });
  } catch (e) {
    if (isUnique(e)) return null;
    throw e;
  }
}

/** Alert admins once per schedule, period and kind of problem (an audit row marks it sent). */
async function alertOnce(scheduleId: string, rangeKey: string, kind: string, alert: { title: string; detail: string; actionUrl: string }): Promise<void> {
  const field = `${kind}|${rangeKey}`.slice(0, 190);
  if (await prisma.hrOpsAuditEvent.findFirst({ where: { entityType: "HrReportSchedule", entityId: scheduleId, action: "RUN_ALERT", field }, select: { id: true } })) return;
  await prisma.hrOpsAuditEvent.create({ data: { entityType: "HrReportSchedule", entityId: scheduleId, action: "RUN_ALERT", field, newValue: alert.title.slice(0, 500), source: "SYSTEM" } });
  await reportSystemFailure({ area: "HR reports", ...alert });
}

/**
 * The scheduled runs (every tick while the "reports" switch is on). Each due
 * schedule is built for the system viewer of its company, stored once, and
 * announced to its recipients through the outbox (title and link only).
 */
export async function runReportSchedules(
  now: Date,
  // onlyIds and build are for tests: their own schedules only, and a builder that fails on purpose (R1).
  opts: { onlyIds?: string[]; build?: typeof buildReportFor } = {},
): Promise<{ reportRuns: number; reportDeliveries: number; reportFailures: number }> {
  const build = opts.build ?? buildReportFor;
  if (!(await prisma.hrReportSchedule.count())) await seedReportSchedules(null);
  const schedules = await prisma.hrReportSchedule.findMany({ where: { active: true, ...(opts.onlyIds ? { id: { in: opts.onlyIds } } : {}) }, orderBy: { createdAt: "asc" } });
  let runs = 0;
  let deliveries = 0;
  let failures = 0;
  for (const s of schedules) {
    const key = s.reportKey as ReportKey;
    if (!Object.hasOwn(REPORT_BY_KEY, key)) continue;
    const due = lastScheduledRun(ruleOf(s), now, await scheduleCalendar(s.legalEntityId, now));
    if (!due || now.getTime() - due.at.getTime() > MAX_LATE_MS) continue;
    const runFor = due.at;
    // D174: the period comes from the scheduled day, not the day a holiday moved the run to.
    const range = rangeForRun(key, runFor, due.nominalDay);
    const announceIfOk = async (run: { id: string; status: string; recipientUserIds: string[] }) =>
      run.status === "OK" ? announce(run.id, s.id, key, range, run.recipientUserIds, s.channels, now) : 0;
    const done = await prisma.hrReportRun.findUnique({ where: { scheduleId_rangeKind_rangeKey: { scheduleId: s.id, rangeKind: range.kind, rangeKey: range.key } }, select: { id: true, status: true, recipientUserIds: true } });
    if (done) {
      // D173: a stop between storing and announcing loses nothing — the outbox key makes this a no-op when already queued.
      deliveries += await announceIfOk(done);
      continue;
    }
    // D176: "today" figures of a past period are as of its end, not as of now.
    const asOf = reportAsOf(range, now);
    let model: ReportModel | null = null;
    try {
      model = (await build(systemViewer(s.legalEntityId), key, range, asOf)).model;
    } catch (e) {
      // Nothing stored: the next tick tries again (until 24 hours late).
      failures++;
      await alertOnce(s.id, range.key, "BUILD_ERROR", {
        title: `${REPORT_BY_KEY[key].title} could not be built`,
        detail: `${range.label}: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}. Nothing was stored or sent; the next run of the HR job tries again.`,
        actionUrl: `/hr-ops/reports/${key}`,
      });
      continue;
    }
    if (!model) continue;
    const recipients = await recipientsOf(s);
    const run = await recordRun({ scheduleId: s.id, key, legalEntityId: s.legalEntityId, range, runFor, asOf, model, recipients, actorId: null });
    if (!run) {
      // Another tick stored it first: make sure its messages are queued.
      const other = await prisma.hrReportRun.findUnique({ where: { scheduleId_rangeKind_rangeKey: { scheduleId: s.id, rangeKind: range.kind, rangeKey: range.key } }, select: { id: true, status: true, recipientUserIds: true } });
      if (other) deliveries += await announceIfOk(other);
      continue;
    }
    runs++;
    if (run.status !== "OK") {
      failures++;
      await alertOnce(s.id, range.key, "NOT_RECONCILED", {
        title: `${REPORT_BY_KEY[key].title} did not match its records`,
        detail: `Run ${run.id} (${range.label}) was stored as failed and not sent. ${(run.reconcileErrors as string[]).slice(0, 3).join("; ")}`,
        actionUrl: `/hr-ops/reports/${key}`,
      });
      continue;
    }
    if (!run.recipientUserIds.length) {
      await alertOnce(s.id, range.key, "NO_RECIPIENTS", {
        title: `${REPORT_BY_KEY[key].title} has nobody to send to`,
        detail: `${range.label}: nobody holds the schedule's roles (${s.recipientRoles.join(", ") || "none"}) and no person is named. The run is stored; add a recipient on the reports page.`,
        actionUrl: "/hr-ops/reports",
      });
      continue;
    }
    deliveries += await announceIfOk(run);
  }
  return { reportRuns: runs, reportDeliveries: deliveries, reportFailures: failures };
}

/** One outbox row per recipient and channel; the key (reports.ts deliveryKey) makes a repeat harmless. */
export async function announce(runId: string, scheduleId: string, key: ReportKey, range: DateRange, recipients: string[], channels: string[], now: Date): Promise<number> {
  const msg = deliveryMessage(key, range);
  const chans = channels.filter((c): c is "IN_APP" | "EMAIL" => c === "IN_APP" || c === "EMAIL");
  const rows = recipients.flatMap((userId) =>
    chans.map((channel) => ({
      dedupeKey: deliveryKey({ scheduleId, reportKey: key, range, recipientUserId: userId, channel }),
      userId,
      channel,
      priority: "NORMAL",
      kind: "REPORT",
      entityType: "HrReportRun",
      entityId: runId,
      title: msg.title.slice(0, 200),
      link: msg.link,
      nextAttemptAt: now,
    })),
  );
  if (!rows.length) return 0;
  return (await prisma.hrOpsDelivery.createMany({ data: rows, skipDuplicates: true })).count;
}

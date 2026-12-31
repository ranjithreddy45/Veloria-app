"use server";

// ============================================================
// HR-ops reports (spec 11): the list of reports a person may open, one report
// built for them (screen, CSV, print), the schedules and run history
// (management), and the recruitment costs behind cost per hire.
//
// Behind the "reports" switch. A report is built for the person who opens
// it, so figures they may not see are left out and named, never shown. Every
// view and download is logged by id (spec 2.1). Schedule changes and costs
// are audited; costs are append-only (a correction is a reversing row). All
// exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { HR_OPS_ROLES, canAdministerHrOps, holds, holdsAnywhere, type HrOpsRole } from "@/lib/hr-ops/access";
import { istDayKey } from "@/lib/hr-ops/calendar";
import { COST_ROLES, isDayKey } from "@/lib/hr-ops/dashboards";
import { rangeOf } from "@/lib/hr-ops/dashboard-query";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { COST_EARLIEST_DAY, COST_KINDS, REPORT_BY_KEY, REPORT_KEYS, canViewReport, checkRecipientRoles, checkSchedule, defaultRange, isReportKey, reportAsOf, reportRowRefs, reportToCsv, reportsFor, type ReportKey, type ReportModel } from "@/lib/hr-ops/reports";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, logConfidentialView, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { logRefViews } from "@/lib/hr-ops/server/dashboard-data";
import { buildReportFor, recordRun, ruleOf, seedReportSchedules, upcomingRuns, type ScheduleRow } from "@/lib/hr-ops/server/report-jobs";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("reports"))) return no("Reports are switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

// A7: an enum over the eleven keys, so "constructor" or "__proto__" is refused rather than looked up.
const reportKey = z.enum(REPORT_KEYS);
const ID = z.string().regex(/^[\w-]{1,64}$/);

// ------------------------------------------------------------
// The list and one report
// ------------------------------------------------------------
export async function listReports() {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const mine = reportsFor(ctx.viewer).map((r) => ({ key: r.key, title: r.title, purpose: r.purpose, period: r.period }));
  return ok({ reports: mine, canManage: canAdministerHrOps(ctx.viewer), canSeeRuns: canAdministerHrOps(ctx.viewer) || holdsAnywhere(ctx.viewer, ["AUDITOR", "CEO", "MANAGEMENT"]), canSeeCosts: holdsAnywhere(ctx.viewer, COST_ROLES) });
}

async function buildFor(ctx: HrOpsContext, key: ReportKey, rangeText: string | undefined): Promise<Result<ReportModel>> {
  if (!canViewReport(ctx.viewer, key)) return no("This report is not available to you.");
  const now = new Date();
  const range = rangeOf(rangeText) ?? defaultRange(key, now);
  // D176: a past period is built as of its end, as the scheduled run was.
  const { model } = await buildReportFor(ctx.viewer, key, range, reportAsOf(range, now));
  if (!model) return no("This report is not available to you.");
  return ok(model);
}

export async function getReport(key: string, range?: string): Promise<Result<ReportModel>> {
  const s = await start();
  if (!s.success) return s;
  const k = reportKey.safeParse(key);
  if (!k.success || (range != null && (typeof range !== "string" || range.length > 40))) return no("Invalid request.");
  const r = await buildFor(s.data, k.data as ReportKey, range);
  if (r.success) {
    await logConfidentialView(s.data.userId, "HrReport", [`${r.data.key}:${r.data.range.kind}:${r.data.range.key}`], "Report viewed");
    // A3: and the confidential records its tables list, by kind (spec 2.1).
    await logRefViews(s.data.userId, reportRowRefs(r.data), `Report: ${r.data.key} ${r.data.range.key}`);
  }
  return r;
}

/** The report as CSV (Excel opens it; D153). The download is logged. */
export async function getReportCsv(key: string, range?: string): Promise<Result<{ filename: string; csv: string }>> {
  const s = await start();
  if (!s.success) return s;
  const k = reportKey.safeParse(key);
  if (!k.success || (range != null && (typeof range !== "string" || range.length > 40))) return no("Invalid request.");
  const r = await buildFor(s.data, k.data as ReportKey, range);
  if (!r.success) return r;
  await writeHrOpsAudit({ entityType: "HrReport", entityId: r.data.key, action: "EXPORTED", newValue: { range: `${r.data.range.kind}:${r.data.range.key}`, figures: Object.keys(r.data.metrics).length }, actorId: s.data.userId });
  return ok({ filename: `${r.data.key}-${r.data.range.key}.csv`, csv: reportToCsv(r.data) });
}

/** Management: keep this report in the run history (what it counted, by id). */
export async function saveReportRun(key: string, range?: string): Promise<Result<{ id: string; status: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management saves report runs.");
  const k = reportKey.safeParse(key);
  if (!k.success) return no("Invalid request.");
  const r = await buildFor(ctx, k.data as ReportKey, range);
  if (!r.success) return r;
  try {
    const run = await recordRun({ scheduleId: null, key: r.data.key, legalEntityId: null, range: r.data.range, runFor: new Date(), asOf: new Date(r.data.generatedAt), model: r.data, recipients: [], actorId: ctx.userId });
    if (!run) return no("Already saved.");
    await writeHrOpsAudit({ entityType: "HrReportRun", entityId: run.id, action: "CREATED", newValue: { reportKey: run.reportKey, range: `${run.rangeKind}:${run.rangeKey}`, status: run.status }, actorId: ctx.userId });
    revalidatePath(`/hr-ops/reports/${key}`);
    return ok({ id: run.id, status: run.status });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrReportRun", entityId: key }));
  }
}

// ------------------------------------------------------------
// Schedules and run history
// ------------------------------------------------------------
export interface ScheduleView extends ScheduleRow {
  title: string;
  next: string[];
  /** The roles that can open the report: the only roles a schedule may send it to (A9). */
  audience: HrOpsRole[];
  /** Management of the schedule's company (or all-company management) may change it. */
  canEdit: boolean;
}

export async function getSchedules(): Promise<Result<ScheduleView[]>> {
  const s = await start();
  if (!s.success) return s;
  const v = s.data.viewer;
  const admin = canAdministerHrOps(v);
  const auditor = holdsAnywhere(v, ["AUDITOR"]);
  if (!admin && !auditor && !holdsAnywhere(v, ["CEO", "MANAGEMENT"])) return no("Only management and auditors see report schedules.");
  if (admin) await seedReportSchedules(s.data.userId);
  const companyMgmt = (id: string | null) => id != null && holds(v, ["CEO", "MANAGEMENT"], { legalEntityId: id });
  const all = await prisma.hrReportSchedule.findMany({ orderBy: { createdAt: "asc" } });
  // Company-scoped management sees all-company schedules (read-only) and its own companies' schedules.
  const rows = admin || auditor ? all : all.filter((r) => r.legalEntityId == null || companyMgmt(r.legalEntityId));
  const now = new Date();
  const out: ScheduleView[] = [];
  for (const r of rows) {
    if (!isReportKey(r.reportKey)) continue;
    const def = REPORT_BY_KEY[r.reportKey];
    out.push({ ...r, title: def.title, audience: def.audience, canEdit: admin || companyMgmt(r.legalEntityId), next: r.active ? (await upcomingRuns(r, now)).map((d) => d.toISOString()) : [] });
  }
  return ok(out);
}

const scheduleInput = z.object({
  id: ID,
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
  time: z.string().max(5),
  weekday: z.number().int().min(0).max(6).nullable(),
  monthDay: z.number().int().min(1).max(28).nullable(),
  workingDaysOnly: z.boolean(),
  recipientRoles: z.array(z.enum(HR_OPS_ROLES)).max(9),
  recipientUserIds: z.array(ID).max(50),
  channels: z.array(z.enum(["IN_APP", "EMAIL"])).min(1).max(2),
  active: z.boolean(),
});

export async function saveSchedule(input: z.input<typeof scheduleInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = scheduleInput.safeParse(input);
  if (!p.success) return no("Invalid schedule.");
  const d = { ...p.data, weekday: p.data.frequency === "WEEKLY" ? p.data.weekday : null, monthDay: p.data.frequency === "MONTHLY" ? p.data.monthDay : null };
  const bad = checkSchedule(ruleOf(d));
  if (bad) return no(bad);
  const before = await prisma.hrReportSchedule.findUnique({ where: { id: d.id } });
  if (!before || !isReportKey(before.reportKey)) return no("Not found.");
  // Management of the schedule's own company may change it; an all-company schedule needs all-company management.
  const mayChange = canAdministerHrOps(ctx.viewer) || (before.legalEntityId != null && holds(ctx.viewer, ["CEO", "MANAGEMENT"], { legalEntityId: before.legalEntityId }));
  if (!mayChange) return no("Only management changes report schedules.");
  const roleProblem = checkRecipientRoles(before.reportKey, d.recipientRoles);
  if (roleProblem) return no(roleProblem);
  if (d.recipientUserIds.length) {
    const found = await prisma.user.count({ where: { id: { in: d.recipientUserIds }, isActive: true } });
    if (found !== new Set(d.recipientUserIds).size) return no("Every named recipient must be an active user.");
  }
  if (!d.recipientRoles.length && !d.recipientUserIds.length && d.active) return no("A schedule that is on needs at least one recipient.");
  const data = { frequency: d.frequency, time: d.time, weekday: d.weekday, monthDay: d.monthDay, workingDaysOnly: d.workingDaysOnly, recipientRoles: d.recipientRoles, recipientUserIds: Array.from(new Set(d.recipientUserIds)), channels: Array.from(new Set(d.channels)), active: d.active };
  try {
    await prisma.hrReportSchedule.update({ where: { id: d.id }, data: { ...data, updatedById: ctx.userId } });
    const old = { frequency: before.frequency, time: before.time, weekday: before.weekday, monthDay: before.monthDay, workingDaysOnly: before.workingDaysOnly, recipientRoles: before.recipientRoles, recipientUserIds: before.recipientUserIds, channels: before.channels, active: before.active };
    await writeHrOpsAudit({ entityType: "HrReportSchedule", entityId: d.id, action: "SCHEDULE_SET", oldValue: old, newValue: data, actorId: ctx.userId });
    revalidatePath("/hr-ops/reports");
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrReportSchedule", entityId: d.id }));
  }
}

export async function listReportRuns(key?: string) {
  const s = await start();
  if (!s.success) return s;
  if (!canAdministerHrOps(s.data.viewer) && !holdsAnywhere(s.data.viewer, ["AUDITOR"])) return no("Only management and auditors see the run history.");
  if (key != null && !reportKey.safeParse(key).success) return no("Invalid request.");
  const rows = await prisma.hrReportRun.findMany({
    where: key ? { reportKey: key } : {},
    orderBy: { createdAt: "desc" },
    take: 60,
    select: { id: true, scheduleId: true, reportKey: true, rangeKind: true, rangeKey: true, runFor: true, status: true, recipientUserIds: true, reconcileErrors: true, createdAt: true },
  });
  return ok(rows.map((r) => ({ ...r, title: isReportKey(r.reportKey) ? REPORT_BY_KEY[r.reportKey].title : r.reportKey, reconcileErrors: (r.reconcileErrors as string[]) ?? [] })));
}

// ------------------------------------------------------------
// Recruitment costs (cost per hire, spec 10.2). Never salaries or offers.
// ------------------------------------------------------------
const RECORDERS: HrOpsRole[] = ["CEO", "MANAGEMENT", "HR_HEAD"];

export async function listRecruitmentCosts() {
  const s = await start();
  if (!s.success) return s;
  const v = s.data.viewer;
  if (!holdsAnywhere(v, COST_ROLES)) return no("Recruitment costs are for management, the HR head and auditors.");
  const all = v.grants.some((g) => COST_ROLES.includes(g.role) && g.legalEntityId == null);
  const companies = Array.from(new Set(v.grants.filter((g) => COST_ROLES.includes(g.role) && g.legalEntityId).map((g) => g.legalEntityId!)));
  const rows = await prisma.hrRecruitmentCost.findMany({ where: all ? {} : { legalEntityId: { in: companies } }, orderBy: [{ incurredOn: "desc" }, { createdAt: "desc" }], take: 300 });
  const [entities, reqs] = await Promise.all([
    prisma.legalEntity.findMany({ where: { isActive: true, ...(all ? {} : { id: { in: companies } }) }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.recRequisition.findMany({ where: { ...(all ? {} : { legalEntityId: { in: companies } }), status: { notIn: ["CANCELLED"] } }, select: { id: true, legalEntityId: true, jobOpening: { select: { postingTitle: true } } }, orderBy: { raisedAt: "desc" }, take: 200 }),
  ]);
  if (rows.length) await logConfidentialView(s.data.userId, "HrRecruitmentCost", rows.map((r) => r.id), "Recruitment costs");
  const reversed = new Set(rows.map((r) => r.reversesId).filter((x): x is string => !!x));
  return ok({
    rows: rows.map((r) => ({ id: r.id, legalEntityId: r.legalEntityId, requisitionId: r.requisitionId, kind: r.kind, amount: Number(r.amount), incurredOn: r.incurredOn.toISOString().slice(0, 10), note: r.note, reversesId: r.reversesId, reversed: reversed.has(r.id), canReverse: !r.reversesId && !reversed.has(r.id) && holds(v, RECORDERS, { legalEntityId: r.legalEntityId }) })),
    companies: entities.map((e) => ({ id: e.id, label: e.name, canRecord: holds(v, RECORDERS, { legalEntityId: e.id }) })),
    requisitions: reqs.map((r) => ({ id: r.id, legalEntityId: r.legalEntityId, label: r.jobOpening.postingTitle })),
  });
}

const costInput = z.object({
  legalEntityId: ID,
  requisitionId: ID.nullable(),
  kind: z.enum(COST_KINDS),
  amount: z.number().positive().max(100_000_000),
  // A8: a real calendar day, not before COST_EARLIEST_DAY (the future is refused below, in IST).
  incurredOn: z.string().refine((d) => isDayKey(d) && d >= COST_EARLIEST_DAY),
  note: z.string().trim().min(5).max(500),
});

export async function recordRecruitmentCost(input: z.input<typeof costInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = costInput.safeParse(input);
  if (!p.success) return no(`Enter the company, kind, an amount above zero, a real date from ${COST_EARLIEST_DAY} on and a short note (at least 5 characters).`);
  if (!holds(ctx.viewer, RECORDERS, { legalEntityId: p.data.legalEntityId })) return no("Only management and the HR head record recruitment costs for this company.");
  if (p.data.incurredOn > istDayKey(new Date())) return no("A cost can't be dated in the future.");
  if (p.data.requisitionId) {
    const req = await prisma.recRequisition.findUnique({ where: { id: p.data.requisitionId }, select: { legalEntityId: true } });
    if (!req || req.legalEntityId !== p.data.legalEntityId) return no("That requisition is not in this company.");
  }
  try {
    const row = await prisma.hrRecruitmentCost.create({
      data: { legalEntityId: p.data.legalEntityId, requisitionId: p.data.requisitionId, kind: p.data.kind, amount: p.data.amount.toFixed(2), incurredOn: new Date(`${p.data.incurredOn}T00:00:00Z`), note: p.data.note, recordedById: ctx.userId },
    });
    await writeHrOpsAudit({ entityType: "HrRecruitmentCost", entityId: row.id, action: "CREATED", newValue: { kind: row.kind, amount: p.data.amount, incurredOn: p.data.incurredOn, requisitionId: row.requisitionId }, actorId: ctx.userId });
    revalidatePath("/hr-ops/recruitment/costs");
    return ok({ id: row.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrRecruitmentCost", entityId: p.data.legalEntityId }));
  }
}

const reverseInput = z.object({ id: ID, note: z.string().trim().min(5).max(500) });

/** A correction: a reversing row of the opposite amount (the original stays, D157). */
export async function reverseRecruitmentCost(input: z.input<typeof reverseInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = reverseInput.safeParse(input);
  if (!p.success) return no("Say why the cost is reversed (at least 5 characters).");
  const orig = await prisma.hrRecruitmentCost.findUnique({ where: { id: p.data.id } });
  if (!orig) return no("Not found.");
  if (!holds(ctx.viewer, RECORDERS, { legalEntityId: orig.legalEntityId })) return no("Only management and the HR head correct recruitment costs for this company.");
  try {
    const row = await prisma.hrRecruitmentCost.create({
      data: { legalEntityId: orig.legalEntityId, requisitionId: orig.requisitionId, kind: orig.kind, amount: orig.amount.negated(), incurredOn: orig.incurredOn, note: p.data.note, reversesId: orig.id, recordedById: ctx.userId },
    });
    await writeHrOpsAudit({ entityType: "HrRecruitmentCost", entityId: row.id, action: "REVERSED", oldValue: { id: orig.id, amount: Number(orig.amount) }, reason: p.data.note, actorId: ctx.userId });
    revalidatePath("/hr-ops/recruitment/costs");
    return ok({ id: row.id });
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrRecruitmentCost", entityId: orig.id }));
  }
}

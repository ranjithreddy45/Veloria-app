"use server";

// ============================================================
// HR-ops dashboards (spec 10): the HR home, the recruitment dashboard, the
// "Management Attention Required" panel, the individual view, and the
// drill-down that lists exactly the records a number counts (AC 17).
//
// Behind the "dashboards" switch. Every number is computed on the server by
// the one metric registry (src/lib/hr-ops/dashboards.ts) from facts the
// viewer may see; spec 2.1 restrictions (no salary, grievances by code only
// and never to the person concerned, POSH only for the committee, no conflict
// item to the matched person) are applied before anything is counted. Views
// of confidential records (candidates, costs, scorecards, grievances) are
// logged with ids only. All exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { canAdministerHrOps, holdsAnywhere, type HrOpsRole } from "@/lib/hr-ops/access";
import {
  ATTENTION_ROLES,
  FILTER_LOCATION_RE,
  RECRUIT_READ,
  attentionPanel,
  canSeeHrDashboard,
  checkAttentionSettings,
  checkDashboardSettings,
  computeMetric,
  countsOnly,
  describeMetric,
  drillRecords,
  hrDashboard,
  individualView,
  isReadOnlyViewer,
  parseDrillQuery,
  recruitmentDashboard,
  recruitmentForViewer,
  type AttentionSettings,
  type DashboardFilter,
  type DashboardSettings,
  type MetricKey,
  type MetricValue,
} from "@/lib/hr-ops/dashboards";
import { cleanSavedQuery, parseFilterQuery, plainQuery, type RawQuery } from "@/lib/hr-ops/dashboard-query";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { recordsToCsv } from "@/lib/hr-ops/reports";
import type { Ref } from "@/lib/hr-ops/scorecard";
import { getHrOpsContext, isHrOpsFlagOn, logConfidentialView, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { ATTENTION_FACTS, factsFor, loadDashboardFacts, loadDashboardOptions, logRefViews, type FactName, type Loaded } from "@/lib/hr-ops/server/dashboard-data";
import { fullName } from "@/lib/hr-ops/server/people";
import { SETTING_KEYS } from "@/lib/hr-ops/server/settings";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("dashboards"))) return no("Dashboards are switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

/**
 * A2 (D182): a figure opens its records when either switch is on — the
 * dashboards link to it, and so do the reports' figures.
 */
async function startDrill(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  const [dash, reports] = await Promise.all([isHrOpsFlagOn("dashboards"), isHrOpsFlagOn("reports")]);
  if (!dash && !reports) return no("Dashboards and reports are switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const rawQuery = z.preprocess(plainQuery, z.record(z.string(), z.union([z.string().max(200), z.array(z.string().max(200)).max(60)]).optional()));
const metricKeys = (ms: MetricValue[]) => ms.map((m) => m.key);
/** Confidential kinds of record (spec 2.1): a view of them is logged by id. */
const CONFIDENTIAL_SENSITIVITY = new Set(["CANDIDATE", "COST", "PERFORMANCE", "GRIEVANCE"]);

export interface FilterOptions {
  companies: { id: string; label: string }[];
  departments: { id: string; label: string }[];
  people: { id: string; label: string }[];
  /** Work locations on the records this viewer can see (R8). */
  locations: string[];
}

async function filterOptions(ctx: HrOpsContext, loaded: Loaded): Promise<FilterOptions> {
  const all = ctx.viewer.grants.some((g) => g.legalEntityId == null);
  const ids = Array.from(new Set(ctx.viewer.grants.map((g) => g.legalEntityId).filter((x): x is string => !!x)));
  const [companies, departments] = await Promise.all([
    prisma.legalEntity.findMany({ where: { isActive: true, ...(all ? {} : { id: { in: ids } }) }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const people = new Map<string, string>();
  for (const list of [loaded.facts.tasks, loaded.facts.checklist, loaded.facts.eod] as ({ employeeId: string; label?: string }[] | undefined)[]) for (const x of list ?? []) if (x.label) people.set(x.employeeId, x.label);
  const locations = new Set<string>();
  for (const list of Object.values(loaded.facts)) if (Array.isArray(list)) for (const x of list as { location?: string | null }[]) if (typeof x?.location === "string" && FILTER_LOCATION_RE.test(x.location.trim())) locations.add(x.location.trim());
  return {
    companies: companies.map((c) => ({ id: c.id, label: c.name })),
    departments: departments.map((d) => ({ id: d.id, label: d.name })),
    people: [...people].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    locations: [...locations].sort((a, b) => a.localeCompare(b)),
  };
}

async function compute(ctx: HrOpsContext, q: RawQuery, need: FactName[], defaultKind: "DAY" | "WEEK" | "MONTH" = "MONTH") {
  const now = new Date();
  const parsed = parseFilterQuery(q, now, defaultKind);
  const filter: DashboardFilter = { range: parsed.range, asOf: now, ...parsed.dims };
  const [loaded, opts] = await Promise.all([loadDashboardFacts({ viewer: ctx.viewer, range: parsed.range, asOf: now, need }), loadDashboardOptions()]);
  return { filter, loaded, opts, rangeFallback: parsed.rangeFallback };
}

// ------------------------------------------------------------
// 10.1 The HR management dashboard
// ------------------------------------------------------------
export async function getHrDashboard(q: RawQuery = {}) {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = rawQuery.safeParse(q);
  if (!p.success) return no("Invalid filter.");
  if (!canSeeHrDashboard(ctx.viewer)) return no("The HR dashboard is for management, HR and managers. Your own figures are under My HR view.");
  const hrMetrics = ["tasks_assigned", "tasks_due_today", "tasks_completed", "tasks_completed_on_time", "tasks_on_time_rate", "tasks_pending", "tasks_overdue", "tasks_high_priority_pending", "tasks_awaiting_approval", "tasks_rejected_reopened", "tasks_without_updates", "tasks_blocked", "checklist_daily_completion", "checklist_missed", "crm_compliance", "recruitment_activity_today", "eod_on_time", "approvals_overdue"] as MetricKey[];
  const attention = holdsAnywhere(ctx.viewer, ATTENTION_ROLES);
  const need = Array.from(new Set([...factsFor(hrMetrics), "scorecards" as FactName, ...(attention ? ATTENTION_FACTS : [])]));
  const { filter, loaded, opts, rangeFallback } = await compute(ctx, p.data, need);
  const full = hrDashboard(ctx.viewer, loaded.facts, filter, { settings: opts.settings, calendarFor: loaded.calendarFor, attention: opts.attention, attentionTop: 3 });
  // A6: any figure the viewer may count but not open leaves the server as counts only.
  const model = { ...full, headline: full.headline.map(countsOnly), detail: full.detail.map(countsOnly) };
  if (model.performance.length) await logConfidentialView(ctx.userId, "HrScorecardSnapshot", model.performance.map((x) => x.current?.ref.id).filter((x): x is string => !!x), "HR dashboard");
  // A3: the attention items on the home page name grievances, conflicts and scorecards — logged by id, by kind.
  await logRefViews(ctx.userId, model.attentionFirst.flatMap((i) => i.refs), "HR dashboard: attention items");
  return ok({ model, options: await filterOptions(ctx, loaded), canSeeAttention: attention, rangeFallback, metrics: metricKeys([...model.headline, ...model.detail]) });
}

// ------------------------------------------------------------
// 10.2 Recruitment
// ------------------------------------------------------------
export async function getRecruitmentDashboard(q: RawQuery = {}) {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = rawQuery.safeParse(q);
  if (!p.success) return no("Invalid filter.");
  if (!holdsAnywhere(ctx.viewer, RECRUIT_READ)) return no("The recruitment dashboard is for management, HR, recruiters, auditors and department heads.");
  const recMetrics = ["rec_open_positions", "rec_days_open", "rec_overdue_positions", "rec_candidates_sourced", "rec_shortlisted", "rec_interviews_scheduled", "rec_interviews_conducted", "rec_no_shows", "rec_offers_released", "rec_offers_accepted", "rec_joined", "rec_failed_to_join", "rec_time_to_hire", "rec_cost_per_hire", "rec_delay_reasons", "rec_stuck"] as MetricKey[];
  const { filter, loaded, opts, rangeFallback } = await compute(ctx, p.data, factsFor(recMetrics));
  const full = recruitmentDashboard(ctx.viewer, loaded.facts, filter, { settings: opts.settings, calendarFor: loaded.calendarFor });
  // A6 (D180): a viewer who may not open candidates gets counts only — no names or ids leave the server.
  const model = recruitmentForViewer(ctx.viewer, full);
  const cost = model.detail.find((m) => m.key === "rec_cost_per_hire");
  if (cost) await logConfidentialView(ctx.userId, "HrRecruitmentCost", cost.refs.filter((r) => r.type === "HrRecruitmentCost").map((r) => r.id), "Recruitment dashboard: cost per hire");
  // A3: the by-source table lists candidates (when the viewer may open them).
  await logRefViews(ctx.userId, model.bySource.flatMap((r) => [...r.sourced, ...r.shortlisted, ...r.offersAccepted, ...r.joined]), "Recruitment dashboard: by source");
  return ok({ model, options: await filterOptions(ctx, loaded), rangeFallback });
}

// ------------------------------------------------------------
// 10.3 Management Attention Required
// ------------------------------------------------------------
export async function getAttentionPanel(q: RawQuery = {}) {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = rawQuery.safeParse(q);
  if (!p.success) return no("Invalid filter.");
  if (!holdsAnywhere(ctx.viewer, ATTENTION_ROLES)) return no("The attention panel is for the CEO and management (auditors read it).");
  const { filter, loaded, opts } = await compute(ctx, p.data, ATTENTION_FACTS);
  const panel = attentionPanel(ctx.viewer, loaded.facts, filter.asOf, { settings: opts.attention, calendarFor: loaded.calendarFor, filter });
  const confidential = panel.items.flatMap((i) => i.refs).filter((r) => ["HrGrievance", "HrScorecardSnapshot", "RecConflict"].includes(r.type));
  if (confidential.length) await logRefViews(ctx.userId, confidential, "Management attention panel");
  return ok({ panel, readOnly: isReadOnlyViewer(ctx.viewer) || panel.readOnly, settings: opts.attention, options: await filterOptions(ctx, loaded) });
}

// ------------------------------------------------------------
// 10.4 The individual view
// ------------------------------------------------------------
export async function getIndividualView(employeeId: string | null, q: RawQuery = {}) {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = rawQuery.safeParse(q);
  const id = employeeId ?? ctx.viewer.employeeId;
  if (!p.success || !id || !/^[\w-]{1,64}$/.test(id)) return no(employeeId ? "Invalid request." : "Your login is not linked to an employee record, so there is no personal view.");
  const emp = await prisma.employee.findFirst({ where: { id, deletedAt: null }, select: { id: true, userId: true, firstName: true, lastName: true, legalEntityId: true, departmentId: true } });
  if (!emp) return no("Not available.");
  const need: FactName[] = ["tasks", "checklist", "eod", "requisitions", "scorecards", ...(ctx.viewer.employeeId === emp.id && ctx.viewer.managedEmployeeIds.size ? (["people"] as FactName[]) : [])];
  const { filter, loaded, opts } = await compute(ctx, p.data, need);
  const view = individualView(ctx.viewer, { employeeId: emp.id, userId: emp.userId, companyId: emp.legalEntityId, departmentId: emp.departmentId, label: fullName(emp) }, loaded.facts, filter, { settings: opts.settings, calendarFor: loaded.calendarFor });
  if (!view.allowed) return no("Not available: you see your own view, your team's, or everyone's with an HR read role.");
  view.metrics = view.metrics.map(countsOnly);
  if (view.scorecard?.current && !view.self) await logConfidentialView(ctx.userId, "HrScorecardSnapshot", [view.scorecard.current.ref.id], "Individual view");
  return ok({ view, filter });
}

// ------------------------------------------------------------
// Drill-down (spec 10.5, AC 17): exactly the records the number counted
// ------------------------------------------------------------
export interface DrillResult {
  metric: ReturnType<typeof describeMetric>;
  value: MetricValue | null;
  /** Null = the viewer may see the count but not open the records (D151). */
  records: { ref: Ref; sample: number | null }[] | null;
  filter: DashboardFilter;
  group: string | null;
  previous: boolean;
}

export async function getMetricRecords(search: string): Promise<Result<DrillResult>> {
  const s = await startDrill();
  if (!s.success) return s;
  const ctx = s.data;
  if (typeof search !== "string" || search.length > 4000) return no("Invalid request.");
  let q;
  try {
    q = parseDrillQuery(search);
  } catch {
    return no("This link is not a dashboard figure.");
  }
  const now = new Date();
  const filter: DashboardFilter = { ...q.filter, asOf: now };
  const [loaded, opts] = await Promise.all([loadDashboardFacts({ viewer: ctx.viewer, range: filter.range, asOf: now, need: factsFor([q.metric]) }), loadDashboardOptions()]);
  const m = computeMetric(q.metric, ctx.viewer, loaded.facts, filter, { settings: opts.settings, calendarFor: loaded.calendarFor });
  const d = describeMetric(q.metric);
  if (!m) return no("This figure is not available to you.");
  const refs = drillRecords(m, q);
  // A3: grouped by record type (a figure can list more than one kind of record).
  if (refs && CONFIDENTIAL_SENSITIVITY.has(d.sensitivity)) await logRefViews(ctx.userId, refs, `Drill-down: ${q.metric}`, null);
  const sample = (r: Ref) => m.samples.find((x) => x.ref.type === r.type && x.ref.id === r.id)?.value ?? null;
  return ok({ metric: d, value: m, records: refs ? refs.map((r) => ({ ref: r, sample: sample(r) })) : null, filter, group: q.group ?? null, previous: !!q.previous });
}

/** The drill-down list as CSV (the same records; logged as an export). */
export async function getMetricRecordsCsv(search: string): Promise<Result<{ filename: string; csv: string }>> {
  const r = await getMetricRecords(search);
  if (!r.success) return r;
  if (!r.data.value || !r.data.records) return no("Counts only for your role: there are no records to download.");
  const m: MetricValue = { ...r.data.value, refs: r.data.records.map((x) => x.ref) };
  const ctx = await getHrOpsContext();
  if (ctx) await writeHrOpsAudit({ entityType: "HrMetric", entityId: r.data.metric.key, action: "EXPORTED", newValue: { records: m.refs.length, range: `${r.data.filter.range.kind}:${r.data.filter.range.key}` }, actorId: ctx.userId });
  return ok({ filename: `${r.data.metric.key}-${r.data.filter.range.key}.csv`, csv: recordsToCsv(m) });
}

// ------------------------------------------------------------
// Saved views (a person's own filters)
// ------------------------------------------------------------
const PAGES = ["home", "recruitment", "attention"] as const;

export async function listSavedViews(page: string) {
  const s = await start();
  if (!s.success) return s;
  if (!(PAGES as readonly string[]).includes(page)) return no("Invalid request.");
  const rows = await prisma.hrSavedView.findMany({ where: { userId: s.data.userId, page }, orderBy: { name: "asc" }, select: { id: true, name: true, query: true } });
  return ok(rows);
}

const saveViewInput = z.object({ page: z.enum(PAGES), name: z.string().trim().min(1).max(60), query: z.string().max(2000) });
export async function saveView(input: z.input<typeof saveViewInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const p = saveViewInput.safeParse(input);
  if (!p.success) return no("Give the view a name (up to 60 characters).");
  const query = cleanSavedQuery(p.data.query, new Date());
  if (!query) return no("This filter can't be saved.");
  if ((await prisma.hrSavedView.count({ where: { userId: s.data.userId } })) >= 50) return no("You can keep up to 50 saved views. Remove one first.");
  const row = await prisma.hrSavedView.create({ data: { userId: s.data.userId, page: p.data.page, name: p.data.name, query } });
  revalidatePath("/hr-ops");
  return ok({ id: row.id });
}

export async function deleteView(id: string): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id)) return no("Invalid request.");
  // Only the owner's own view (spec: owner only).
  const r = await prisma.hrSavedView.deleteMany({ where: { id, userId: s.data.userId } });
  if (!r.count) return no("Not found.");
  revalidatePath("/hr-ops");
  return ok(true);
}

// ------------------------------------------------------------
// Thresholds (management; audited)
// ------------------------------------------------------------
/**
 * A10 (D183, as D130): management reads and saves the thresholds while the
 * dashboards switch is still off, so they can set them before switch-on. With
 * the switch on, the HR head and auditors read them too. Only management saves.
 */
export async function getDashboardSettings(): Promise<Result<{ dashboards: DashboardSettings; attention: AttentionSettings; canEdit: boolean }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  const admin = canAdministerHrOps(ctx.viewer);
  const on = await isHrOpsFlagOn("dashboards");
  if (!admin && !on) return no("Dashboards are switched off.");
  if (!admin && !holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD", "AUDITOR"] as HrOpsRole[])) return no("Only management, the HR head and auditors see these thresholds.");
  await ensureHrOpsGuards(prisma);
  const o = await loadDashboardOptions();
  return ok({ dashboards: o.settings, attention: o.attention, canEdit: admin });
}

const dashInput = z.object({ freshWorkingDays: z.number().int(), stuckAfterDays: z.number().int(), repeatedExtensions: z.number().int() });
const attnInput = z.object({
  criticalOverdueWorkingDays: z.number().int(),
  highPriorityNoUpdateWorkingDays: z.number().int(),
  repeatedExtensions: z.number().int(),
  lookbackDays: z.number().int(),
  attendancePendingHours: z.number().int(),
  qualityDropPp: z.number(),
  qualityMinSample: z.number().int(),
  qualityWindowMonths: z.number().int(),
  scoreDropPoints: z.number(),
});

export async function saveDashboardSettings(input: { dashboards: z.input<typeof dashInput>; attention: z.input<typeof attnInput> }): Promise<Result<true>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  // The switch or an administrator (D183): only administrators save, so they may also save while it is off (D130).
  if (!canAdministerHrOps(ctx.viewer)) return no((await isHrOpsFlagOn("dashboards")) ? "Only management can change these thresholds." : "Dashboards are switched off.");
  await ensureHrOpsGuards(prisma);
  const d = dashInput.safeParse(input?.dashboards);
  const a = attnInput.safeParse(input?.attention);
  if (!d.success || !a.success) return no("Invalid settings.");
  const bad = checkDashboardSettings(d.data) ?? checkAttentionSettings(a.data);
  if (bad) return no(bad);
  const before = await loadDashboardOptions();
  await prisma.$transaction([
    prisma.hrOpsSetting.upsert({ where: { key: SETTING_KEYS.dashboards }, create: { key: SETTING_KEYS.dashboards, value: d.data }, update: { value: d.data } }),
    prisma.hrOpsSetting.upsert({ where: { key: SETTING_KEYS.attention }, create: { key: SETTING_KEYS.attention, value: a.data }, update: { value: a.data } }),
  ]);
  await writeHrOpsAudit({ entityType: "HrOpsSetting", entityId: SETTING_KEYS.dashboards, action: "SETTING_SET", oldValue: before.settings, newValue: d.data, actorId: ctx.userId });
  await writeHrOpsAudit({ entityType: "HrOpsSetting", entityId: SETTING_KEYS.attention, action: "SETTING_SET", oldValue: before.attention, newValue: a.data, actorId: ctx.userId });
  revalidatePath("/hr-ops");
  revalidatePath("/hr-ops/attention");
  return ok(true);
}

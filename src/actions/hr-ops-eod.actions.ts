"use server";

// ============================================================
// HR-ops end-of-day report (spec 7): the writer's form (system-filled, HR
// adds only explanations), submit-and-lock, appended corrections, and the
// day view for managers and management. Server-checked access throughout.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ownedAccess, type HrOpsRole } from "@/lib/hr-ops/access";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { HR_DEFAULT_CALENDAR, istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { dayLabel, eodDueAt, eodDueOn, needsExplanation, type EodSnapshot } from "@/lib/hr-ops/eod";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { loadEmployeeCalendars } from "@/lib/hr-ops/server/calendars";
import { buildEodSnapshot } from "@/lib/hr-ops/server/eod-data";
import { eodFirstDays, eodWriters } from "@/lib/hr-ops/server/eod-runner";
import { autoCompleteChecklists } from "@/lib/hr-ops/server/checklists";
import { fullName } from "@/lib/hr-ops/server/people";
import { loadEodRoles, loadEodSettings } from "@/lib/hr-ops/server/settings";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

/** How far back a missing report can still be written (late). */
const LATE_DAYS = 7;

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("eod"))) return no("The daily report is switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day an EOD page shows, decided one way for both the writer's card and the
 * team card so the two always agree (JOURNEY_AUDIT #12): any real day up to
 * today, else today. Only the last LATE_DAYS days can still be written; an
 * older day is read-only.
 */
function pickEodDay(dayKey: string | null | undefined, today: string): { day: string; writable: boolean } {
  const day = dayKey && DAY_RE.test(dayKey) && dayKey <= today ? dayKey : today;
  return { day, writable: day >= shiftDayKey(today, -LATE_DAYS) };
}

export interface EodReportView {
  id: string;
  employeeId: string;
  name: string;
  dayKey: string;
  label: string;
  dueAt: string;
  submittedAt: string;
  late: boolean;
  generated: EodSnapshot;
  explanation: string | null;
  supportNeeded: string | null;
  otherWork: string | null;
  appendices: { id: string; note: string; by: string; at: string }[];
  canAppend: boolean;
}

async function reportView(ctx: HrOpsContext, id: string): Promise<EodReportView | null> {
  const r = await prisma.hrEodReport.findUnique({
    where: { id },
    include: { employee: { select: { firstName: true, lastName: true } }, appendices: { orderBy: { createdAt: "asc" } } },
  });
  if (!r) return null;
  const access = ownedAccess(ctx.viewer, { ownerEmployeeId: r.employeeId, legalEntityId: r.legalEntityId });
  if (!access.canView) return null;
  const actors = r.appendices.length ? await prisma.user.findMany({ where: { id: { in: r.appendices.map((a) => a.actorId) } }, select: { id: true, name: true } }) : [];
  return {
    id: r.id, employeeId: r.employeeId, name: fullName(r.employee), dayKey: r.dayKey, label: dayLabel(r.dayKey), dueAt: r.dueAt.toISOString(),
    submittedAt: r.submittedAt.toISOString(), late: r.submittedAt > r.dueAt, generated: r.generated as unknown as EodSnapshot,
    explanation: r.explanation, supportNeeded: r.supportNeeded, otherWork: r.otherWork,
    appendices: r.appendices.map((a) => ({ id: a.id, note: a.note, by: actors.find((u) => u.id === a.actorId)?.name ?? "—", at: a.createdAt.toISOString() })),
    canAppend: access.isOwner || access.isManagement,
  };
}

export interface MyEod {
  isWriter: boolean;
  dayKey: string;
  /** False for a day older than LATE_DAYS: it can be looked at, not written. */
  writable: boolean;
  label: string;
  due: boolean;
  dueAt: string;
  report: EodReportView | null;
  preview: EodSnapshot | null;
  explanationRequired: boolean;
  recent: { dayKey: string; label: string; due: boolean; submitted: boolean; late: boolean; beforeDeadline: boolean }[];
}

/** The viewer's report for a day (today by default): the locked report if submitted, else the system-filled preview. */
export async function getMyEod(dayKey?: string | null): Promise<Result<MyEod>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const now = new Date();
  const today = istDayKey(now);
  const { day, writable } = pickEodDay(dayKey, today);
  const settings = await loadEodSettings();
  const roles = await loadEodRoles();
  const isWriter = !!ctx.viewer.employeeId && ctx.viewer.grants.some((g) => roles.includes(g.role));
  const base = { isWriter, dayKey: day, writable, label: dayLabel(day), dueAt: eodDueAt(day, settings).toISOString() };
  if (!isWriter || !ctx.viewer.employeeId) return ok({ ...base, due: false, report: null, preview: null, explanationRequired: false, recent: [] });
  const me = ctx.viewer.employeeId;
  const days = Array.from({ length: LATE_DAYS + 1 }, (_, i) => shiftDayKey(today, -i));
  // An older, read-only day widens the calendar window so "due that day" still reads holidays and leave.
  const calFrom = Math.min(now.getTime() - (LATE_DAYS + 2) * 86_400_000, new Date(`${day}T00:00:00+05:30`).getTime() - 86_400_000);
  const [cals, reports] = await Promise.all([
    loadEmployeeCalendars([me], new Date(calFrom), new Date(now.getTime() + 15 * 86_400_000)),
    prisma.hrEodReport.findMany({ where: { employeeId: me, dayKey: { in: writable ? days : [...days, day] } }, select: { id: true, dayKey: true, submittedAt: true, dueAt: true } }),
  ]);
  const cal = cals.get(me) ?? HR_DEFAULT_CALENDAR;
  // Nothing is owed for a day before the report started for this person.
  const firstDay = (await eodFirstDays()).get(me) ?? "";
  const dueOn = (d: string) => d >= firstDay && eodDueOn(cal, d);
  const mine = reports.find((r) => r.dayKey === day);
  const report = mine ? await reportView(ctx, mine.id) : null;
  const preview = mine || !writable ? null : await buildEodSnapshot({ employeeId: me, userId: ctx.userId, dayKey: day, now, cal });
  return ok({
    ...base,
    due: dueOn(day),
    report,
    preview,
    explanationRequired: preview ? needsExplanation(preview) : false,
    recent: days.map((d) => {
      const r = reports.find((x) => x.dayKey === d);
      return { dayKey: d, label: dayLabel(d), due: dueOn(d), submitted: !!r, late: !!r && r.submittedAt > r.dueAt, beforeDeadline: now < eodDueAt(d, settings) };
    }),
  });
}

const SubmitSchema = z.object({
  explanation: z.string().trim().max(4000).optional().nullable(),
  supportNeeded: z.string().trim().max(2000).optional().nullable(),
  otherWork: z.string().trim().max(4000).optional().nullable(),
});

/** Submit and lock the day's report. The system part is built here on the server, never taken from the browser. */
export async function submitEod(dayKey: string, input: z.input<typeof SubmitSchema>): Promise<Result<{ id: string; late: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = SubmitSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the fields.");
  const me = ctx.viewer.employeeId;
  if (!me) return no("Your login isn't linked to an employee record.");
  const roles = await loadEodRoles();
  if (!ctx.viewer.grants.some((g) => roles.includes(g.role as HrOpsRole))) return no("You don't write a daily report.");
  const now = new Date();
  const today = istDayKey(now);
  if (!DAY_RE.test(dayKey) || dayKey > today || dayKey < shiftDayKey(today, -LATE_DAYS)) return no(`Reports can be written for today and the last ${LATE_DAYS} days.`);
  const cal = (await loadEmployeeCalendars([me], new Date(now.getTime() - (LATE_DAYS + 2) * 86_400_000), new Date(now.getTime() + 15 * 86_400_000))).get(me) ?? HR_DEFAULT_CALENDAR;
  if (!eodDueOn(cal, dayKey)) return no(`No report is due on ${dayLabel(dayKey)} — it's a day off, a holiday or leave.`);
  const settings = await loadEodSettings();
  const emp = await prisma.employee.findUnique({ where: { id: me }, select: { legalEntityId: true } });
  if (!emp) return no("Employee record not found.");
  const generated = await buildEodSnapshot({ employeeId: me, userId: ctx.userId, dayKey, now, cal });
  const explanation = p.data.explanation?.trim() || null;
  if (needsExplanation(generated) && (!explanation || explanation.length < 5)) return no("Some items are overdue, missed or still open — explain them briefly.");
  let id: string;
  const dueAt = eodDueAt(dayKey, settings);
  try {
    const r = await prisma.hrEodReport.create({
      data: {
        employeeId: me, legalEntityId: emp.legalEntityId, dayKey, dueAt, generated: generated as unknown as Prisma.InputJsonValue,
        explanation, supportNeeded: p.data.supportNeeded?.trim() || null, otherWork: p.data.otherWork?.trim() || null, submittedById: ctx.userId,
      },
      select: { id: true, submittedAt: true },
    });
    id = r.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return no("You've already submitted this day's report — add a correction instead.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrEodReport", entityId: `${me}:${dayKey}` }));
  }
  await writeHrOpsAudit({ entityType: "HrEodReport", entityId: id, action: "EOD_SUBMITTED", newValue: { dayKey }, actorId: ctx.userId });
  // Let the "submit the end-of-day report" checklist item complete now, not at the next tick.
  if (await isHrOpsFlagOn("checklists")) await autoCompleteChecklists(new Date()).catch((e) => console.error("[HR_OPS_EOD] auto", e));
  revalidatePath("/hr-ops/eod");
  revalidatePath("/hr-ops/checklists");
  revalidatePath("/my-work");
  return ok({ id, late: now > dueAt });
}

/** Corrections are appended, never edited in (spec 7): the writer, or management. */
export async function appendEodCorrection(reportId: string, note: string): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const view = await reportView(ctx, reportId);
  if (!view) return no("Report not found, or you don't have access to it.");
  if (!view.canAppend) return no("Only the writer or management adds a correction.");
  const text = typeof note === "string" ? note.trim() : "";
  if (text.length < 3 || text.length > 2000) return no("Write the correction (3 to 2,000 characters).");
  const a = await prisma.hrEodAppendix.create({ data: { reportId, note: text, actorId: ctx.userId }, select: { id: true } });
  await writeHrOpsAudit({ entityType: "HrEodReport", entityId: reportId, action: "EOD_CORRECTION", newValue: { appendixId: a.id }, actorId: ctx.userId });
  revalidatePath(`/hr-ops/eod/${reportId}`);
  return ok({ id: a.id });
}

export async function getEodReport(id: string): Promise<Result<EodReportView>> {
  const s = await start();
  if (!s.success) return s;
  const v = await reportView(s.data, id);
  return v ? ok(v) : no("Report not found, or you don't have access to it.");
}

export interface EodDay {
  dayKey: string;
  label: string;
  /** The day's deadline hasn't passed yet: a report not in yet is "not yet due", not missing. */
  beforeDeadline: boolean;
  rows: { employeeId: string; name: string; due: boolean; reportId: string | null; submittedAt: string | null; late: boolean }[];
}

/** One day across the writers this viewer may see: who was due, who submitted, who was late (spec 7: management's consolidated view). */
export async function getEodDay(dayKey?: string | null): Promise<Result<EodDay | null>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const now = new Date();
  const today = istDayKey(now);
  const { day } = pickEodDay(dayKey, today);
  const writers = (await eodWriters()).filter((w) => w.employeeId !== ctx.viewer.employeeId && ownedAccess(ctx.viewer, { ownerEmployeeId: w.employeeId, legalEntityId: w.homeEntityId }).canView);
  if (!writers.length) return ok(null);
  const dayStart = new Date(`${day}T00:00:00+05:30`);
  const [cals, reports] = await Promise.all([
    loadEmployeeCalendars(writers.map((w) => w.employeeId), new Date(dayStart.getTime() - 86_400_000), new Date(dayStart.getTime() + 2 * 86_400_000)),
    prisma.hrEodReport.findMany({ where: { dayKey: day, employeeId: { in: writers.map((w) => w.employeeId) } }, select: { id: true, employeeId: true, submittedAt: true, dueAt: true } }),
  ]);
  const settings = await loadEodSettings();
  return ok({
    dayKey: day,
    label: dayLabel(day),
    beforeDeadline: now < eodDueAt(day, settings),
    rows: writers
      .map((w) => {
        const r = reports.find((x) => x.employeeId === w.employeeId);
        return { employeeId: w.employeeId, name: w.name, due: eodDueOn(cals.get(w.employeeId) ?? HR_DEFAULT_CALENDAR, day), reportId: r?.id ?? null, submittedAt: r?.submittedAt.toISOString() ?? null, late: !!r && r.submittedAt > r.dueAt };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
  });
}

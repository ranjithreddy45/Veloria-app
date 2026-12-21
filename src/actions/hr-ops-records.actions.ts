"use server";

// ============================================================
// The records the scorecard reads that HR keeps by hand (spec 13 minimums):
// statutory filings (filed once, with proof) and notices, corrections after a
// payroll run (no amounts), grievances, exit types and probation decisions.
// Checks the "scorecard" switch and record access on the server. Payroll
// corrections need the payroll permission, grievances their own (spec 2.1);
// POSH complaints only the Internal Committee — they are never listed to
// anyone else and never read by the scorecard. Every change is audited.
// All exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { canAdministerHrOps, canRecordHrFacts, canSeeGrievances, canSeePosh, companiesHolding, holds } from "@/lib/hr-ops/access";
import { HR_DEFAULT_CALENDAR, addWorkingDays } from "@/lib/hr-ops/calendar";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { isPeriodKey } from "@/lib/hr-ops/scorecard-io";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { fullName } from "@/lib/hr-ops/server/people";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("scorecard"))) return no("The HR scorecard is switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const refresh = () => {
  revalidatePath("/hr-ops/records");
  revalidatePath("/hr-ops/scorecard");
};

const FILING_KINDS = ["PF", "ESI", "PT", "LWF", "SE"] as const;
const MAX_PROOF_BYTES = 3_000_000;

/** Payroll corrections touch salary records: the payroll permission, or the HR head / management (spec 2.1). */
const canPayroll = (ctx: HrOpsContext, legalEntityId: string) =>
  canRecordHrFacts(ctx.viewer, legalEntityId) && (hasPermission(ctx.role ?? "", "hr:payroll") || holds(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId }));

// ------------------------------------------------------------
// The page's data
// ------------------------------------------------------------
export interface RecordsPage {
  companies: { id: string; name: string; canRecord: boolean; canPayroll: boolean; canGrievances: boolean; canPosh: boolean }[];
  filings: { id: string; legalEntityId: string; kind: string; periodKey: string; dueDate: string; filedAt: string | null; proofName: string | null; note: string | null }[];
  notices: { id: string; legalEntityId: string; kind: string; receivedAt: string; detail: string }[];
  corrections: { id: string; legalEntityId: string; payrollRunId: string; reason: string; createdAt: string }[] | null;
  payrollRuns: { id: string; legalEntityId: string; label: string }[];
  grievances: { id: string; legalEntityId: string; type: string; summary: string; raisedAt: string; dueAt: string; closedAt: string | null; outcomeNote: string | null; about: string | null }[];
  exits: { journeyId: string; employeeId: string; name: string; legalEntityId: string; exitType: string | null; correctedAt: string | null }[];
  probations: { employeeId: string; name: string; legalEntityId: string; probationEndDate: string | null; outcome: string | null; decidedAt: string | null }[];
}

export async function getRecordsPage(): Promise<Result<RecordsPage>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const entities = await prisma.legalEntity.findMany({ where: { isActive: true }, select: { id: true, name: true, shortCode: true }, orderBy: { name: "asc" } });
  const companies = entities
    .map((e) => ({ id: e.id, name: e.name, canRecord: canRecordHrFacts(ctx.viewer, e.id), canPayroll: canPayroll(ctx, e.id), canGrievances: canSeeGrievances(ctx.viewer, e.id), canPosh: canSeePosh(ctx.viewer, e.id) }))
    .filter((c) => c.canRecord || c.canGrievances || c.canPosh || holds(ctx.viewer, ["AUDITOR"], { legalEntityId: c.id }));
  if (!companies.length) return no("You don't keep HR records for any company.");
  const readable = companies.filter((c) => c.canRecord || holds(ctx.viewer, ["AUDITOR"], { legalEntityId: c.id })).map((c) => c.id);
  const payrollIds = companies.filter((c) => c.canPayroll).map((c) => c.id);
  const grievanceIds = companies.filter((c) => c.canGrievances).map((c) => c.id);
  const poshIds = companies.filter((c) => c.canPosh).map((c) => c.id);
  const since = new Date(Date.now() - 400 * 86_400_000);

  const [filings, notices, corrections, runs, grievances, leavers, joiners] = await Promise.all([
    prisma.hrStatutoryFiling.findMany({ where: { legalEntityId: { in: readable }, dueDate: { gte: since } }, select: { id: true, legalEntityId: true, kind: true, periodKey: true, dueDate: true, filedAt: true, proofName: true, note: true }, orderBy: { dueDate: "desc" } }),
    prisma.hrStatutoryNotice.findMany({ where: { legalEntityId: { in: readable }, receivedAt: { gte: since } }, orderBy: { receivedAt: "desc" } }),
    payrollIds.length ? prisma.hrPayrollCorrection.findMany({ where: { legalEntityId: { in: payrollIds }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" } }) : Promise.resolve(null),
    payrollIds.length ? prisma.hrPayrollRun.findMany({ where: { entityId: { in: entities.filter((e) => payrollIds.includes(e.id) && e.shortCode).map((e) => e.shortCode!) } }, select: { id: true, entityId: true, label: true }, orderBy: { createdAt: "desc" }, take: 60 }) : Promise.resolve([]),
    // Grievances: GENERAL and DISCIPLINE with the grievance permission; POSH only for the committee.
    grievanceIds.length || poshIds.length
      ? prisma.hrGrievance.findMany({
          where: { OR: [...(grievanceIds.length ? [{ legalEntityId: { in: grievanceIds }, type: { in: ["GENERAL" as const, "DISCIPLINE" as const] } }] : []), ...(poshIds.length ? [{ legalEntityId: { in: poshIds }, type: "POSH" as const }] : [])] },
          orderBy: { raisedAt: "desc" },
          take: 300,
        })
      : Promise.resolve([]),
    prisma.employeeJourney.findMany({ where: { type: "OFFBOARDING", employee: { legalEntityId: { in: readable } }, createdAt: { gte: since } }, select: { id: true, employee: { select: { id: true, firstName: true, lastName: true, legalEntityId: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.employee.findMany({ where: { legalEntityId: { in: readable }, deletedAt: null, dateOfJoining: { gte: since }, dateOfExit: null }, select: { id: true, firstName: true, lastName: true, legalEntityId: true }, orderBy: { dateOfJoining: "desc" } }),
  ]);
  const [exitDetails, probations, aboutPeople] = await Promise.all([
    prisma.hrExitDetail.findMany({ where: { journeyId: { in: leavers.map((l) => l.id) } } }),
    prisma.hrEmployeeProbation.findMany({ where: { employeeId: { in: joiners.map((j) => j.id) } } }),
    prisma.employee.findMany({ where: { id: { in: grievances.map((g) => g.aboutEmployeeId).filter((x): x is string => !!x) } }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  const codeToId = new Map(entities.map((e) => [e.shortCode ?? "", e.id]));
  return ok({
    companies,
    filings: filings.map((f) => ({ id: f.id, legalEntityId: f.legalEntityId, kind: f.kind, periodKey: f.periodKey, dueDate: f.dueDate.toISOString(), filedAt: f.filedAt?.toISOString() ?? null, proofName: f.proofName, note: f.note })),
    notices: notices.map((n) => ({ id: n.id, legalEntityId: n.legalEntityId, kind: n.kind, receivedAt: n.receivedAt.toISOString(), detail: n.detail })),
    corrections: corrections ? corrections.map((c) => ({ id: c.id, legalEntityId: c.legalEntityId, payrollRunId: c.payrollRunId, reason: c.reason, createdAt: c.createdAt.toISOString() })) : null,
    payrollRuns: runs.map((r) => ({ id: r.id, legalEntityId: codeToId.get(r.entityId) ?? "", label: r.label })),
    grievances: grievances.map((g) => {
      const about = aboutPeople.find((p) => p.id === g.aboutEmployeeId);
      return { id: g.id, legalEntityId: g.legalEntityId, type: g.type, summary: g.summary, raisedAt: g.raisedAt.toISOString(), dueAt: g.dueAt.toISOString(), closedAt: g.closedAt?.toISOString() ?? null, outcomeNote: g.outcomeNote, about: about ? fullName(about) : null };
    }),
    exits: leavers.map((l) => {
      const d = exitDetails.find((x) => x.journeyId === l.id);
      return { journeyId: l.id, employeeId: l.employee.id, name: fullName(l.employee), legalEntityId: l.employee.legalEntityId, exitType: d?.exitType ?? null, correctedAt: d?.correctedAt?.toISOString() ?? null };
    }),
    probations: joiners.map((j) => {
      const p = probations.find((x) => x.employeeId === j.id);
      return { employeeId: j.id, name: fullName(j), legalEntityId: j.legalEntityId, probationEndDate: p?.probationEndDate.toISOString() ?? null, outcome: p?.outcome ?? null, decidedAt: p?.decidedAt?.toISOString() ?? null };
    }),
  });
}

// ------------------------------------------------------------
// Statutory filings and notices (KPI 6)
// ------------------------------------------------------------
const filingInput = z.object({ legalEntityId: z.string().min(1), kind: z.enum(FILING_KINDS), periodKey: z.string().refine(isPeriodKey, "Pick the month it is for."), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the due date."), note: z.string().trim().max(1000).optional() });

export async function addStatutoryFiling(input: z.input<typeof filingInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = filingInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  if (!canRecordHrFacts(ctx.viewer, p.data.legalEntityId)) return no("You don't keep HR records for this company.");
  try {
    const f = await prisma.hrStatutoryFiling.create({ data: { legalEntityId: p.data.legalEntityId, kind: p.data.kind, periodKey: p.data.periodKey, dueDate: new Date(`${p.data.dueDate}T00:00:00Z`), note: p.data.note || null, createdById: ctx.userId }, select: { id: true } });
    await writeHrOpsAudit({ entityType: "HrStatutoryFiling", entityId: f.id, action: "CREATED", newValue: { kind: p.data.kind, periodKey: p.data.periodKey, dueDate: p.data.dueDate }, actorId: ctx.userId });
    refresh();
    return ok(f);
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return no("This filing is already on the list.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrStatutoryFiling", entityId: p.data.legalEntityId }));
  }
}

const filedInput = z.object({ id: z.string().min(1), proofName: z.string().trim().min(1).max(200), proofMime: z.string().max(100), proofData: z.string().min(1, "Attach the proof of filing.") });

/** Marked filed once, with the proof attached; filed time is the database's. */
export async function markFilingFiled(input: z.input<typeof filedInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = filedInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  if (p.data.proofData.length > (MAX_PROOF_BYTES * 4) / 3) return no("The proof file is too large (3 MB at most).");
  const f = await prisma.hrStatutoryFiling.findUnique({ where: { id: p.data.id }, select: { id: true, legalEntityId: true, filedAt: true } });
  if (!f) return no("Filing not found.");
  if (!canRecordHrFacts(ctx.viewer, f.legalEntityId)) return no("You don't keep HR records for this company.");
  if (f.filedAt) return no("This filing is already marked filed.");
  try {
    await prisma.hrStatutoryFiling.update({ where: { id: f.id }, data: { filedAt: new Date(), filedById: ctx.userId, proofName: p.data.proofName, proofMime: p.data.proofMime, proofData: p.data.proofData } });
    await writeHrOpsAudit({ entityType: "HrStatutoryFiling", entityId: f.id, action: "FILED", newValue: { proofName: p.data.proofName }, actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrStatutoryFiling", entityId: f.id }));
  }
}

const noticeInput = z.object({ legalEntityId: z.string().min(1), kind: z.enum(["NOTICE", "PENALTY"]), receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date it was received."), detail: z.string().trim().min(5).max(2000), filingId: z.string().optional() });

export async function recordStatutoryNotice(input: z.input<typeof noticeInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = noticeInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  if (!canRecordHrFacts(ctx.viewer, p.data.legalEntityId)) return no("You don't keep HR records for this company.");
  const receivedAt = new Date(`${p.data.receivedOn}T06:30:00Z`); // noon IST of that day
  if (receivedAt > new Date()) return no("A notice can't be received in the future.");
  try {
    const n = await prisma.hrStatutoryNotice.create({ data: { legalEntityId: p.data.legalEntityId, kind: p.data.kind, receivedAt, detail: p.data.detail, filingId: p.data.filingId || null, recordedById: ctx.userId }, select: { id: true } });
    await writeHrOpsAudit({ entityType: "HrStatutoryNotice", entityId: n.id, action: "CREATED", newValue: { kind: p.data.kind, receivedOn: p.data.receivedOn }, actorId: ctx.userId });
    refresh();
    return ok(n);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrStatutoryNotice", entityId: p.data.legalEntityId }));
  }
}

// ------------------------------------------------------------
// Payroll corrections (KPI 7b) — no amounts
// ------------------------------------------------------------
const correctionInput = z.object({ payrollRunId: z.string().min(1), employeeId: z.string().optional(), reason: z.string().trim().min(10, "Say what was corrected, in at least 10 characters.").max(2000) });

export async function recordPayrollCorrection(input: z.input<typeof correctionInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = correctionInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const run = await prisma.hrPayrollRun.findUnique({ where: { id: p.data.payrollRunId }, select: { id: true, entityId: true } });
  if (!run) return no("Payroll run not found.");
  const entity = await prisma.legalEntity.findFirst({ where: { shortCode: run.entityId }, select: { id: true } });
  if (!entity) return no("This payroll run's company isn't set up.");
  if (!canPayroll(ctx, entity.id)) return no("Recording a payroll correction needs the payroll permission.");
  try {
    const c = await prisma.hrPayrollCorrection.create({ data: { legalEntityId: entity.id, payrollRunId: run.id, employeeId: p.data.employeeId || null, reason: p.data.reason, recordedById: ctx.userId }, select: { id: true } });
    await writeHrOpsAudit({ entityType: "HrPayrollCorrection", entityId: c.id, action: "CREATED", newValue: { payrollRunId: run.id }, actorId: ctx.userId });
    refresh();
    return ok(c);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrPayrollCorrection", entityId: run.id }));
  }
}

// ------------------------------------------------------------
// Grievances (KPI 12). POSH: the committee only.
// ------------------------------------------------------------
const grievanceInput = z.object({ legalEntityId: z.string().min(1), type: z.enum(["GENERAL", "DISCIPLINE", "POSH"]), summary: z.string().trim().min(10).max(4000), raisedByEmployeeId: z.string().optional(), aboutEmployeeId: z.string().optional() });

export async function recordGrievance(input: z.input<typeof grievanceInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = grievanceInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const allowed = p.data.type === "POSH" ? canSeePosh(ctx.viewer, p.data.legalEntityId) : canSeeGrievances(ctx.viewer, p.data.legalEntityId);
  if (!allowed) return no(p.data.type === "POSH" ? "POSH complaints are recorded by the Internal Committee." : "Recording a grievance needs the grievance permission.");
  const now = new Date();
  try {
    const g = await prisma.hrGrievance.create({
      data: { legalEntityId: p.data.legalEntityId, type: p.data.type, summary: p.data.summary, raisedByEmployeeId: p.data.raisedByEmployeeId || null, aboutEmployeeId: p.data.aboutEmployeeId || null, dueAt: addWorkingDays(HR_DEFAULT_CALENDAR, now, 7), recordedById: ctx.userId },
      select: { id: true },
    });
    // The audit trail records that it was raised and its type — never what it says.
    await writeHrOpsAudit({ entityType: "HrGrievance", entityId: g.id, action: "CREATED", newValue: { type: p.data.type }, actorId: ctx.userId });
    refresh();
    return ok(g);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrGrievance", entityId: p.data.legalEntityId }));
  }
}

const closeInput = z.object({ id: z.string().min(1), outcomeNote: z.string().trim().min(10, "Record the outcome, in at least 10 characters.").max(4000) });

export async function closeGrievance(input: z.input<typeof closeInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = closeInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const g = await prisma.hrGrievance.findUnique({ where: { id: p.data.id }, select: { id: true, legalEntityId: true, type: true, closedAt: true } });
  if (!g) return no("Grievance not found.");
  const allowed = g.type === "POSH" ? canSeePosh(ctx.viewer, g.legalEntityId) : canSeeGrievances(ctx.viewer, g.legalEntityId);
  if (!allowed) return no("Grievance not found.");
  if (g.closedAt) return no("This grievance is already closed.");
  try {
    await prisma.hrGrievance.update({ where: { id: g.id }, data: { closedAt: new Date(), closedById: ctx.userId, outcomeNote: p.data.outcomeNote } });
    await writeHrOpsAudit({ entityType: "HrGrievance", entityId: g.id, action: "CLOSED", actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrGrievance", entityId: g.id }));
  }
}

// ------------------------------------------------------------
// Exit type (KPI 11) and probation (spec 13)
// ------------------------------------------------------------
const exitInput = z.object({ journeyId: z.string().min(1), exitType: z.enum(["VOLUNTARY", "INVOLUNTARY"]), note: z.string().trim().max(1000).optional() });

/** Record once; management may correct it once, with a note. */
export async function setExitType(input: z.input<typeof exitInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = exitInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const j = await prisma.employeeJourney.findUnique({ where: { id: p.data.journeyId }, select: { id: true, type: true, employee: { select: { id: true, legalEntityId: true } } } });
  if (!j || j.type !== "OFFBOARDING") return no("Exit not found.");
  if (!canRecordHrFacts(ctx.viewer, j.employee.legalEntityId)) return no("You don't keep HR records for this company.");
  const existing = await prisma.hrExitDetail.findUnique({ where: { journeyId: j.id } });
  try {
    if (!existing) {
      await prisma.hrExitDetail.create({ data: { journeyId: j.id, employeeId: j.employee.id, legalEntityId: j.employee.legalEntityId, exitType: p.data.exitType, recordedById: ctx.userId } });
      await writeHrOpsAudit({ entityType: "HrExitDetail", entityId: j.id, action: "CREATED", newValue: p.data.exitType, actorId: ctx.userId });
    } else {
      if (existing.exitType === p.data.exitType) return ok(true);
      if (!canAdministerHrOps(ctx.viewer) && !holds(ctx.viewer, ["CEO", "MANAGEMENT"], { legalEntityId: j.employee.legalEntityId })) return no("Only management corrects an exit type.");
      if (!p.data.note || p.data.note.length < 10) return no("Say why it is corrected, in at least 10 characters.");
      await prisma.hrExitDetail.update({ where: { id: existing.id }, data: { exitType: p.data.exitType, correctedById: ctx.userId, correctionNote: p.data.note } });
      await writeHrOpsAudit({ entityType: "HrExitDetail", entityId: j.id, action: "CORRECTED", field: "exitType", oldValue: existing.exitType, newValue: p.data.exitType, actorId: ctx.userId, reason: p.data.note });
    }
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrExitDetail", entityId: j.id }));
  }
}

const probationInput = z.object({ employeeId: z.string().min(1), probationEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export async function setProbationEnd(input: z.input<typeof probationInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = probationInput.safeParse(input);
  if (!p.success) return no("Pick the probation end date.");
  const e = await prisma.employee.findUnique({ where: { id: p.data.employeeId }, select: { id: true, legalEntityId: true } });
  if (!e) return no("Employee not found.");
  if (!canRecordHrFacts(ctx.viewer, e.legalEntityId)) return no("You don't keep HR records for this company.");
  const existing = await prisma.hrEmployeeProbation.findUnique({ where: { employeeId: e.id } });
  const end = new Date(`${p.data.probationEndDate}T00:00:00Z`);
  try {
    if (existing) {
      if (existing.outcome) return no("Probation was already decided.");
      await prisma.hrEmployeeProbation.update({ where: { id: existing.id }, data: { probationEndDate: end } });
    } else {
      await prisma.hrEmployeeProbation.create({ data: { employeeId: e.id, legalEntityId: e.legalEntityId, probationEndDate: end, createdById: ctx.userId } });
    }
    await writeHrOpsAudit({ entityType: "HrEmployeeProbation", entityId: e.id, action: existing ? "UPDATE" : "CREATED", field: "probationEndDate", oldValue: existing?.probationEndDate ?? null, newValue: p.data.probationEndDate, actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (err) {
    return no(await explainFailure(err, { actorId: ctx.userId, entityType: "HrEmployeeProbation", entityId: e.id }));
  }
}

const decideInput = z.object({ employeeId: z.string().min(1), outcome: z.enum(["CONFIRMED", "EXTENDED", "NOT_CONFIRMED"]), note: z.string().trim().max(2000).optional() });

/** The probation decision, once. A human decision recorded here — the scorecard never makes it (spec 0.3). */
export async function decideProbation(input: z.input<typeof decideInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = decideInput.safeParse(input);
  if (!p.success) return no("Invalid request.");
  const pr = await prisma.hrEmployeeProbation.findUnique({ where: { employeeId: p.data.employeeId } });
  if (!pr) return no("Set the probation end date first.");
  if (!holds(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId: pr.legalEntityId })) return no("Management or the HR head records a probation decision.");
  if (pr.outcome) return no("Probation was already decided.");
  try {
    await prisma.hrEmployeeProbation.update({ where: { id: pr.id }, data: { outcome: p.data.outcome, decidedById: ctx.userId, note: p.data.note || null } });
    await writeHrOpsAudit({ entityType: "HrEmployeeProbation", entityId: pr.employeeId, action: "DECIDED", newValue: p.data.outcome, actorId: ctx.userId, reason: p.data.note ?? null });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrEmployeeProbation", entityId: pr.employeeId }));
  }
}

/** For the scorecard page: which companies the viewer records for (menu visibility). */
export async function recordsAccess(): Promise<Result<{ any: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const scope = companiesHolding(s.data.viewer, ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE", "AUDITOR", "POSH_COMMITTEE"]);
  return ok({ any: scope === "all" || scope.length > 0 });
}

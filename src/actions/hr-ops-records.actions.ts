"use server";

// ============================================================
// The records the scorecard reads that HR keeps by hand (spec 13 minimums):
// statutory filings (filed once, with proof) and notices, corrections after a
// payroll run (no amounts), grievances, exit types and probation decisions.
// Checks the "scorecard" switch and record access on the server. Payroll
// corrections need the payroll permission, grievances their own (spec 2.1);
// POSH complaints only the Internal Committee — they are never listed to
// anyone else and never read by the scorecard. Nobody sees, closes or
// confirms a grievance about themselves (A1), about someone above them in their
// reporting line, or about someone they manage (a CEO excepted, as the last
// level up); a grievance about HR goes to management, about management to the
// CEO, and a new one is routed only to those who may handle it, or alerted to
// the CRM admins if nobody may (S-1, server/grievance-access.ts). Every
// grievance list is view-logged by id (A6). Nobody decides their own
// probation or one above them in their reporting line (A2). Entries the HR Head makes with a value they are scored
// on wait for management confirmation (D121). Every change is audited.
// All exports are async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { canAdministerHrOps, canConfirmHrRecord, canDecideProbation, canRecordHrFacts, canSeeGrievances, canSeePosh, companiesHolding, holds } from "@/lib/hr-ops/access";
import { HR_DEFAULT_CALENDAR, addWorkingDays, istDayKey } from "@/lib/hr-ops/calendar";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { checkEvidence } from "@/lib/hr-ops/evidence";
import { isPeriodKey } from "@/lib/hr-ops/scorecard-io";
import { FILING_KINDS, filingDueDate } from "@/lib/hr-ops/statutory";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, logConfidentialView, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { fullName } from "@/lib/hr-ops/server/people";
import { scorecardSubjects } from "@/lib/hr-ops/server/scorecard-data";
import { grievanceGate, routeNewGrievance } from "@/lib/hr-ops/server/grievance-access";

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

/** D121: the HR Head is scored on these records, so their own entries of a scored value wait for management. */
const recorderIsScored = (ctx: HrOpsContext, legalEntityId: string) => holds(ctx.viewer, ["HR_HEAD"], { legalEntityId });

/** The viewer's managers, upwards (cycle-safe) — for "outside the reporting line" (A2). */
async function managerChain(employeeId: string | null): Promise<string[]> {
  const out: string[] = [];
  let cur = employeeId;
  for (let i = 0; cur && i < 25; i++) {
    const e: { reportingManagerId: string | null } | null = await prisma.employee.findUnique({ where: { id: cur }, select: { reportingManagerId: true } });
    cur = e?.reportingManagerId ?? null;
    if (!cur || out.includes(cur)) break;
    out.push(cur);
  }
  return out;
}

/** Payroll corrections touch salary records: the payroll permission, or the HR head / management (spec 2.1). */
const canPayroll = (ctx: HrOpsContext, legalEntityId: string) =>
  canRecordHrFacts(ctx.viewer, legalEntityId) && (hasPermission(ctx.role ?? "", "hr:payroll") || holds(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"], { legalEntityId }));

// ------------------------------------------------------------
// The page's data
// ------------------------------------------------------------
/** Awaiting management confirmation (D121): shown on the row, with a button for those who may confirm. */
export interface Confirmation {
  needed: boolean;
  confirmedAt: string | null;
  canConfirm: boolean;
}

export interface RecordsPage {
  companies: { id: string; name: string; canRecord: boolean; canPayroll: boolean; canGrievances: boolean; canPosh: boolean }[];
  filings: { id: string; legalEntityId: string; kind: string; periodKey: string; dueDate: string; filedAt: string | null; proofName: string | null; note: string | null; confirmation: Confirmation }[];
  notices: { id: string; legalEntityId: string; kind: string; receivedAt: string; detail: string }[];
  corrections: { id: string; legalEntityId: string; payrollRunId: string; reason: string; createdAt: string }[] | null;
  payrollRuns: { id: string; legalEntityId: string; label: string }[];
  grievances: { id: string; legalEntityId: string; type: string; summary: string; raisedAt: string; dueAt: string; closedAt: string | null; outcomeNote: string | null; about: string | null; confirmation: Confirmation }[];
  /** Who a grievance can be recorded about or by (S-1 routing): current employees of the companies where the viewer records grievances. */
  people: { id: string; name: string; legalEntityId: string }[];
  exits: { journeyId: string; employeeId: string; name: string; legalEntityId: string; exitType: string | null; correctedAt: string | null; canRecord: boolean; confirmation: Confirmation }[];
  probations: { employeeId: string; name: string; legalEntityId: string; probationEndDate: string | null; outcome: string | null; decidedAt: string | null; canSetEnd: boolean; canDecide: boolean }[];
  /** Drill-down from the scorecard (A5): only these record ids are shown. */
  only: string[] | null;
}

export async function getRecordsPage(input?: { ids?: string[] }): Promise<Result<RecordsPage>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const only = z.array(z.string().min(1).max(100)).max(200).optional().safeParse(input?.ids);
  if (!only.success) return no("Invalid request.");
  const ids = only.data?.length ? only.data : null;
  const pick = <T extends { id: string }>(xs: T[]) => (ids ? xs.filter((x) => ids.includes(x.id)) : xs);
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

  const peopleIds = Array.from(new Set([...grievanceIds, ...poshIds]));

  const [filings, notices, corrections, runs, grievances, leavers, joiners, people] = await Promise.all([
    prisma.hrStatutoryFiling.findMany({ where: { legalEntityId: { in: readable }, dueDate: { gte: since } }, select: { id: true, legalEntityId: true, kind: true, periodKey: true, dueDate: true, filedAt: true, proofName: true, note: true, createdById: true, needsConfirmation: true, confirmedAt: true }, orderBy: { dueDate: "desc" } }),
    prisma.hrStatutoryNotice.findMany({ where: { legalEntityId: { in: readable }, receivedAt: { gte: since } }, orderBy: { receivedAt: "desc" } }),
    payrollIds.length ? prisma.hrPayrollCorrection.findMany({ where: { legalEntityId: { in: payrollIds }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" } }) : Promise.resolve(null),
    payrollIds.length ? prisma.hrPayrollRun.findMany({ where: { entityId: { in: entities.filter((e) => payrollIds.includes(e.id) && e.shortCode).map((e) => e.shortCode!) } }, select: { id: true, entityId: true, label: true }, orderBy: { createdAt: "desc" }, take: 60 }) : Promise.resolve([]),
    // Grievances: GENERAL and DISCIPLINE with the grievance permission; POSH only for the committee.
    grievanceIds.length || poshIds.length
      ? prisma.hrGrievance.findMany({
          where: {
            OR: [...(grievanceIds.length ? [{ legalEntityId: { in: grievanceIds }, type: { in: ["GENERAL" as const, "DISCIPLINE" as const] } }] : []), ...(poshIds.length ? [{ legalEntityId: { in: poshIds }, type: "POSH" as const }] : [])],
            // A1: never a grievance about the viewer — not even for the committee.
            ...(ctx.viewer.employeeId ? { NOT: { aboutEmployeeId: ctx.viewer.employeeId } } : {}),
          },
          orderBy: { raisedAt: "desc" },
          take: 300,
        })
      : Promise.resolve([]),
    prisma.employeeJourney.findMany({ where: { type: "OFFBOARDING", employee: { legalEntityId: { in: readable } }, createdAt: { gte: since } }, select: { id: true, employee: { select: { id: true, firstName: true, lastName: true, legalEntityId: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.employee.findMany({ where: { legalEntityId: { in: readable }, deletedAt: null, dateOfJoining: { gte: since }, dateOfExit: null }, select: { id: true, firstName: true, lastName: true, legalEntityId: true }, orderBy: { dateOfJoining: "desc" } }),
    peopleIds.length ? prisma.employee.findMany({ where: { legalEntityId: { in: peopleIds }, deletedAt: null, dateOfExit: null }, select: { id: true, firstName: true, lastName: true, legalEntityId: true }, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], take: 2000 }) : Promise.resolve([]),
  ]);
  const [exitDetails, probations, aboutPeople] = await Promise.all([
    prisma.hrExitDetail.findMany({ where: { journeyId: { in: leavers.map((l) => l.id) } } }),
    prisma.hrEmployeeProbation.findMany({ where: { employeeId: { in: joiners.map((j) => j.id) } } }),
    prisma.employee.findMany({ where: { id: { in: grievances.map((g) => g.aboutEmployeeId).filter((x): x is string => !!x) } }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  const codeToId = new Map(entities.map((e) => [e.shortCode ?? "", e.id]));
  const conf = (r: { legalEntityId: string; needsConfirmation: boolean; confirmedAt: Date | null }, recordedById: string): Confirmation => ({
    needed: r.needsConfirmation,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    canConfirm: r.needsConfirmation && !r.confirmedAt && canConfirmHrRecord(ctx.viewer, { legalEntityId: r.legalEntityId, recordedById }),
  });
  // S-1: the permission, and not the person it is about, nor anyone in their reporting line (or the line below them).
  const gate = await grievanceGate(ctx.viewer, grievances);
  const visibleGrievances = pick(grievances.filter((g) => gate.canHandle(g)));
  // A6 / spec 2.1: every view of grievance rows is logged, by id only.
  await logConfidentialView(ctx.userId, "HrGrievance", visibleGrievances.map((g) => g.id), "records page");
  const chain = await managerChain(ctx.viewer.employeeId);
  return ok({
    companies,
    only: ids,
    filings: pick(filings).map((f) => ({ id: f.id, legalEntityId: f.legalEntityId, kind: f.kind, periodKey: f.periodKey, dueDate: f.dueDate.toISOString(), filedAt: f.filedAt?.toISOString() ?? null, proofName: f.proofName, note: f.note, confirmation: conf(f, f.createdById) })),
    notices: pick(notices).map((n) => ({ id: n.id, legalEntityId: n.legalEntityId, kind: n.kind, receivedAt: n.receivedAt.toISOString(), detail: n.detail })),
    corrections: corrections ? pick(corrections).map((c) => ({ id: c.id, legalEntityId: c.legalEntityId, payrollRunId: c.payrollRunId, reason: c.reason, createdAt: c.createdAt.toISOString() })) : null,
    payrollRuns: runs.map((r) => ({ id: r.id, legalEntityId: codeToId.get(r.entityId) ?? "", label: r.label })),
    people: people.map((e) => ({ id: e.id, name: fullName(e), legalEntityId: e.legalEntityId })),
    grievances: visibleGrievances.map((g) => {
      const about = aboutPeople.find((p) => p.id === g.aboutEmployeeId);
      return { id: g.id, legalEntityId: g.legalEntityId, type: g.type, summary: g.summary, raisedAt: g.raisedAt.toISOString(), dueAt: g.dueAt.toISOString(), closedAt: g.closedAt?.toISOString() ?? null, outcomeNote: g.outcomeNote, about: about ? fullName(about) : null, confirmation: conf(g, g.recordedById) };
    }),
    exits: leavers
      .filter((l) => !ids || ids.includes(l.id) || ids.includes(l.employee.id))
      .map((l) => {
        const d = exitDetails.find((x) => x.journeyId === l.id);
        return {
          journeyId: l.id, employeeId: l.employee.id, name: fullName(l.employee), legalEntityId: l.employee.legalEntityId, exitType: d?.exitType ?? null, correctedAt: d?.correctedAt?.toISOString() ?? null,
          canRecord: canRecordHrFacts(ctx.viewer, l.employee.legalEntityId),
          confirmation: d ? conf(d, d.recordedById) : { needed: false, confirmedAt: null, canConfirm: false },
        };
      }),
    probations: joiners
      .filter((j) => !ids || ids.includes(j.id))
      .map((j) => {
        const p = probations.find((x) => x.employeeId === j.id);
        const notMine = ctx.viewer.employeeId !== j.id && !chain.includes(j.id);
        return {
          employeeId: j.id, name: fullName(j), legalEntityId: j.legalEntityId, probationEndDate: p?.probationEndDate.toISOString() ?? null, outcome: p?.outcome ?? null, decidedAt: p?.decidedAt?.toISOString() ?? null,
          canSetEnd: notMine && canRecordHrFacts(ctx.viewer, j.legalEntityId),
          canDecide: canDecideProbation(ctx.viewer, { employeeId: j.id, legalEntityId: j.legalEntityId }, chain),
        };
      }),
  });
}

// ------------------------------------------------------------
// Statutory filings and notices (KPI 6)
// ------------------------------------------------------------
const filingInput = z.object({ legalEntityId: z.string().min(1), kind: z.enum(FILING_KINDS), periodKey: z.string().refine(isPeriodKey, "Pick the month it is for."), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the due date.").optional().or(z.literal("")), note: z.string().trim().max(1000).optional() });

/**
 * A filing that falls due. PF, ESI and PT take their due date from the law
 * (statutory.ts), whatever was typed; LWF and SE need it typed, and when the
 * HR Head types it, it counts only after management confirms it (D121).
 */
export async function addStatutoryFiling(input: z.input<typeof filingInput>): Promise<Result<{ id: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = filingInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  if (!canRecordHrFacts(ctx.viewer, p.data.legalEntityId)) return no("You don't keep HR records for this company.");
  const due = filingDueDate(p.data.kind, p.data.periodKey, p.data.dueDate || null);
  if ("error" in due) return no(due.error);
  const needsConfirmation = due.typed && recorderIsScored(ctx, p.data.legalEntityId);
  try {
    const f = await prisma.hrStatutoryFiling.create({ data: { legalEntityId: p.data.legalEntityId, kind: p.data.kind, periodKey: p.data.periodKey, dueDate: new Date(`${due.dayKey}T00:00:00Z`), note: p.data.note || null, createdById: ctx.userId, needsConfirmation }, select: { id: true } });
    await writeHrOpsAudit({ entityType: "HrStatutoryFiling", entityId: f.id, action: "CREATED", newValue: { kind: p.data.kind, periodKey: p.data.periodKey, dueDate: due.dayKey, typed: due.typed, needsConfirmation }, actorId: ctx.userId });
    refresh();
    return ok(f);
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return no("This filing is already on the list.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrStatutoryFiling", entityId: p.data.legalEntityId }));
  }
}

const filedInput = z.object({ id: z.string().min(1), file: z.object({ fileName: z.string().max(300), mimeType: z.string().max(100), data: z.string().min(1, "Attach the proof of filing.") }) });

/**
 * Marked filed once, with the proof attached; filed time is the database's.
 * The proof is checked from its bytes against the evidence allowlist (JPEG,
 * PNG, WEBP, PDF) — never stored with whatever type the browser claims (S-4).
 */
export async function markFilingFiled(input: z.input<typeof filedInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = filedInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const checked = checkEvidence([p.data.file]);
  if (!checked.ok) return no(checked.error);
  const proof = checked.files[0];
  const f = await prisma.hrStatutoryFiling.findUnique({ where: { id: p.data.id }, select: { id: true, legalEntityId: true, filedAt: true } });
  if (!f) return no("Filing not found.");
  if (!canRecordHrFacts(ctx.viewer, f.legalEntityId)) return no("You don't keep HR records for this company.");
  if (f.filedAt) return no("This filing is already marked filed.");
  try {
    await prisma.hrStatutoryFiling.update({ where: { id: f.id }, data: { filedAt: new Date(), filedById: ctx.userId, proofName: proof.fileName, proofMime: proof.mimeType, proofData: proof.data } });
    await writeHrOpsAudit({ entityType: "HrStatutoryFiling", entityId: f.id, action: "FILED", newValue: { proofName: proof.fileName, proofMime: proof.mimeType, sizeBytes: proof.sizeBytes }, actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrStatutoryFiling", entityId: f.id }));
  }
}

/** The filing's proof, to open on the records page (S-4). Readers of the company's records; the open is logged. */
export async function getFilingProof(id: string): Promise<Result<{ fileName: string; mimeType: string; data: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!z.string().min(1).safeParse(id).success) return no("Invalid request.");
  const f = await prisma.hrStatutoryFiling.findUnique({ where: { id }, select: { id: true, legalEntityId: true, proofName: true, proofMime: true, proofData: true } });
  if (!f || !(canRecordHrFacts(ctx.viewer, f.legalEntityId) || holds(ctx.viewer, ["AUDITOR"], { legalEntityId: f.legalEntityId }))) return no("Proof not found, or you don't have access to it.");
  if (!f.proofData || !f.proofMime) return no("No proof is attached.");
  await logConfidentialView(ctx.userId, "HrStatutoryFiling", [f.id], "proof opened");
  const data = f.proofData.startsWith("data:") ? f.proofData : `data:${f.proofMime};base64,${f.proofData}`;
  return ok({ fileName: f.proofName ?? "proof", mimeType: f.proofMime, data });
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
  // D121: a notice dated into a month whose scorecard is already stored would never count — refused for everyone.
  const month = istDayKey(receivedAt).slice(0, 7);
  const scored = (await scorecardSubjects()).filter((x) => x.companies.includes(p.data.legalEntityId)).map((x) => x.employeeId);
  if (scored.length && (await prisma.hrScorecardSnapshot.count({ where: { subjectEmployeeId: { in: scored }, periodKey: month } }))) {
    return no("That month's scorecard is already stored. Record the notice with the date you are recording it, and put the date on the notice in the detail.");
  }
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

/**
 * Records a grievance and routes it (S-1): only to those who may handle it —
 * never to the person it is about or anyone in their reporting line; about HR
 * to management, about management to the CEO. If nobody may, the CRM admins
 * are alerted. The recorder may be conflicted: they record it, then no longer
 * see it (`handledBy` tells them who does).
 */
export async function recordGrievance(input: z.input<typeof grievanceInput>): Promise<Result<{ id: string; handledBy: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = grievanceInput.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Invalid request.");
  const allowed = p.data.type === "POSH" ? canSeePosh(ctx.viewer, p.data.legalEntityId) : canSeeGrievances(ctx.viewer, p.data.legalEntityId);
  if (!allowed) return no(p.data.type === "POSH" ? "POSH complaints are recorded by the Internal Committee." : "Recording a grievance needs the grievance permission.");
  for (const [field, id] of [["about", p.data.aboutEmployeeId], ["raised by", p.data.raisedByEmployeeId]] as const) {
    if (id && !(await prisma.employee.findFirst({ where: { id, legalEntityId: p.data.legalEntityId }, select: { id: true } }))) return no(`Pick who it is ${field} from this company's employees.`);
  }
  const now = new Date();
  // D121 / A7: DISCIPLINE takes an entry off KPI 12's 7-day clock, so the HR Head's own choice waits for management.
  const needsConfirmation = p.data.type === "DISCIPLINE" && recorderIsScored(ctx, p.data.legalEntityId);
  try {
    const g = await prisma.hrGrievance.create({
      data: { legalEntityId: p.data.legalEntityId, type: p.data.type, summary: p.data.summary, raisedByEmployeeId: p.data.raisedByEmployeeId || null, aboutEmployeeId: p.data.aboutEmployeeId || null, dueAt: addWorkingDays(HR_DEFAULT_CALENDAR, now, 7), recordedById: ctx.userId, needsConfirmation },
      select: { id: true },
    });
    const routed = await routeNewGrievance({ id: g.id, legalEntityId: p.data.legalEntityId, type: p.data.type, aboutEmployeeId: p.data.aboutEmployeeId || null }, ctx.userId);
    // The audit trail records that it was raised, its type and how many may handle it — never what it says.
    await writeHrOpsAudit({ entityType: "HrGrievance", entityId: g.id, action: "CREATED", newValue: { type: p.data.type, needsConfirmation, handlers: routed.handlers }, actorId: ctx.userId });
    refresh();
    return ok({ id: g.id, handledBy: routed.handlers === 0 ? "Nobody may handle it yet: the CRM admins have been alerted." : routed.handledBy });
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
  const g = await prisma.hrGrievance.findUnique({ where: { id: p.data.id }, select: { id: true, legalEntityId: true, type: true, closedAt: true, aboutEmployeeId: true } });
  if (!g) return no("Grievance not found.");
  // A1 / S-1: never the person it is about, nor anyone in their reporting line; the message names who handles it.
  const refusal = (await grievanceGate(ctx.viewer, [g])).refusal(g);
  if (refusal) return no(refusal);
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
      // D121: "involuntary" keeps an exit out of KPI 11's attrition, so the HR Head's own entry waits for management.
      const needsConfirmation = p.data.exitType === "INVOLUNTARY" && recorderIsScored(ctx, j.employee.legalEntityId);
      await prisma.hrExitDetail.create({ data: { journeyId: j.id, employeeId: j.employee.id, legalEntityId: j.employee.legalEntityId, exitType: p.data.exitType, recordedById: ctx.userId, needsConfirmation } });
      await writeHrOpsAudit({ entityType: "HrExitDetail", entityId: j.id, action: "CREATED", newValue: { exitType: p.data.exitType, needsConfirmation }, actorId: ctx.userId });
    } else {
      if (existing.exitType === p.data.exitType) return ok(true);
      if (!canAdministerHrOps(ctx.viewer) && !holds(ctx.viewer, ["CEO", "MANAGEMENT"], { legalEntityId: j.employee.legalEntityId })) return no("Only management corrects an exit type.");
      // D121: the exit type feeds the HR Head's own KPI 11 — never corrected by someone who holds that role for the company.
      if (recorderIsScored(ctx, j.employee.legalEntityId)) return no("An exit type is corrected by management other than the HR head.");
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
  // A2: never your own probation, nor one above you in your reporting line.
  if (ctx.viewer.employeeId === e.id || (await managerChain(ctx.viewer.employeeId)).includes(e.id)) return no("Someone outside your own reporting line sets this probation.");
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
  if (!canDecideProbation(ctx.viewer, pr, await managerChain(ctx.viewer.employeeId))) {
    return no(ctx.viewer.employeeId === pr.employeeId ? "You can't decide your own probation." : "Management or the HR head records a probation decision, from outside the employee's own reporting line.");
  }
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

// ------------------------------------------------------------
// Management confirmation of the HR Head's own entries (D121)
// ------------------------------------------------------------
const confirmInput = z.object({ kind: z.enum(["FILING", "EXIT", "GRIEVANCE"]), id: z.string().min(1) });

/** Management (not the recorder, not an HR Head of the company) confirms a typed due date, an involuntary exit or a disciplinary entry. */
export async function confirmHrRecord(input: z.input<typeof confirmInput>): Promise<Result<true>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = confirmInput.safeParse(input);
  if (!p.success) return no("Invalid request.");
  const row =
    p.data.kind === "FILING"
      ? await prisma.hrStatutoryFiling.findUnique({ where: { id: p.data.id }, select: { id: true, legalEntityId: true, needsConfirmation: true, confirmedAt: true, createdById: true } }).then((r) => r && { ...r, recordedById: r.createdById, aboutEmployeeId: null as string | null })
      : p.data.kind === "EXIT"
        ? await prisma.hrExitDetail.findFirst({ where: { OR: [{ id: p.data.id }, { journeyId: p.data.id }] }, select: { id: true, legalEntityId: true, needsConfirmation: true, confirmedAt: true, recordedById: true, employeeId: true } }).then((r) => r && { ...r, aboutEmployeeId: r.employeeId })
        : await prisma.hrGrievance.findUnique({ where: { id: p.data.id }, select: { id: true, legalEntityId: true, type: true, needsConfirmation: true, confirmedAt: true, recordedById: true, aboutEmployeeId: true } });
  if (!row) return no("Record not found.");
  if (p.data.kind === "GRIEVANCE") {
    const ref = row as { legalEntityId: string; type: string; aboutEmployeeId: string | null };
    const refusal = (await grievanceGate(ctx.viewer, [ref])).refusal(ref);
    if (refusal) return no(refusal === "Grievance not found." ? "Record not found." : refusal);
  }
  if (!row.needsConfirmation) return no("This entry needs no confirmation.");
  if (row.confirmedAt) return no("This entry is already confirmed.");
  if (!canConfirmHrRecord(ctx.viewer, row)) return no("Management confirms this, other than the person who recorded it and the HR Head.");
  const entityType = p.data.kind === "FILING" ? "HrStatutoryFiling" : p.data.kind === "EXIT" ? "HrExitDetail" : "HrGrievance";
  try {
    if (p.data.kind === "FILING") await prisma.hrStatutoryFiling.update({ where: { id: row.id }, data: { confirmedById: ctx.userId, confirmedAt: new Date() } });
    else if (p.data.kind === "EXIT") await prisma.hrExitDetail.update({ where: { id: row.id }, data: { confirmedById: ctx.userId, confirmedAt: new Date() } });
    else await prisma.hrGrievance.update({ where: { id: row.id }, data: { confirmedById: ctx.userId, confirmedAt: new Date() } });
    await writeHrOpsAudit({ entityType, entityId: row.id, action: "CONFIRMED", actorId: ctx.userId });
    refresh();
    return ok(true);
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType, entityId: row.id }));
  }
}

/** For the scorecard page: which companies the viewer records for (menu visibility). */
export async function recordsAccess(): Promise<Result<{ any: boolean }>> {
  const s = await start();
  if (!s.success) return s;
  const scope = companiesHolding(s.data.viewer, ["CEO", "MANAGEMENT", "HR_HEAD", "HR_EXECUTIVE", "AUDITOR", "POSH_COMMITTEE"]);
  return ok({ any: scope === "all" || scope.length > 0 });
}

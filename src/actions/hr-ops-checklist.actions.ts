"use server";

// ============================================================
// HR-ops recurring checklists (spec 5) and recurring tasks (spec 3.4):
// the owner's checklist, completing and verifying items, the one-line reason
// for a missed day, the team view, and — for management — the templates.
// Every action checks access on the server; every export is async.
// ============================================================

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { storeIncomingFile, readFileValueAsDataUrl } from "@/lib/storage/data-url";
import { checkEvidence } from "@/lib/hr-ops/evidence";
import { HR_OPS_ROLES, HR_OPS_ROLE_LABEL, canAdministerHrOps, canAssignTasks, grantCovers, holdsAnywhere, ownedAccess, readableCompanies, type HrOpsRole, type Viewer } from "@/lib/hr-ops/access";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { AUTO_RULES, checkItemDefinition, completionStatus, type ChecklistStatus, type EvidenceRule, type Frequency, type Verification } from "@/lib/hr-ops/checklist";
import { istDayKey, shiftDayKey } from "@/lib/hr-ops/calendar";
import { checkEodSettings, dayLabel, eodDueAt, eodDueOn, type EodSettings } from "@/lib/hr-ops/eod";
import { loadEmployeeCalendars } from "@/lib/hr-ops/server/calendars";
import { explainFailure, getHrOpsContext, isHrOpsFlagOn, logConfidentialView, writeHrOpsAudit, type HrOpsContext } from "@/lib/hr-ops/server/context";
import { notifyNow } from "@/lib/hr-ops/server/engine-runner";
import { fullName } from "@/lib/hr-ops/server/people";
import { SETTING_KEYS, loadEodRoles, loadEodSettings, loadPendingLimitHours } from "@/lib/hr-ops/server/settings";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function start(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("checklists"))) return no("HR checklists are switched off.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

async function admin(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management can change HR-ops settings.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}

const refresh = () => {
  revalidatePath("/hr-ops/checklists");
  revalidatePath("/my-work");
};

/** Owned records this viewer may list: their own, their reports', and the companies they read in full. */
function ownedWhere(v: Viewer): Prisma.HrChecklistInstanceWhereInput {
  const companies = readableCompanies(v);
  if (companies === "all") return {};
  const or: Prisma.HrChecklistInstanceWhereInput[] = [];
  if (v.employeeId) or.push({ ownerEmployeeId: v.employeeId });
  if (v.managedEmployeeIds.size) or.push({ ownerEmployeeId: { in: [...v.managedEmployeeIds] } });
  if (companies.length) or.push({ legalEntityId: { in: companies } });
  return or.length ? { OR: or } : { id: "__none__" };
}

// ------------------------------------------------------------
// Reads
// ------------------------------------------------------------
export interface ChecklistRow {
  id: string;
  title: string;
  frequency: Frequency;
  periodKey: string;
  company: string;
  ownerName: string;
  dueAt: string;
  status: ChecklistStatus;
  overdue: boolean;
  verification: Verification;
  evidenceRule: EvidenceRule;
  completionCriteria: string;
  autoDetail: string | null;
  note: string | null;
  completedAt: string | null;
  verificationStatus: string;
  verifierComment: string | null;
  attachments: { id: string; fileName: string }[];
}

const ROW_SELECT = {
  id: true, title: true, frequency: true, periodKey: true, dueAt: true, status: true, autoDetail: true, note: true, completedAt: true,
  verificationStatus: true, verifierComment: true, ownerEmployeeId: true, legalEntityId: true,
  verification: true, evidenceRule: true, completionCriteria: true,
  legalEntity: { select: { name: true } },
  owner: { select: { firstName: true, lastName: true } },
  attachments: { select: { id: true, fileName: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.HrChecklistInstanceSelect;

type RowIn = Prisma.HrChecklistInstanceGetPayload<{ select: typeof ROW_SELECT }>;

function toRow(r: RowIn, now: Date): ChecklistRow {
  return {
    id: r.id, title: r.title, frequency: r.frequency as Frequency, periodKey: r.periodKey, company: r.legalEntity.name, ownerName: fullName(r.owner),
    dueAt: r.dueAt.toISOString(), status: r.status as ChecklistStatus, overdue: r.status === "OPEN" && r.dueAt < now,
    verification: r.verification as Verification, evidenceRule: r.evidenceRule as EvidenceRule, completionCriteria: r.completionCriteria,
    autoDetail: r.autoDetail, note: r.note, completedAt: r.completedAt?.toISOString() ?? null, verificationStatus: r.verificationStatus,
    verifierComment: r.verifierComment, attachments: r.attachments,
  };
}

export interface MyChecklist {
  hasEmployee: boolean;
  items: ChecklistRow[];
  missedDays: { dayKey: string; label: string; titles: string[] }[];
  toVerify: ChecklistRow[];
  canSeeTeam: boolean;
  canAdminister: boolean;
  /** Active check templates. Zero: nothing is set up yet. */
  templateCount: number;
}

/**
 * Days with a missed daily item — still missed, or closed late after its day ended — that have no reason yet
 * (spec 5.1: missed days are explained, even once the items are closed late). Looks back 60 days.
 */
async function unexplainedMissedDays(employeeId: string, now: Date): Promise<Map<string, string[]>> {
  const rows = await prisma.hrChecklistInstance.findMany({
    where: { ownerEmployeeId: employeeId, frequency: "DAILY", status: { in: ["MISSED", "LATE_DONE"] }, periodEndsAt: { gt: new Date(now.getTime() - 60 * 86_400_000), lte: now } },
    select: { periodKey: true, title: true, status: true, completedAt: true, periodEndsAt: true },
  });
  const missed = rows.filter((r) => r.status === "MISSED" || (r.completedAt !== null && r.completedAt >= r.periodEndsAt));
  if (!missed.length) return new Map();
  const explained = new Set((await prisma.hrMissedDayReason.findMany({ where: { ownerEmployeeId: employeeId, dayKey: { in: missed.map((r) => r.periodKey) } }, select: { dayKey: true } })).map((r) => r.dayKey));
  const days = new Map<string, string[]>();
  for (const r of missed) if (!explained.has(r.periodKey)) days.set(r.periodKey, [...(days.get(r.periodKey) ?? []), r.title]);
  return days;
}

/** The viewer's own checklist: this period's items, anything still open, every missed item (spec 5.1, AC 6). */
export async function getMyChecklist(): Promise<Result<MyChecklist>> {
  const s = await start();
  if (!s.success) return s;
  const { viewer } = s.data;
  const now = new Date();
  // This period's items, and (separately, newest first) everything still open or missed — so a pile of old
  // missed items can never push today's off the page.
  const [current, carried] = viewer.employeeId
    ? await Promise.all([
        prisma.hrChecklistInstance.findMany({ where: { ownerEmployeeId: viewer.employeeId, periodEndsAt: { gt: now } }, select: ROW_SELECT, take: 400 }),
        prisma.hrChecklistInstance.findMany({ where: { ownerEmployeeId: viewer.employeeId, status: { in: ["OPEN", "MISSED"] }, periodEndsAt: { lte: now } }, select: ROW_SELECT, orderBy: { dueAt: "desc" }, take: 300 }),
      ])
    : [[], []];
  const mine = [...current, ...carried].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime() || a.title.localeCompare(b.title));
  const days = viewer.employeeId ? await unexplainedMissedDays(viewer.employeeId, now) : new Map<string, string[]>();

  // Items waiting for this viewer's verification (never their own).
  const pending = await prisma.hrChecklistInstance.findMany({
    where: { AND: [ownedWhere(viewer), { verificationStatus: "PENDING" }] },
    select: ROW_SELECT,
    orderBy: { completedAt: "asc" },
    take: 200,
  });
  const toVerify = pending.filter((r) => ownedAccess(viewer, r).canVerify);

  return ok({
    hasEmployee: !!viewer.employeeId,
    items: mine.map((r) => toRow(r, now)),
    missedDays: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dayKey, titles]) => ({ dayKey, label: dayLabel(dayKey), titles })),
    toVerify: toVerify.map((r) => toRow(r, now)),
    canSeeTeam: viewer.managedEmployeeIds.size > 0 || readableCompanies(viewer) === "all" || (readableCompanies(viewer) as string[]).length > 0,
    canAdminister: canAdministerHrOps(viewer),
    templateCount: await prisma.hrChecklistTemplate.count({ where: { active: true } }),
  });
}

export interface TeamChecklist {
  from: string;
  to: string;
  people: { employeeId: string; name: string; total: number; onTime: number; auto: number; late: number; missed: number; open: number }[];
  rows: ChecklistRow[];
  reasons: { dayKey: string; label: string; reason: string }[];
  selected: string | null;
}

/** For managers and the read roles: completion by person over a range of days, and one person's items and missed-day reasons. */
export async function getTeamChecklist(input: { from?: string; to?: string; employeeId?: string | null } = {}): Promise<Result<TeamChecklist>> {
  const s = await start();
  if (!s.success) return s;
  const { viewer } = s.data;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const to = input.to && day.test(input.to) ? input.to : istDayKey(new Date());
  const from = input.from && day.test(input.from) ? input.from : shiftDayKey(to, -29);
  if (from > to) return no("The start date is after the end date.");
  const now = new Date();
  const range = { gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(`${shiftDayKey(to, 1)}T00:00:00+05:30`) };
  const where: Prisma.HrChecklistInstanceWhereInput = { AND: [ownedWhere(viewer), { dueAt: range }] };
  if (viewer.employeeId) (where.AND as Prisma.HrChecklistInstanceWhereInput[]).push({ ownerEmployeeId: { not: viewer.employeeId } });
  const counts = await prisma.hrChecklistInstance.groupBy({ by: ["ownerEmployeeId", "status"], where, _count: { _all: true } });
  const ids = Array.from(new Set(counts.map((c) => c.ownerEmployeeId)));
  const emps = ids.length ? await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }) : [];
  const people = ids.map((id) => {
    const c = (st: string) => counts.find((x) => x.ownerEmployeeId === id && x.status === st)?._count._all ?? 0;
    const e = emps.find((x) => x.id === id);
    const row = { employeeId: id, name: e ? fullName(e) : "—", onTime: c("DONE"), auto: c("AUTO_DONE"), late: c("LATE_DONE"), missed: c("MISSED"), open: c("OPEN"), total: 0 };
    row.total = row.onTime + row.auto + row.late + row.missed + row.open;
    return row;
  }).sort((a, b) => a.name.localeCompare(b.name));
  const selected = input.employeeId && ids.includes(input.employeeId) ? input.employeeId : null;
  const [rows, reasons] = selected
    ? await Promise.all([
        prisma.hrChecklistInstance.findMany({ where: { AND: [where, { ownerEmployeeId: selected }] }, select: ROW_SELECT, orderBy: { dueAt: "desc" }, take: 500 }),
        prisma.hrMissedDayReason.findMany({ where: { ownerEmployeeId: selected, dayKey: { gte: from, lte: to } }, orderBy: { dayKey: "desc" } }),
      ])
    : [[], []];
  return ok({
    from, to, people, selected,
    rows: rows.filter((r) => ownedAccess(viewer, r).canView).map((r) => toRow(r, now)),
    reasons: reasons.map((r) => ({ dayKey: r.dayKey, label: dayLabel(r.dayKey), reason: r.reason })),
  });
}

export async function getChecklistAttachment(attachmentId: string): Promise<Result<{ fileName: string; mimeType: string; data: string }>> {
  const s = await start();
  if (!s.success) return s;
  const att = await prisma.hrChecklistAttachment.findUnique({ where: { id: attachmentId }, select: { fileName: true, mimeType: true, data: true, instance: { select: { ownerEmployeeId: true, legalEntityId: true } } } });
  if (!att || !ownedAccess(s.data.viewer, att.instance).canView) return no("File not found, or you don't have access to it.");
  await logConfidentialView(s.data.userId, "HrChecklistAttachment", [attachmentId], "opened");
  return ok({ fileName: att.fileName, mimeType: att.mimeType, data: await readFileValueAsDataUrl(att.data) });
}

// ------------------------------------------------------------
// Completing, verifying, explaining
// ------------------------------------------------------------
const CompleteSchema = z.object({ note: z.string().trim().max(2000).optional().nullable() });

/** The owner marks an item done, with the proof its rule asks for. A missed item closes as "done late" (the DB enforces it). */
export async function completeChecklistItem(id: string, input: z.input<typeof CompleteSchema>, files?: unknown): Promise<Result<{ status: ChecklistStatus }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = CompleteSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the note.");
  const inst = await prisma.hrChecklistInstance.findUnique({
    where: { id },
    select: { id: true, title: true, status: true, dueAt: true, ownerEmployeeId: true, legalEntityId: true, verification: true, evidenceRule: true, _count: { select: { attachments: true } } },
  });
  if (!inst || !ownedAccess(ctx.viewer, inst).canView) return no("Item not found, or you don't have access to it.");
  if (!ownedAccess(ctx.viewer, inst).isOwner) return no("Only the item's owner marks it done.");
  if (inst.status !== "OPEN" && inst.status !== "MISSED") return no("This item is already done.");
  if (inst.verification === "AUTO") return no("This item is checked automatically from the CRM's data — it completes when the data shows it's done.");
  const note = p.data.note?.trim() || null;
  if (inst.evidenceRule === "NOTE" && (!note || note.length < 3)) return no("Add a short note on what you did — it's this item's proof.");
  let checked: ReturnType<typeof checkEvidence> | null = null;
  if (files != null && !(Array.isArray(files) && files.length === 0)) {
    checked = checkEvidence(files);
    if (!checked.ok) return no(checked.error);
  }
  if (inst.evidenceRule === "FILE" && !(checked?.ok && checked.files.length) && inst._count.attachments === 0) return no("Attach the proof (a PDF or picture) — this item needs a file.");

  const now = new Date();
  const status = inst.status === "MISSED" ? "LATE_DONE" : completionStatus(inst.dueAt, now, false);
  try {
    const list = checked?.ok ? checked.files : [];
    const stored = await Promise.all(list.map((f) => storeIncomingFile(f.data, { prefix: "hr-ops/checklist", ownerType: "HrChecklistInstance", ownerId: id, createdById: ctx.userId })));
    const done = await prisma.$transaction(async (tx) => {
      for (const [i, f] of list.entries()) {
        await tx.hrChecklistAttachment.create({ data: { instanceId: id, fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, data: stored[i], uploadedById: ctx.userId } });
      }
      const u = await tx.hrChecklistInstance.updateMany({
        where: { id, status: { in: ["OPEN", "MISSED"] } },
        data: { status, completedAt: now, completedById: ctx.userId, note, verificationStatus: inst.verification === "VERIFIER" ? "PENDING" : "NOT_SUBMITTED" },
      });
      if (u.count === 0) throw new Error("STALE");
      return tx.hrChecklistInstance.findUniqueOrThrow({ where: { id }, select: { status: true } });
    });
    await writeHrOpsAudit({ entityType: "HrChecklistInstance", entityId: id, action: "CHECKLIST_COMPLETED", oldValue: { status: inst.status }, newValue: { status: done.status, files: list.length }, actorId: ctx.userId });
    if (inst.verification === "VERIFIER") {
      const grants = await prisma.hrOpsRoleGrant.findMany({ where: { revokedAt: null, role: { in: ["VERIFIER", "MANAGEMENT", "CEO"] }, user: { isActive: true } }, select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true } });
      const to = Array.from(new Set(grants.filter((g) => g.userId !== ctx.userId && grantCovers({ ...g, role: g.role as HrOpsRole }, { legalEntityId: inst.legalEntityId })).map((g) => g.userId)));
      await notifyNow(to.map((userId) => ({ userId, kind: "APPROVAL", ruleKey: "checklist-verify", occurrence: now.toISOString(), entityType: "HrChecklistInstance", entityId: id, title: `To verify: ${inst.title}`, link: "/hr-ops/checklists", priority: "NORMAL" as const })));
    }
    refresh();
    return ok({ status: done.status as ChecklistStatus });
  } catch (e) {
    if (e instanceof Error && e.message === "STALE") return no("This item changed meanwhile — refresh and try again.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrChecklistInstance", entityId: id }));
  }
}

const VerifySchema = z.object({ decision: z.enum(["VERIFIED", "REJECTED"]), comment: z.string().trim().max(1000).optional().nullable() });

/** A verifier (never the owner) confirms or rejects a completion. A rejection reopens it — or leaves it missed if the period is over. */
export async function verifyChecklistItem(id: string, input: z.input<typeof VerifySchema>): Promise<Result<{ verificationStatus: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  const p = VerifySchema.safeParse(input);
  if (!p.success) return no("Choose verified or rejected.");
  const inst = await prisma.hrChecklistInstance.findUnique({ where: { id }, select: { id: true, title: true, ownerEmployeeId: true, legalEntityId: true, verificationStatus: true, periodEndsAt: true, owner: { select: { userId: true } } } });
  if (!inst || !ownedAccess(ctx.viewer, inst).canView) return no("Item not found, or you don't have access to it.");
  if (!ownedAccess(ctx.viewer, inst).canVerify) return no("Only a verifier or management — never the owner — verifies this item.");
  if (inst.verificationStatus !== "PENDING") return no("This item isn't waiting for verification.");
  const comment = p.data.comment?.trim() || null;
  if (p.data.decision === "REJECTED" && (!comment || comment.length < 5)) return no("Say why it isn't done — the owner sees this.");
  const now = new Date();
  try {
    const u = await prisma.hrChecklistInstance.updateMany({
      where: { id, verificationStatus: "PENDING" },
      data: p.data.decision === "VERIFIED"
        ? { verificationStatus: "VERIFIED", verifiedById: ctx.userId, verifierComment: comment }
        : { verificationStatus: "REJECTED", verifiedById: ctx.userId, verifierComment: comment, completedAt: null, status: inst.periodEndsAt > now ? "OPEN" : "MISSED" },
    });
    if (u.count === 0) return no("This item changed meanwhile — refresh and try again.");
  } catch (e) {
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrChecklistInstance", entityId: id }));
  }
  await writeHrOpsAudit({ entityType: "HrChecklistInstance", entityId: id, action: p.data.decision === "VERIFIED" ? "CHECKLIST_VERIFIED" : "CHECKLIST_REJECTED", newValue: { comment }, actorId: ctx.userId });
  if (p.data.decision === "REJECTED" && inst.owner.userId) {
    await notifyNow([{ userId: inst.owner.userId, kind: "EVENT", ruleKey: "checklist-rejected", occurrence: now.toISOString(), entityType: "HrChecklistInstance", entityId: id, title: `Not accepted: ${inst.title}`, link: "/hr-ops/checklists", priority: "NORMAL" }]);
  }
  refresh();
  return ok({ verificationStatus: p.data.decision });
}

/** One short reason for a day's missed daily items (spec 5.1) — not the seven-question form. Written once. */
export async function explainMissedDay(dayKey: string, reason: string): Promise<Result<{ dayKey: string }>> {
  const s = await start();
  if (!s.success) return s;
  const ctx = s.data;
  if (!ctx.viewer.employeeId) return no("Your login isn't linked to an employee record.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return no("Pick a day.");
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text.length < 5 || text.length > 500) return no("Give a short reason (5 to 500 characters).");
  const missed = await prisma.hrChecklistInstance.count({ where: { ownerEmployeeId: ctx.viewer.employeeId, frequency: "DAILY", periodKey: dayKey, status: { in: ["MISSED", "LATE_DONE"] } } });
  if (!missed) return no("Nothing was missed that day.");
  try {
    await prisma.hrMissedDayReason.create({ data: { ownerEmployeeId: ctx.viewer.employeeId, dayKey, reason: text, createdById: ctx.userId } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return no("That day is already explained.");
    return no(await explainFailure(e, { actorId: ctx.userId, entityType: "HrMissedDayReason", entityId: dayKey }));
  }
  refresh();
  return ok({ dayKey });
}

// ------------------------------------------------------------
// Templates (management) and recurring tasks (assigners)
// ------------------------------------------------------------
export interface ChecklistAdmin {
  canAdminister: boolean;
  templates: {
    id: string; name: string; ownerRole: HrOpsRole; legalEntityId: string | null; active: boolean; version: number;
    items: { id: string; title: string; frequency: Frequency; completionCriteria: string; verification: Verification; autoRuleKey: string | null; evidenceRule: EvidenceRule; dueDay: number | null; dueTime: string | null; sortOrder: number; active: boolean; version: number }[];
  }[];
  entities: { id: string; name: string }[];
  roles: { key: HrOpsRole; label: string }[];
  autoRules: { key: string; label: string }[];
  eod: EodSettings & { roles: HrOpsRole[]; pendingLimitHours: number };
  recurring: {
    id: string; title: string; description: string | null; categoryId: string; category: string; legalEntityId: string; company: string; assigneeEmployeeId: string; assignee: string;
    priority: string; frequency: Frequency; dueDay: number | null; dueTime: string | null; evidenceRequired: boolean; active: boolean;
  }[];
  canAssign: boolean;
  categories: { id: string; name: string }[];
  employees: { id: string; name: string }[];
}

export async function getChecklistAdmin(): Promise<Result<ChecklistAdmin>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  const canAdminister = canAdministerHrOps(ctx.viewer);
  const canAssign = holdsAnywhere(ctx.viewer, ["CEO", "MANAGEMENT", "HR_HEAD"]);
  if (!canAdminister && !canAssign) return no("Only management and the HR Head manage checklists and recurring tasks.");
  const [templates, entities, eod, roles, limit, recurring, categories, employees] = await Promise.all([
    prisma.hrChecklistTemplate.findMany({ orderBy: { createdAt: "asc" }, include: { items: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] } } }),
    prisma.legalEntity.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    loadEodSettings(), loadEodRoles(), loadPendingLimitHours(),
    prisma.hrTaskRecurrence.findMany({ orderBy: { createdAt: "desc" }, include: { category: { select: { name: true } }, legalEntity: { select: { name: true } }, assignee: { select: { firstName: true, lastName: true } } } }),
    prisma.hrTaskCategory.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.employee.findMany({ where: { deletedAt: null, status: { not: "EXITED" } }, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: "asc" }, take: 2000 }),
  ]);
  const visibleRecurring = recurring.filter((r) => canAssignTasks(ctx.viewer, { legalEntityId: r.legalEntityId }));
  return ok({
    canAdminister,
    canAssign,
    templates: templates.map((t) => ({
      id: t.id, name: t.name, ownerRole: t.ownerRole as HrOpsRole, legalEntityId: t.legalEntityId, active: t.active, version: t.version,
      items: t.items.map((i) => ({ id: i.id, title: i.title, frequency: i.frequency as Frequency, completionCriteria: i.completionCriteria, verification: i.verification as Verification, autoRuleKey: i.autoRuleKey, evidenceRule: i.evidenceRule as EvidenceRule, dueDay: i.dueDay, dueTime: i.dueTime, sortOrder: i.sortOrder, active: i.active, version: i.version })),
    })),
    entities,
    roles: HR_OPS_ROLES.map((key) => ({ key, label: HR_OPS_ROLE_LABEL[key] })),
    autoRules: Object.entries(AUTO_RULES).map(([key, r]) => ({ key, label: r.label })),
    eod: { ...eod, roles, pendingLimitHours: limit },
    recurring: visibleRecurring.map((r) => ({
      id: r.id, title: r.title, description: r.description, categoryId: r.categoryId, category: r.category.name, legalEntityId: r.legalEntityId, company: r.legalEntity.name,
      assigneeEmployeeId: r.assigneeEmployeeId, assignee: fullName(r.assignee), priority: r.priority, frequency: r.frequency as Frequency, dueDay: r.dueDay, dueTime: r.dueTime,
      evidenceRequired: r.evidenceRequired, active: r.active,
    })),
    categories,
    employees: employees.map((e) => ({ id: e.id, name: fullName(e) })),
  });
}

const TemplateSchema = z.object({
  id: z.string().optional().nullable(),
  name: z.string().trim().min(2, "Name the checklist.").max(80),
  ownerRole: z.enum(HR_OPS_ROLES as unknown as [HrOpsRole, ...HrOpsRole[]]),
  legalEntityId: z.string().optional().nullable(),
  active: z.boolean(),
});

export async function saveChecklistTemplate(input: z.input<typeof TemplateSchema>): Promise<Result<{ id: string }>> {
  const a = await admin();
  if (!a.success) return a;
  const p = TemplateSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the values.");
  const d = p.data;
  const legalEntityId = d.legalEntityId || null;
  if (legalEntityId && !(await prisma.legalEntity.findUnique({ where: { id: legalEntityId }, select: { id: true } }))) return no("Company not found.");
  if (d.id) {
    const before = await prisma.hrChecklistTemplate.findUnique({ where: { id: d.id } });
    if (!before) return no("Checklist not found.");
    const t = await prisma.hrChecklistTemplate.update({ where: { id: d.id }, data: { name: d.name, ownerRole: d.ownerRole, legalEntityId, active: d.active, version: { increment: 1 }, updatedById: a.data.userId } });
    await writeHrOpsAudit({ entityType: "HrChecklistTemplate", entityId: t.id, action: "CHECKLIST_TEMPLATE_UPDATED", oldValue: { name: before.name, ownerRole: before.ownerRole, legalEntityId: before.legalEntityId, active: before.active, version: before.version }, newValue: { ...d, legalEntityId, version: t.version }, actorId: a.data.userId });
    revalidatePath("/hr-ops/checklists/templates");
    return ok({ id: t.id });
  }
  const t = await prisma.hrChecklistTemplate.create({ data: { name: d.name, ownerRole: d.ownerRole, legalEntityId, active: d.active, createdById: a.data.userId } });
  await writeHrOpsAudit({ entityType: "HrChecklistTemplate", entityId: t.id, action: "CHECKLIST_TEMPLATE_CREATED", newValue: { ...d, legalEntityId }, actorId: a.data.userId });
  revalidatePath("/hr-ops/checklists/templates");
  return ok({ id: t.id });
}

const ItemSchema = z.object({
  id: z.string().optional().nullable(),
  templateId: z.string().min(1),
  title: z.string().trim().max(200),
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
  completionCriteria: z.string().trim().max(1000),
  verification: z.enum(["AUTO", "EVIDENCE", "VERIFIER"]),
  autoRuleKey: z.string().optional().nullable(),
  evidenceRule: z.enum(["NONE", "NOTE", "FILE"]),
  dueDay: z.number().int().optional().nullable(),
  dueTime: z.string().optional().nullable(),
  active: z.boolean(),
});

/** Add or change an item. Changes apply to periods generated from now on (the item's version is kept on each instance). */
export async function saveChecklistItem(input: z.input<typeof ItemSchema>): Promise<Result<{ id: string; version: number }>> {
  const a = await admin();
  if (!a.success) return a;
  const p = ItemSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the values.");
  const d = { ...p.data, autoRuleKey: p.data.verification === "AUTO" ? p.data.autoRuleKey || null : null, dueDay: p.data.dueDay ?? null, dueTime: p.data.dueTime || null };
  const problem = checkItemDefinition(d);
  if (problem) return no(problem);
  if (!(await prisma.hrChecklistTemplate.findUnique({ where: { id: d.templateId }, select: { id: true } }))) return no("Checklist not found.");
  const data = { title: d.title, frequency: d.frequency, completionCriteria: d.completionCriteria, verification: d.verification, autoRuleKey: d.autoRuleKey, evidenceRule: d.evidenceRule, dueDay: d.dueDay, dueTime: d.dueTime, active: d.active };
  if (d.id) {
    const before = await prisma.hrChecklistTemplateItem.findUnique({ where: { id: d.id } });
    if (!before || before.templateId !== d.templateId) return no("Item not found.");
    const i = await prisma.hrChecklistTemplateItem.update({ where: { id: d.id }, data: { ...data, version: { increment: 1 } } });
    await writeHrOpsAudit({ entityType: "HrChecklistTemplateItem", entityId: i.id, action: "CHECKLIST_ITEM_UPDATED", oldValue: { title: before.title, frequency: before.frequency, verification: before.verification, autoRuleKey: before.autoRuleKey, evidenceRule: before.evidenceRule, dueDay: before.dueDay, dueTime: before.dueTime, active: before.active, version: before.version }, newValue: { ...data, version: i.version }, actorId: a.data.userId });
    revalidatePath("/hr-ops/checklists/templates");
    return ok({ id: i.id, version: i.version });
  }
  const last = await prisma.hrChecklistTemplateItem.findFirst({ where: { templateId: d.templateId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  const i = await prisma.hrChecklistTemplateItem.create({ data: { ...data, templateId: d.templateId, sortOrder: (last?.sortOrder ?? -1) + 1 } });
  await writeHrOpsAudit({ entityType: "HrChecklistTemplateItem", entityId: i.id, action: "CHECKLIST_ITEM_CREATED", newValue: data, actorId: a.data.userId });
  revalidatePath("/hr-ops/checklists/templates");
  return ok({ id: i.id, version: i.version });
}

const EodSettingsSchema = z.object({
  remindAt: z.string(),
  dueAt: z.string(),
  summaryAt: z.string(),
  escalateAfterWorkingMinutes: z.number().int(),
  roles: z.array(z.enum(HR_OPS_ROLES as unknown as [HrOpsRole, ...HrOpsRole[]])).min(1, "Choose who writes the report."),
  pendingLimitHours: z.number().int().min(1).max(240),
});

/** End-of-day times, who writes the report, and the auto-complete limit — audited (spec: configurable). */
export async function saveChecklistSettings(input: z.input<typeof EodSettingsSchema>): Promise<Result<{ saved: true }>> {
  const a = await admin();
  if (!a.success) return a;
  const p = EodSettingsSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the values.");
  const { roles, pendingLimitHours, ...times } = p.data;
  const problem = checkEodSettings(times);
  if (problem) return no(problem);
  const before = { times: await loadEodSettings(), roles: await loadEodRoles(), pendingLimitHours: await loadPendingLimitHours() };
  const put = (key: string, value: Prisma.InputJsonValue) =>
    prisma.hrOpsSetting.upsert({ where: { key }, create: { key, value, updatedById: a.data.userId }, update: { value, version: { increment: 1 }, updatedById: a.data.userId } });
  await prisma.$transaction([put(SETTING_KEYS.eod, times), put(SETTING_KEYS.eodRoles, roles), put(SETTING_KEYS.pendingLimitHours, pendingLimitHours)]);
  await writeHrOpsAudit({ entityType: "HrOpsSetting", entityId: "checklists", action: "SETTINGS_CHANGED", oldValue: before, newValue: { times, roles, pendingLimitHours }, actorId: a.data.userId });
  revalidatePath("/hr-ops/checklists/templates");
  return ok({ saved: true });
}

const RecurringSchema = z.object({
  id: z.string().optional().nullable(),
  title: z.string().trim().min(3, "Give the task a title.").max(200),
  description: z.string().trim().max(4000).optional().nullable(),
  categoryId: z.string().min(1, "Choose a category."),
  legalEntityId: z.string().min(1, "Choose the company."),
  assigneeEmployeeId: z.string().min(1, "Choose who does it."),
  priority: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]),
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
  dueDay: z.number().int().optional().nullable(),
  dueTime: z.string().optional().nullable(),
  evidenceRequired: z.boolean(),
  active: z.boolean(),
});

/** A task that repeats every day, week or month (spec 3.4): one task per period, from the checklist generator. */
export async function saveRecurringTask(input: z.input<typeof RecurringSchema>): Promise<Result<{ id: string }>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!(await isHrOpsFlagOn("tasks"))) return no("HR tasks are switched off.");
  const p = RecurringSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the values.");
  const d = { ...p.data, description: p.data.description || null, dueDay: p.data.dueDay ?? null, dueTime: p.data.dueTime || null };
  if (!canAssignTasks(ctx.viewer, { legalEntityId: d.legalEntityId })) return no("You can't assign tasks for that company.");
  const problem = checkItemDefinition({ title: d.title, frequency: d.frequency, completionCriteria: "recurring task", verification: "VERIFIER", autoRuleKey: null, evidenceRule: "NONE", dueDay: d.dueDay, dueTime: d.dueTime });
  if (problem) return no(problem);
  const [category, assignee] = await Promise.all([
    prisma.hrTaskCategory.findFirst({ where: { id: d.categoryId, isActive: true }, select: { id: true } }),
    prisma.employee.findFirst({ where: { id: d.assigneeEmployeeId, deletedAt: null, status: { not: "EXITED" } }, select: { id: true, userId: true, legalEntityId: true } }),
  ]);
  if (!category) return no("Category not found.");
  if (!assignee) return no("That person isn't an active employee.");
  // Same rule as a one-off task: the assigner must also cover the person's own company.
  if (!canAssignTasks(ctx.viewer, { legalEntityId: assignee.legalEntityId })) return no("You can't assign tasks to people in that person's company.");
  if (!assignee.userId) return no("That person has no login, so they couldn't see the task.");
  const data = { title: d.title, description: d.description, categoryId: d.categoryId, legalEntityId: d.legalEntityId, assigneeEmployeeId: d.assigneeEmployeeId, priority: d.priority, frequency: d.frequency, dueDay: d.dueDay, dueTime: d.dueTime, evidenceRequired: d.evidenceRequired, active: d.active };
  if (d.id) {
    const before = await prisma.hrTaskRecurrence.findUnique({ where: { id: d.id } });
    if (!before || !canAssignTasks(ctx.viewer, { legalEntityId: before.legalEntityId })) return no("Recurring task not found.");
    await prisma.hrTaskRecurrence.update({ where: { id: d.id }, data: { ...data, version: { increment: 1 }, updatedById: ctx.userId } });
    await writeHrOpsAudit({ entityType: "HrTaskRecurrence", entityId: d.id, action: "RECURRING_TASK_UPDATED", oldValue: { title: before.title, assigneeEmployeeId: before.assigneeEmployeeId, frequency: before.frequency, dueDay: before.dueDay, dueTime: before.dueTime, active: before.active }, newValue: data, actorId: ctx.userId });
    revalidatePath("/hr-ops/checklists/templates");
    return ok({ id: d.id });
  }
  const r = await prisma.hrTaskRecurrence.create({ data: { ...data, createdById: ctx.userId } });
  await writeHrOpsAudit({ entityType: "HrTaskRecurrence", entityId: r.id, action: "RECURRING_TASK_CREATED", newValue: data, actorId: ctx.userId });
  revalidatePath("/hr-ops/checklists/templates");
  return ok({ id: r.id });
}

export interface MyHrOpsToday {
  checklist: { done: number; total: number; overdue: number; missedToClose: number; daysToExplain: number } | null;
  eod: { due: boolean; submitted: boolean; dueAt: string } | null;
}

/** The small My Work summary: today's checklist and the end-of-day report. Quiet (nulls) when switched off or not applicable. */
export async function getMyHrOpsToday(): Promise<MyHrOpsToday> {
  const ctx = await getHrOpsContext();
  const empty: MyHrOpsToday = { checklist: null, eod: null };
  if (!ctx?.viewer.employeeId) return empty;
  const me = ctx.viewer.employeeId;
  const now = new Date();
  const today = istDayKey(now);
  const [checklistsOn, eodOn] = await Promise.all([isHrOpsFlagOn("checklists"), isHrOpsFlagOn("eod")]);
  const out: MyHrOpsToday = { ...empty };
  if (checklistsOn) {
    const rows = await prisma.hrChecklistInstance.findMany({
      where: { ownerEmployeeId: me, OR: [{ status: { in: ["OPEN", "MISSED"] } }, { periodKey: today }] },
      select: { status: true, periodKey: true, frequency: true, dueAt: true },
    });
    if (rows.length) {
      const todays = rows.filter((r) => r.periodKey === today);
      const toExplain = await unexplainedMissedDays(me, now);
      out.checklist = {
        done: todays.filter((r) => ["DONE", "AUTO_DONE", "LATE_DONE"].includes(r.status)).length,
        total: todays.length,
        overdue: rows.filter((r) => r.status === "OPEN" && r.dueAt < now).length,
        missedToClose: rows.filter((r) => r.status === "MISSED").length,
        daysToExplain: toExplain.size,
      };
    }
  }
  if (eodOn) {
    const roles = await loadEodRoles();
    if (ctx.viewer.grants.some((g) => roles.includes(g.role))) {
      const cal = (await loadEmployeeCalendars([me], new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 86_400_000))).get(me);
      const submitted = !!(await prisma.hrEodReport.findUnique({ where: { employeeId_dayKey: { employeeId: me, dayKey: today } }, select: { id: true } }));
      out.eod = { due: !!cal && eodDueOn(cal, today), submitted, dueAt: eodDueAt(today, await loadEodSettings()).toISOString() };
    }
  }
  return out;
}

"use server";

// ============================================================
// HR-ops administration: module switches, role grants, task categories,
// work calendars, defaults. Only an unscoped CEO/Management grant — or a
// CRM Super Admin, to bootstrap the first grants — may use these. Every
// change is written to the append-only HR-ops audit log. Not behind the
// module flag: this is where the flag is switched on.
// ============================================================

import { istDayKey } from "@/lib/hr-ops/calendar";
import { ensureFinanceOpsGuards } from "@/lib/finance-ops/db-guards";
import { releaseEndedReceiptMatches } from "@/lib/finance-ops/server/close";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { addMissingTaskCategories } from "@/lib/hr-ops/server/task-categories";
import { INTERNAL_ROLES } from "@/lib/roles";
import { HR_OPS_ROLES, canAdministerHrOps, holds, type HrOpsRole } from "@/lib/hr-ops/access";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { ensureHrOpsGuards } from "@/lib/hr-ops/db-guards";
import { seedChecklistDefaults } from "@/lib/hr-ops/server/checklist-seed";
import { GUARD_PILOT_KEY, guardPilotIds } from "@/lib/hr/server/attendance-guard";
import { HR_OPS_FLAGS, HR_OPS_FLAG_LABEL, getHrOpsContext, writeHrOpsAudit, type HrOpsContext, type HrOpsFlagKey } from "@/lib/hr-ops/server/context";

/** Same keys as lib/finance-ops/server/receivables.ts (SINCE_KEY) and reminders.ts (REMINDER_LIVE_SINCE_KEY). */
const FIN_CHASE_SINCE_KEY = "finops.chaseSince";
const FIN_REMINDER_LIVE_SINCE_KEY = "finops.reminderLiveSince";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

async function admin(): Promise<Result<HrOpsContext>> {
  const ctx = await getHrOpsContext();
  if (!ctx) return no("Not signed in.");
  if (!canAdministerHrOps(ctx.viewer)) return no("Only management can change HR-ops settings.");
  await ensureHrOpsGuards(prisma);
  return ok(ctx);
}
const refresh = () => {
  revalidatePath("/hr-ops/settings");
  revalidatePath("/hr-ops/tasks");
};

export async function getHrOpsAdmin() {
  const a = await admin();
  if (!a.success) return a;
  const [flags, grants, categories, calendars, users, entities, departments, checklistTemplates, guardPilot, staff] = await Promise.all([
    prisma.hrOpsFlag.findMany(),
    prisma.hrOpsRoleGrant.findMany({
      where: { revokedAt: null },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      include: { user: { select: { name: true, email: true } }, legalEntity: { select: { name: true } } },
    }),
    prisma.hrTaskCategory.findMany({ orderBy: { name: "asc" } }),
    prisma.hrWorkCalendar.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }], include: { legalEntity: { select: { name: true } }, _count: { select: { members: true } } } }),
    prisma.user.findMany({ where: { isActive: true, role: { in: [...INTERNAL_ROLES] } }, orderBy: { name: "asc" }, select: { id: true, name: true, email: true } }),
    prisma.legalEntity.findMany({ where: { isActive: true }, orderBy: [{ order: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    prisma.department.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.hrChecklistTemplate.count(),
    guardPilotIds(),
    prisma.employee.findMany({ where: { deletedAt: null, status: { not: "EXITED" } }, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], select: { id: true, firstName: true, lastName: true, empCode: true } }),
  ]);
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  return ok({
    checklistTemplates,
    flags: (Object.values(HR_OPS_FLAGS) as HrOpsFlagKey[]).map((key) => ({ key, label: HR_OPS_FLAG_LABEL[key], enabled: flags.find((f) => f.key === key)?.enabled === true })),
    grants: grants.map((g) => ({
      id: g.id, role: g.role as HrOpsRole, userId: g.userId, user: g.user.name ?? g.user.email,
      scope: [g.legalEntity?.name ?? "All companies", g.departmentId ? deptName.get(g.departmentId) ?? "a department" : null, g.location].filter(Boolean).join(" · "),
      since: g.createdAt.toISOString(),
    })),
    categories: categories.map((c) => ({ id: c.id, key: c.key, name: c.name, autoVerify: c.autoVerify, evidenceRequired: c.evidenceRequired, isActive: c.isActive })),
    calendars: calendars.map((c) => ({ id: c.id, name: c.name, teamKey: c.teamKey, company: c.legalEntity?.name ?? "All companies", workStart: c.workStart, workEnd: c.workEnd, weeklyOffs: c.weeklyOffs, isDefault: c.isDefault, members: c._count.members })),
    users: users.map((u) => ({ id: u.id, label: u.name ? `${u.name} (${u.email})` : u.email })),
    entities,
    departments,
    guardPilot,
    staff: staff.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName}`.trim() + (e.empCode ? ` (${e.empCode})` : "") })),
  });
}

/** Who the photo + location punch applies to while it is being tried. Empty = everyone. */
export async function setAttendanceGuardPilot(employeeIds: string[]): Promise<Result<{ count: number }>> {
  const a = await admin();
  if (!a.success) return a;
  const ids = Array.from(new Set((Array.isArray(employeeIds) ? employeeIds : []).filter((x) => typeof x === "string" && x.length > 0))).slice(0, 500);
  if (ids.length) {
    const found = await prisma.employee.count({ where: { id: { in: ids }, deletedAt: null } });
    if (found !== ids.length) return no("Some of those people weren't found.");
  }
  const before = await guardPilotIds();
  await prisma.hrOpsSetting.upsert({
    where: { key: GUARD_PILOT_KEY },
    create: { key: GUARD_PILOT_KEY, value: ids, updatedById: a.data.userId },
    update: { value: ids, updatedById: a.data.userId },
  });
  await writeHrOpsAudit({ entityType: "HrOpsSetting", entityId: GUARD_PILOT_KEY, action: "SETTING_SET", field: "value", oldValue: before, newValue: ids, actorId: a.data.userId });
  refresh();
  return ok({ count: ids.length });
}

/** Roles that carry money power once Finance controls are on (docs/finance-ops DECISIONS F14). */
const FINANCE_POWER_ROLES: readonly string[] = ["CEO", "FINANCE", "EVENT_OPERATIONS"];

/**
 * While Finance controls are on, only the CEO (MD) may switch them off or
 * grant/revoke the roles that move money: otherwise any Management member
 * could disarm the payment locks or make a second approver.
 */
async function financePowerRefusal(viewer: Parameters<typeof holds>[0]): Promise<string | null> {
  if (!(await isHrOpsFlagOn("finance_ops"))) return null;
  return holds(viewer, ["CEO"]) ? null : "While Finance controls are on, only the CEO can do this.";
}

export async function setHrOpsFlag(key: string, enabled: boolean): Promise<Result<{ key: string; enabled: boolean }>> {
  const a = await admin();
  if (!a.success) return a;
  if (!(Object.values(HR_OPS_FLAGS) as string[]).includes(key)) return no("Unknown switch.");
  const before = await prisma.hrOpsFlag.findUnique({ where: { key } });
  if (key === HR_OPS_FLAGS.finance_ops && !enabled) {
    const refusal = await financePowerRefusal(a.data.viewer);
    if (refusal) return no(refusal);
  }
  // The finance locks live in database triggers: make sure they are installed
  // before the switch that arms them goes on (docs/finance-ops DECISIONS F4).
  // Payouts approved under the old rules have no MD approval on record, so
  // they go back for approval in a run (DECISIONS F15).
  if (key === HR_OPS_FLAGS.finance_ops && enabled && !before?.enabled) {
    await ensureFinanceOpsGuards(prisma);
    const reset = await prisma.payout.updateMany({
      where: { status: "APPROVED" },
      data: { status: "PENDING", approvedById: null, approvedAt: null, approvedAmount: null, approvalCancelledAt: new Date(), approvalCancelReason: "Finance controls switched on: needs the MD's approval in a payment run" },
    });
    if (reset.count) await writeHrOpsAudit({ entityType: "HrOpsFlag", entityId: key, action: "APPROVALS_RESET", newValue: reset.count, actorId: a.data.userId });
    // Chasing starts afresh from today: receipts, bank lines and closes from
    // while the switch was off are not chased (else weeks off would flood the
    // MD). Customer reminders likewise restart: none from before goes out.
    const today = istDayKey(new Date());
    await prisma.hrOpsSetting.upsert({ where: { key: FIN_CHASE_SINCE_KEY }, create: { key: FIN_CHASE_SINCE_KEY, value: today, updatedById: a.data.userId }, update: { value: today, updatedById: a.data.userId } });
    await prisma.hrOpsSetting.deleteMany({ where: { key: FIN_REMINDER_LIVE_SINCE_KEY } });
  }
  const freed = await prisma.$transaction(async (tx) => {
    await tx.hrOpsFlag.upsert({ where: { key }, create: { key, enabled, updatedById: a.data.userId }, update: { enabled, updatedById: a.data.userId } });
    // Receipts cancelled while finance_ops was off kept their bank match: free it.
    return key === HR_OPS_FLAGS.finance_ops && enabled && !before?.enabled ? releaseEndedReceiptMatches(tx) : 0;
  });
  if (freed) await writeHrOpsAudit({ entityType: "HrOpsFlag", entityId: key, action: "ENDED_MATCHES_RELEASED", newValue: freed, actorId: a.data.userId });
  await writeHrOpsAudit({ entityType: "HrOpsFlag", entityId: key, action: "FLAG_SET", field: "enabled", oldValue: before?.enabled ?? false, newValue: enabled, actorId: a.data.userId });
  refresh();
  return ok({ key, enabled });
}

const GrantSchema = z.object({
  userId: z.string().min(1, "Pick a person."),
  role: z.enum(HR_OPS_ROLES),
  legalEntityId: z.string().optional().nullable(),
  departmentId: z.string().optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
});

export async function grantHrOpsRole(input: z.input<typeof GrantSchema>): Promise<Result<{ id: string }>> {
  const a = await admin();
  if (!a.success) return a;
  const p = GrantSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const d = p.data;
  if (FINANCE_POWER_ROLES.includes(d.role)) {
    const refusal = await financePowerRefusal(a.data.viewer);
    if (refusal) return no(refusal);
  }
  // No self-grants — except the very first Management/CEO grant, made by a CRM
  // Super Admin while nobody holds one (someone has to be first).
  const firstGrant = a.data.viewer.isSuperAdmin && a.data.viewer.bootstrapOpen && (d.role === "CEO" || d.role === "MANAGEMENT") && !d.legalEntityId && !d.departmentId && !d.location;
  if (d.userId === a.data.userId && !firstGrant) return no("You can't grant a role to yourself — ask another member of management.");
  const user = await prisma.user.findFirst({ where: { id: d.userId, isActive: true }, select: { id: true } });
  if (!user) return no("That person has no active login.");
  const dup = await prisma.hrOpsRoleGrant.findFirst({
    where: { userId: d.userId, role: d.role, legalEntityId: d.legalEntityId || null, departmentId: d.departmentId || null, location: d.location || null, revokedAt: null },
    select: { id: true },
  });
  if (dup) return no("They already hold that role with that scope.");
  const g = await prisma.hrOpsRoleGrant.create({
    data: { userId: d.userId, role: d.role, legalEntityId: d.legalEntityId || null, departmentId: d.departmentId || null, location: d.location || null, grantedById: a.data.userId },
    select: { id: true },
  });
  await writeHrOpsAudit({ entityType: "HrOpsRoleGrant", entityId: g.id, action: "ROLE_GRANTED", newValue: { userId: d.userId, role: d.role, legalEntityId: d.legalEntityId || null, departmentId: d.departmentId || null, location: d.location || null }, actorId: a.data.userId });
  refresh();
  return ok({ id: g.id });
}

/** Revoking keeps the row (revokedAt) so history shows who held what, when. */
export async function revokeHrOpsRole(grantId: string): Promise<Result<{ id: string }>> {
  const a = await admin();
  if (!a.success) return a;
  const g = await prisma.hrOpsRoleGrant.findUnique({ where: { id: grantId }, select: { id: true, userId: true, role: true, revokedAt: true } });
  if (!g || g.revokedAt) return no("That role is not active.");
  if (FINANCE_POWER_ROLES.includes(g.role)) {
    const refusal = await financePowerRefusal(a.data.viewer);
    if (refusal) return no(refusal);
  }
  if (g.userId === a.data.userId && (g.role === "CEO" || g.role === "MANAGEMENT") && !a.data.viewer.isSuperAdmin) {
    const others = await prisma.hrOpsRoleGrant.count({ where: { role: { in: ["CEO", "MANAGEMENT"] }, revokedAt: null, legalEntityId: null, departmentId: null, location: null, NOT: { userId: g.userId } } });
    if (others === 0) return no("You are the only person who can manage HR-ops — grant someone else first.");
  }
  await prisma.hrOpsRoleGrant.update({ where: { id: g.id }, data: { revokedAt: new Date() } });
  await writeHrOpsAudit({ entityType: "HrOpsRoleGrant", entityId: g.id, action: "ROLE_REVOKED", oldValue: { userId: g.userId, role: g.role }, actorId: a.data.userId });
  refresh();
  return ok({ id: g.id });
}

const CategorySchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2, "Name the category.").max(80),
  autoVerify: z.boolean(),
  evidenceRequired: z.boolean(),
  isActive: z.boolean(),
});

export async function saveHrTaskCategory(input: z.input<typeof CategorySchema>): Promise<Result<{ id: string }>> {
  const a = await admin();
  if (!a.success) return a;
  const p = CategorySchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const d = p.data;
  if (d.id) {
    const before = await prisma.hrTaskCategory.findUnique({ where: { id: d.id } });
    if (!before) return no("Category not found.");
    const c = await prisma.hrTaskCategory.update({ where: { id: d.id }, data: { name: d.name, autoVerify: d.autoVerify, evidenceRequired: d.evidenceRequired, isActive: d.isActive } });
    await writeHrOpsAudit({ entityType: "HrTaskCategory", entityId: c.id, action: "CATEGORY_UPDATED", oldValue: { name: before.name, autoVerify: before.autoVerify, evidenceRequired: before.evidenceRequired, isActive: before.isActive }, newValue: d, actorId: a.data.userId });
    refresh();
    return ok({ id: c.id });
  }
  const key = d.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || `category-${Date.now()}`;
  if (await prisma.hrTaskCategory.findUnique({ where: { key } })) return no("A category with that name exists.");
  const c = await prisma.hrTaskCategory.create({ data: { key, name: d.name, autoVerify: d.autoVerify, evidenceRequired: d.evidenceRequired, isActive: d.isActive } });
  await writeHrOpsAudit({ entityType: "HrTaskCategory", entityId: c.id, action: "CATEGORY_CREATED", newValue: d, actorId: a.data.userId });
  refresh();
  return ok({ id: c.id });
}

const CalendarSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2).max(80),
  teamKey: z.string().trim().max(40).optional().nullable(),
  legalEntityId: z.string().optional().nullable(),
  workStart: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  workEnd: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  weeklyOffs: z.array(z.number().int().min(0).max(6)).max(6, "Leave at least one working day."),
});

export async function saveWorkCalendar(input: z.input<typeof CalendarSchema>): Promise<Result<{ id: string }>> {
  const a = await admin();
  if (!a.success) return a;
  const p = CalendarSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const d = p.data;
  if (d.workEnd <= d.workStart) return no("The working day must end after it starts.");
  const data = { name: d.name, teamKey: d.teamKey || null, legalEntityId: d.legalEntityId || null, workStart: d.workStart, workEnd: d.workEnd, weeklyOffs: Array.from(new Set(d.weeklyOffs)).sort() };
  const before = d.id ? await prisma.hrWorkCalendar.findUnique({ where: { id: d.id } }) : null;
  const c = d.id ? await prisma.hrWorkCalendar.update({ where: { id: d.id }, data }) : await prisma.hrWorkCalendar.create({ data });
  await writeHrOpsAudit({ entityType: "HrWorkCalendar", entityId: c.id, action: d.id ? "CALENDAR_UPDATED" : "CALENDAR_CREATED", oldValue: before, newValue: data, actorId: a.data.userId });
  refresh();
  return ok({ id: c.id });
}

/**
 * Seed what the module needs to start, idempotently: task categories, the
 * spec 5.2 checklist templates, HR's
 * calendar (10:00–19:00, Sunday off — owner decision 16.1) and the sales
 * team's calendar (Tuesday off — spec 1.1), and the default approval clock.
 * Never overwrites anything already there.
 */
export async function ensureHrOpsDefaults(): Promise<Result<{ created: string[] }>> {
  const a = await admin();
  if (!a.success) return a;
  const created: string[] = [];
  created.push(...(await addMissingTaskCategories()).map((n) => `category: ${n}`));
  if (!(await prisma.hrWorkCalendar.findFirst({ where: { teamKey: "HR" }, select: { id: true } }))) {
    await prisma.hrWorkCalendar.create({ data: { name: "HR", teamKey: "HR", workStart: "10:00", workEnd: "19:00", weeklyOffs: [0], isDefault: true } });
    created.push("calendar: HR (10:00–19:00, Sunday off)");
  }
  if (!(await prisma.hrWorkCalendar.findFirst({ where: { teamKey: "SALES" }, select: { id: true } }))) {
    await prisma.hrWorkCalendar.create({ data: { name: "Sales", teamKey: "SALES", workStart: "10:30", workEnd: "19:30", weeklyOffs: [2] } });
    created.push("calendar: Sales (10:30–19:30, Tuesday off)");
  }
  if (!(await prisma.hrOpsSetting.findUnique({ where: { key: "approval.dueHours" }, select: { key: true } }))) {
    await prisma.hrOpsSetting.create({ data: { key: "approval.dueHours", value: 24, updatedById: a.data.userId } });
    created.push("setting: approvals due within 24 hours");
  }
  created.push(...(await seedChecklistDefaults(a.data.userId)));
  if (created.length) await writeHrOpsAudit({ entityType: "HrOps", entityId: "defaults", action: "DEFAULTS_SEEDED", newValue: created, actorId: a.data.userId });
  refresh();
  return ok({ created });
}

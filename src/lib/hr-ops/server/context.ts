// ============================================================
// HR-ops server context: who is asking, what they hold, whether the module
// is switched on. Every HR-ops action and page starts here.
// ============================================================

import "server-only";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { reportsOf, type Grant, type HrOpsRole, type Viewer } from "../access";
import { ensureHrOpsGuards, guardMessage, isGuardError } from "../db-guards";

export { HR_OPS_FLAGS, HR_OPS_FLAG_LABEL, isHrOpsFlagOn, type HrOpsFlagKey } from "./flags";

export interface HrOpsContext {
  userId: string;
  userName: string | null;
  /** The CRM role (User.role) — used only where an existing module's own permission still applies (recruitment, D50). */
  role: string | null;
  viewer: Viewer;
}

/** Build the viewer for the signed-in user, or null when signed out. */
export async function getHrOpsContext(): Promise<HrOpsContext | null> {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string; name?: string | null } | undefined;
  if (!user?.id) return null;
  return buildContext(user.id, user.role ?? null, user.name ?? null);
}

export async function buildContext(userId: string, role: string | null, userName: string | null): Promise<HrOpsContext> {
  const [grants, me, org, managementGrants] = await Promise.all([
    prisma.hrOpsRoleGrant.findMany({
      where: { userId, revokedAt: null },
      select: { role: true, legalEntityId: true, departmentId: true, location: true },
    }),
    prisma.employee.findFirst({ where: { userId, deletedAt: null }, select: { id: true } }),
    prisma.employee.findMany({ where: { deletedAt: null }, select: { id: true, reportingManagerId: true } }),
    prisma.hrOpsRoleGrant.count({ where: { role: { in: ["CEO", "MANAGEMENT"] }, revokedAt: null, legalEntityId: null, departmentId: null, location: null, user: { isActive: true } } }),
  ]);
  const viewer: Viewer = {
    userId,
    employeeId: me?.id ?? null,
    grants: grants.map((g): Grant => ({ role: g.role as HrOpsRole, legalEntityId: g.legalEntityId, departmentId: g.departmentId, location: g.location })),
    isSuperAdmin: role === "SUPER_ADMIN",
    bootstrapOpen: managementGrants === 0,
    managedEmployeeIds: me ? reportsOf(org, me.id) : new Set(),
  };
  return { userId, userName, role, viewer };
}

export interface AuditInput {
  entityType: string;
  entityId: string;
  action: string;
  field?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  actorId?: string | null;
  source?: "UI" | "API" | "SYSTEM";
  reason?: string | null;
  approvedById?: string | null;
}

const asText = (v: unknown) => (v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v));

/** Append to the HR-ops audit log. Never throws: an audit write must not be the reason an action fails. */
export async function writeHrOpsAudit(a: AuditInput): Promise<void> {
  try {
    await ensureHrOpsGuards(prisma);
    await prisma.hrOpsAuditEvent.create({
      data: {
        entityType: a.entityType,
        entityId: a.entityId,
        action: a.action,
        field: a.field ?? null,
        oldValue: asText(a.oldValue),
        newValue: asText(a.newValue),
        actorId: a.actorId ?? null,
        source: a.source ?? "UI",
        reason: a.reason ?? null,
        approvedById: a.approvedById ?? null,
      },
    });
  } catch (e) {
    console.error("[HR_OPS_AUDIT]", a.action, a.entityId, e);
  }
}

/** The audit action for a view of a confidential record (spec 2.1). Not a change: the integrity scan ignores it. */
export const VIEW_ACTION = "VIEWED";

/**
 * Spec 2.1 ("log every view and export of confidential records"; A6, S-2): one
 * audit row per view, naming the records by id only — never their text.
 * Never throws (a logging failure must not hide the page).
 */
export async function logConfidentialView(actorId: string, entityType: string, ids: readonly string[], what?: string): Promise<void> {
  if (!ids.length) return;
  await writeHrOpsAudit({ entityType, entityId: ids.length === 1 ? ids[0] : `${ids.length} records`, action: VIEW_ACTION, newValue: { ids: [...ids].slice(0, 500), ...(what ? { what } : {}) }, actorId });
}

/**
 * Turn a thrown error into a person-facing message. A database guard refusal
 * is also logged, because "attempts to backdate or alter closed records" are
 * an integrity check (spec 9).
 */
export async function explainFailure(e: unknown, ctx: { actorId: string; entityType: string; entityId: string }): Promise<string> {
  if (isGuardError(e)) {
    const msg = guardMessage(e);
    await writeHrOpsAudit({ entityType: ctx.entityType, entityId: ctx.entityId, action: "GUARD_REFUSED", actorId: ctx.actorId, reason: msg });
    return `Not allowed: ${msg}.`;
  }
  console.error("[HR_OPS]", ctx.entityType, ctx.entityId, e);
  return "Something went wrong — nothing was changed. Try again.";
}

// ============================================================
// Grievance conflicts on the server (spec 2.1, security review S-1): loads the
// reporting chains and the about-person's HR-ops roles that the pure rule in
// ../grievance-access.ts needs, filters lists, finds who may handle a new
// grievance, and routes it to them — or, when nobody outside the person's
// reporting line holds the permission, alerts the CRM admins instead of
// leaving it orphaned. Messages carry a code and a link, never the text.
// ============================================================

import { prisma } from "@/lib/prisma";
import { reportSystemFailure } from "@/lib/ops-alert";
import type { Grant, HrOpsRole, Viewer } from "../access";
import { canHandleGrievance, conflictMessage, handlerRolesFor, hasGrievancePermission, subjectLevel, whoHandles, type GrievanceLine, type GrievanceRowRef, type GrievanceSubject } from "../grievance-access";
import { notifyNow } from "./engine-runner";

/** A short code for a grievance (no text, no names) — the same as the dashboards'. */
export const grievanceRef = (id: string) => `G-${id.slice(-6).toUpperCase()}`;

type OrgRow = { id: string; reportingManagerId: string | null; userId: string | null };

export interface GrievanceOrg {
  byId: Map<string, OrgRow>;
  byUser: Map<string, OrgRow>;
}

/** Every employee's manager and login (deleted ones too: the chain walk matches the database guard's). */
export async function loadGrievanceOrg(): Promise<GrievanceOrg> {
  const rows = await prisma.employee.findMany({ select: { id: true, reportingManagerId: true, userId: true } });
  const byUser = new Map<string, OrgRow>();
  for (const r of rows) if (r.userId && !byUser.has(r.userId)) byUser.set(r.userId, r);
  return { byId: new Map(rows.map((r) => [r.id, r])), byUser };
}

/** An employee's managers, upwards, nearest first (cycle-safe, at most 25 levels like the guards). */
export function chainOf(org: GrievanceOrg, employeeId: string | null): string[] {
  const out: string[] = [];
  let cur = employeeId ? (org.byId.get(employeeId)?.reportingManagerId ?? null) : null;
  for (let i = 0; cur && i < 25 && cur !== employeeId && !out.includes(cur); i++) {
    out.push(cur);
    cur = org.byId.get(cur)?.reportingManagerId ?? null;
  }
  return out;
}

type GrantRow = { userId: string; role: string; legalEntityId: string | null; departmentId: string | null; location: string | null };

/** The subjects of these grievances, with their roles per company. */
async function loadSubjects(org: GrievanceOrg, rows: readonly GrievanceRowRef[]): Promise<(g: GrievanceRowRef) => GrievanceSubject | null> {
  const aboutIds = Array.from(new Set(rows.map((r) => r.aboutEmployeeId).filter((x): x is string => !!x)));
  const userIds = aboutIds.map((id) => org.byId.get(id)?.userId).filter((x): x is string => !!x);
  const grants: GrantRow[] = userIds.length ? await prisma.hrOpsRoleGrant.findMany({ where: { userId: { in: userIds }, revokedAt: null }, select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true } }) : [];
  return (g) => {
    if (!g.aboutEmployeeId) return null;
    const e = org.byId.get(g.aboutEmployeeId);
    // Seniority counts any grant in the company (department or location scoped too): the higher the level, the fewer may handle it.
    const roles = e?.userId ? grants.filter((x) => x.userId === e.userId && (x.legalEntityId == null || x.legalEntityId === g.legalEntityId)).map((x) => x.role as HrOpsRole) : [];
    return { employeeId: g.aboutEmployeeId, userId: e?.userId ?? null, managerChain: chainOf(org, g.aboutEmployeeId), roles };
  };
}

export interface GrievanceGate {
  line: (g: GrievanceRowRef) => GrievanceLine;
  canHandle: (g: GrievanceRowRef) => boolean;
  /** Null when the viewer may handle it; otherwise the sentence to show (or "not found" without the permission). */
  refusal: (g: GrievanceRowRef) => string | null;
}

/** The viewer's gate for these grievance rows. */
export async function grievanceGate(viewer: Viewer, rows: readonly GrievanceRowRef[]): Promise<GrievanceGate> {
  const org = await loadGrievanceOrg();
  const subjectOf = await loadSubjects(org, rows);
  const viewerChain = chainOf(org, viewer.employeeId);
  const line = (g: GrievanceRowRef): GrievanceLine => ({ subject: subjectOf(g), viewerChain });
  return {
    line,
    canHandle: (g) => canHandleGrievance(viewer, g, line(g)),
    refusal: (g) => {
      const l = line(g);
      if (!hasGrievancePermission(viewer, g)) return "Grievance not found.";
      return canHandleGrievance(viewer, g, l) ? null : conflictMessage(g, l.subject);
    },
  };
}

/**
 * Everyone who may handle this grievance: active users holding its handler
 * roles for the company (POSH: the committee) who are not conflicted.
 */
export async function grievanceHandlers(g: GrievanceRowRef, org?: GrievanceOrg): Promise<string[]> {
  const o = org ?? (await loadGrievanceOrg());
  const subject = (await loadSubjects(o, [g]))(g);
  const roles: HrOpsRole[] = g.type === "POSH" ? ["POSH_COMMITTEE"] : handlerRolesFor(subject ? subjectLevel(subject.roles) : "STAFF");
  const candidates = await prisma.hrOpsRoleGrant.findMany({ where: { role: { in: roles }, revokedAt: null, user: { isActive: true } }, select: { userId: true } });
  const userIds = Array.from(new Set(candidates.map((c) => c.userId)));
  if (!userIds.length) return [];
  const all = await prisma.hrOpsRoleGrant.findMany({ where: { userId: { in: userIds }, revokedAt: null }, select: { userId: true, role: true, legalEntityId: true, departmentId: true, location: true } });
  return userIds.filter((userId) => {
    const employeeId = o.byUser.get(userId)?.id ?? null;
    const v: Viewer = {
      userId,
      employeeId,
      grants: all.filter((x) => x.userId === userId).map((x): Grant => ({ role: x.role as HrOpsRole, legalEntityId: x.legalEntityId, departmentId: x.departmentId, location: x.location })),
      isSuperAdmin: false,
      bootstrapOpen: false,
      managedEmployeeIds: new Set(),
    };
    return canHandleGrievance(v, g, { subject, viewerChain: chainOf(o, employeeId) });
  });
}

/**
 * A new grievance goes to those who may handle it — never to the person it is
 * about or anyone in their reporting line. If nobody qualifies, the CRM admins
 * are alerted (no type, no text: only the code and the company) so someone
 * outside the line can be granted. Never throws.
 */
export async function routeNewGrievance(g: GrievanceRowRef & { id: string }, recordedById: string): Promise<{ handlers: number; handledBy: string }> {
  try {
    const org = await loadGrievanceOrg();
    const handlers = await grievanceHandlers(g, org);
    const subject = (await loadSubjects(org, [g]))(g);
    const handledBy = whoHandles(g, subject);
    if (!handlers.length) {
      const company = await prisma.legalEntity.findUnique({ where: { id: g.legalEntityId }, select: { name: true } });
      await reportSystemFailure({
        area: "HR grievances",
        title: `Nobody may handle confidential record ${grievanceRef(g.id)}`,
        detail: `${company?.name ?? "A company"}: everyone who holds the permission for this record is the person it concerns or in their reporting line. Grant the role to someone outside that line (HR accountability settings); they will see it on the HR records page.`,
        actionUrl: "/hr-ops/settings",
      });
      return { handlers: 0, handledBy };
    }
    const to = handlers.filter((u) => u !== recordedById);
    if (to.length) {
      await notifyNow(
        to.map((userId) => ({
          userId,
          kind: "ASSIGNED",
          ruleKey: "grievance-raised",
          occurrence: "raised",
          entityType: "HrGrievance",
          entityId: g.id,
          title: g.type === "POSH" ? `A complaint for the Internal Committee: ${grievanceRef(g.id)}` : `A grievance to handle: ${grievanceRef(g.id)}`,
          link: `/hr-ops/records?ids=${g.id}`,
          priority: "HIGH" as const,
        })),
      );
    }
    return { handlers: handlers.length, handledBy };
  } catch (e) {
    console.error("[HR_OPS] routeNewGrievance", e);
    return { handlers: -1, handledBy: "" };
  }
}

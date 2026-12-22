// ============================================================
// finance-ops: who is acting (DECISIONS F1).
// MD = an active, unscoped HR-ops CEO grant (the database guards check the
// same thing). Finance = a FINANCE grant, or the CRM Finance role. Event
// Operations = an EVENT_OPERATIONS grant only (the database checks it too).
// ============================================================

import "server-only";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { ensureFinanceOpsGuards } from "@/lib/finance-ops/db-guards";

const CRM_FINANCE_ROLES = new Set(["FINANCE"]);

export interface FinActor {
  userId: string;
  name: string;
  crmRole: string | null;
  isMd: boolean;
  isFinance: boolean;
  isEventOps: boolean;
}

/** Build the actor for a user id (also used by tests). */
export async function finActorFor(userId: string, crmRole: string | null, name: string | null): Promise<FinActor> {
  const grants = await prisma.hrOpsRoleGrant.findMany({
    where: { userId, revokedAt: null, role: { in: ["CEO", "FINANCE", "EVENT_OPERATIONS"] } },
    select: { role: true, legalEntityId: true, departmentId: true, location: true },
  });
  const unscoped = (r: string) => grants.some((g) => g.role === r && g.legalEntityId == null && g.departmentId == null && g.location == null);
  return {
    userId,
    name: name ?? "Someone",
    crmRole,
    isMd: unscoped("CEO"),
    isFinance: grants.some((g) => g.role === "FINANCE") || (crmRole != null && CRM_FINANCE_ROLES.has(crmRole)),
    // Grant only (review: a CRM role can be given by Finance itself, so it would
    // let one person both confirm the work and prepare the payment).
    isEventOps: grants.some((g) => g.role === "EVENT_OPERATIONS"),
  };
}

export async function getFinActor(): Promise<FinActor | null> {
  const session = await auth();
  const u = session?.user as { id?: string; role?: string; name?: string | null } | undefined;
  if (!u?.id) return null;
  return finActorFor(u.id, u.role ?? null, u.name ?? null);
}

/** Is the finance-ops switch on? */
export function financeOpsOn(): Promise<boolean> {
  return isHrOpsFlagOn("finance_ops");
}

export type Gate = { ok: true; actor: FinActor } | { ok: false; error: string };

/** Signed in, switch on, guards installed. */
export async function finGate(): Promise<Gate> {
  const actor = await getFinActor();
  if (!actor) return { ok: false, error: "Please sign in again." };
  if (!(await financeOpsOn())) return { ok: false, error: "Finance controls are switched off." };
  await ensureFinanceOpsGuards(prisma);
  return { ok: true, actor };
}

/**
 * F19: with the switch on, the bank balance, the forecast and payment totals
 * are for the MD and Finance only (Admin and Auditor logins included). True
 * when this caller must be refused. Switch off: nothing changes.
 */
export async function moneyRefused(): Promise<boolean> {
  if (!(await financeOpsOn())) return false;
  const a = await getFinActor();
  return !(a && (a.isMd || a.isFinance));
}

export const MONEY_REFUSED = "Only the MD and Finance can see the bank balance, the forecast and payments.";

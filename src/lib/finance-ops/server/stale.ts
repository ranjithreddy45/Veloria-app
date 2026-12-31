// ============================================================
// finance-ops: which queued messages are no longer true when the outbox
// drains (an item resolved, a run decided, a bank account checked). They are
// skipped, not sent (the HR-ops rule, AC 15). Called from drainDeliveries.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";

const WATCHED = new Set(["FinChaseItem", "FinPaymentRun", "FinVendorBankAccount"]);

/** "entityType|entityId" of finance messages whose subject is no longer live. */
export async function financeStale(due: { entityType: string; entityId: string }[]): Promise<Set<string>> {
  const ids = (t: string) => [...new Set(due.filter((d) => d.entityType === t).map((d) => d.entityId))];
  const [items, runs, accounts] = [ids("FinChaseItem"), ids("FinPaymentRun"), ids("FinVendorBankAccount")];
  if (!items.length && !runs.length && !accounts.length) return new Set();
  const [i, r, a, pendingInRuns] = await Promise.all([
    items.length ? prisma.finChaseItem.findMany({ where: { id: { in: items }, status: "OPEN" }, select: { id: true } }) : [],
    runs.length ? prisma.finPaymentRun.findMany({ where: { id: { in: runs }, status: { not: "DECIDED" } }, select: { id: true } }) : [],
    accounts.length ? prisma.finVendorBankAccount.findMany({ where: { id: { in: accounts }, status: "PENDING" }, select: { id: true } }) : [],
    runs.length ? prisma.payout.groupBy({ by: ["runId"], where: { runId: { in: runs }, status: "PENDING" }, _count: { _all: true } }) : [],
  ]);
  const withPending = new Set(pendingInRuns.map((p) => p.runId));
  const live = new Set<string>([
    ...i.map((x) => `FinChaseItem|${x.id}`),
    ...r.filter((x) => withPending.has(x.id)).map((x) => `FinPaymentRun|${x.id}`),
    ...a.map((x) => `FinVendorBankAccount|${x.id}`),
  ]);
  return new Set(due.filter((d) => WATCHED.has(d.entityType) && !live.has(`${d.entityType}|${d.entityId}`)).map((d) => `${d.entityType}|${d.entityId}`));
}

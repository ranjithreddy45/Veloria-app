// ============================================================
// finance-ops: corporate credit (spec §4). One record, FinCorporateCredit,
// read by the chasing (step 3) and number 1 (step 4), so one MD approval
// changes both. Credit waiting for the MD, or removed, counts nowhere.
// ============================================================

import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Db = Prisma.TransactionClient | typeof prisma;

/** Invoice id → credit date (YYYY-MM-DD) for approved credit still in force. */
export async function approvedCreditDays(db: Db, invoiceIds: readonly string[]): Promise<Map<string, string>> {
  if (!invoiceIds.length) return new Map();
  const rows = await db.finCorporateCredit.findMany({
    where: { invoiceId: { in: [...invoiceIds] }, approvedAt: { not: null }, revokedAt: null },
    select: { invoiceId: true, creditDate: true },
    orderBy: [{ approvedAt: "asc" }, { id: "asc" }],
  });
  // At most one is in force per invoice; if two ever were, the later approval wins.
  return new Map(rows.map((r) => [r.invoiceId, r.creditDate.toISOString().slice(0, 10)]));
}

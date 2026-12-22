// ============================================================
// finance-ops: what the two pages show. Read-only, plain JSON out.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { loadPaymentRows, type PaymentRow } from "./payments";
import { bankToday } from "./bank-today";
import { maskAccount, runTitle } from "@/lib/finance-ops/checks";

export interface RowView {
  id: string;
  payee: string;
  amount: number;
  why: string;
  ready: boolean;
  canEnterRun: boolean;
  outsideRunOnly: boolean;
  reasons: string[];
  status: string;
  billNumber: string | null;
  eventName: string | null;
  approvalCancelReason: string | null;
}

const toView = (r: PaymentRow): RowView => ({
  id: r.id,
  payee: r.payee,
  amount: r.amount,
  why: r.check.ready ? r.check.summary : r.check.reasons[0],
  ready: r.check.ready,
  canEnterRun: r.check.canEnterRun,
  outsideRunOnly: r.check.outsideRunOnly,
  reasons: r.check.reasons,
  status: r.status,
  billNumber: r.billNumber,
  eventName: r.eventName,
  approvalCancelReason: r.approvalCancelReason,
});

export interface RunView {
  id: string;
  title: string;
  runDate: string;
  kind: string;
  reason: string | null;
  status: string;
  preparedBy: string;
  preparedById: string;
  rows: RowView[];
}

async function names(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name ?? "Someone"]));
}

/** Runs that still have payments for the MD to decide, oldest run day first. */
export async function openRuns(): Promise<RunView[]> {
  const runs = await prisma.finPaymentRun.findMany({ where: { status: { in: ["OPEN", "SUBMITTED"] } }, orderBy: [{ runDate: "asc" }, { createdAt: "asc" }] });
  const who = await names(runs.map((r) => r.preparedById));
  const out: RunView[] = [];
  for (const run of runs) {
    const rows = await loadPaymentRows(prisma, { runId: run.id, status: { in: ["PENDING", "APPROVED"] } }, run.preparedById);
    out.push({
      id: run.id,
      title: runTitle(run.runDate.toISOString().slice(0, 10), run.kind),
      runDate: run.runDate.toISOString().slice(0, 10),
      kind: run.kind,
      reason: run.reason,
      status: run.status,
      preparedBy: who.get(run.preparedById) ?? "Someone",
      preparedById: run.preparedById,
      rows: rows.map(toView),
    });
  }
  return out;
}

export async function approveScreen() {
  // Today's figure: the statement plus money received and paid since its date (review fix 11).
  const [runs, bank] = await Promise.all([openRuns(), bankToday(prisma, new Date())]);
  return { runs, bank: bank ? { amount: bank.amount, asOf: bank.asOf.toISOString(), adjusted: bank.receivedSince !== 0 || bank.paidSince !== 0 } : null };
}

export interface BankAccountView {
  id: string;
  vendor: string;
  vendorPhone: string | null;
  holder: string;
  account: string;
  status: string;
  addedBy: string;
  createdById: string;
  calledAt: string | null;
  callNote: string | null;
  held: number;
}

export interface WorkView {
  billId: string;
  billNumber: string;
  vendor: string;
  amount: number;
  eventName: string | null;
  eventDate: string | null;
  createdById: string | null;
}

export async function prepareScreen() {
  const runs = await openRuns();
  const inOpenRun = runs.flatMap((r) => r.rows.map((x) => x.id));
  const pendingRows = await loadPaymentRows(prisma, { status: "PENDING", id: { notIn: inOpenRun } }, null);

  const accounts = await prisma.finVendorBankAccount.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" } });
  const vendorIds = [...new Set(accounts.map((a) => a.vendorId))];
  const [vendors, heldCounts, who] = await Promise.all([
    vendorIds.length ? prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, name: true, phone: true } }) : [],
    vendorIds.length
      ? prisma.payout.groupBy({ by: ["vendorId"], where: { vendorId: { in: vendorIds }, holdReason: "BANK_CHANGED", status: { in: ["PENDING", "APPROVED"] } }, _count: { _all: true } })
      : [],
    names(accounts.map((a) => a.createdById)),
  ]);
  const vById = new Map(vendors.map((v) => [v.id, v]));
  const bankAccounts: BankAccountView[] = accounts.map((a) => ({
    id: a.id,
    vendor: vById.get(a.vendorId)?.name ?? "Vendor",
    vendorPhone: vById.get(a.vendorId)?.phone ?? null,
    holder: a.holderName,
    account: a.accountNo ? `${maskAccount(a.accountNo)} · ${a.ifsc ?? ""}` : (a.upiId ?? ""),
    status: a.status,
    addedBy: who.get(a.createdById) ?? "Someone",
    createdById: a.createdById,
    calledAt: a.calledAt?.toISOString() ?? null,
    callNote: a.callNote,
    held: heldCounts.find((h) => h.vendorId === a.vendorId)?._count._all ?? 0,
  }));

  // Approved bills with no work confirmation, that someone could still pay.
  const confirmed = await prisma.finWorkConfirmation.findMany({ select: { billId: true } });
  const bills = await prisma.vendorBill.findMany({
    where: { status: "APPROVED", id: { notIn: confirmed.map((c) => c.billId) } },
    orderBy: [{ eventDate: "asc" }, { createdAt: "asc" }],
    take: 200,
    select: { id: true, billNumber: true, amount: true, eventName: true, eventDate: true, createdById: true, vendorId: true },
  });
  const billVendors = await prisma.vendor.findMany({ where: { id: { in: [...new Set(bills.map((b) => b.vendorId))] } }, select: { id: true, name: true } });
  const bvName = new Map(billVendors.map((v) => [v.id, v.name]));
  const work: WorkView[] = bills.map((b) => ({
    billId: b.id,
    billNumber: b.billNumber,
    vendor: bvName.get(b.vendorId) ?? "Vendor",
    amount: Number(b.amount),
    eventName: b.eventName,
    eventDate: b.eventDate?.toISOString().slice(0, 10) ?? null,
    createdById: b.createdById,
  }));

  const vendorsList = await prisma.vendor.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 1000 });

  return { runs, pending: pendingRows.map(toView), bankAccounts, work, vendors: vendorsList };
}

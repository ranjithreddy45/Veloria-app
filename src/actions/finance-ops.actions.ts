"use server";

// ============================================================
// finance-ops step 2: payment runs, MD approval, vendor bank accounts and
// work-done confirmations (docs/finance-ops/SPEC.md §2, §7; DECISIONS F1–F10).
// Every action needs the finance_ops switch. The database guards
// (src/lib/finance-ops/db-guards.ts) enforce the same locks underneath, so a
// refusal here is a clearer message, not the only defence.
// ============================================================

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { finGate, type FinActor } from "@/lib/finance-ops/server/actor";
import { loadPaymentRows } from "@/lib/finance-ops/server/payments";
import { approvalRefusal, nextRunDay, rupees } from "@/lib/finance-ops/checks";
import { finGuardMessage, isFinGuardError } from "@/lib/finance-ops/db-guards";
import { refused } from "@/lib/finance-ops/server/refused";
import { writeHrOpsAudit } from "@/lib/hr-ops/server/context";

type Result<T> = { success: true; data: T } | { success: false; error: string };
const ok = <T,>(data: T): Result<T> => ({ success: true, data });
const no = (error: string): Result<never> => ({ success: false, error });

function refresh() {
  revalidatePath("/finance/payment-runs");
  revalidatePath("/finance/approve-payments");
  revalidatePath("/payouts");
}

async function as<T>(fn: (actor: FinActor) => Promise<Result<T>>): Promise<Result<T>> {
  const g = await finGate();
  if (!g.ok) return no(g.error);
  try {
    return await fn(g.actor);
  } catch (e) {
    if (isFinGuardError(e)) {
      await writeHrOpsAudit({ entityType: "FinanceOps", entityId: g.actor.userId, action: "GUARD_REFUSED", newValue: finGuardMessage(e), actorId: g.actor.userId });
      return no(finGuardMessage(e));
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") return no("Someone else changed this at the same moment. Refresh and try again.");
    if (e instanceof Refusal) return no(e.message);
    console.error("[FINANCE_OPS]", e);
    return no("Something went wrong. Nothing was changed.");
  }
}

class Refusal extends Error {}

const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0))].slice(0, 200) : []);
const text = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ------------------------------------------------------------
// Payment runs (Finance prepares)
// ------------------------------------------------------------

/**
 * Put pending payments into the next Monday/Thursday run, or into a payment
 * outside a run (statutory or emergency) with a reason. A vendor payment goes
 * in only with an approved order, an approved bill and Event Operations'
 * confirmation that agree (lock 2). A bank-change hold does not stop it going
 * in: the MD sees it listed with the reason and cannot tick it.
 */
export async function addToRun(input: { payoutIds: string[]; outsideRunReason?: string }): Promise<Result<{ runId: string; added: number }>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance prepares payment runs.");
    const payoutIds = ids(input?.payoutIds);
    if (payoutIds.length === 0) return no("Pick at least one payment.");
    const reason = text(input?.outsideRunReason);
    const outside = reason.length > 0;
    if (outside && reason.length < 10) return no("Say why this can't wait for Monday or Thursday.");

    const result = await prisma.$transaction(
      async (tx) => {
        const payouts = await tx.payout.findMany({ where: { id: { in: payoutIds } }, select: { id: true, status: true, runId: true } });
        if (payouts.length !== payoutIds.length) throw new Refusal("A payment was not found. Refresh and try again.");
        const notPending = payouts.filter((p) => p.status !== "PENDING");
        if (notPending.length) throw new Refusal("Only payments waiting for approval can go into a run.");
        // Lock 2: no proof, no run (spec §2.2). A bank-change hold may still go in; the MD sees it held.
        const checked = await loadPaymentRows(tx, { id: { in: payoutIds } }, actor.userId);
        const unproved = checked.find((r) => !r.check.canEnterRun);
        if (unproved) throw new Refusal(`${unproved.payee} can't go into a run: ${unproved.check.proof[0] ?? unproved.check.reasons[0]}.`);
        // An advance has no bill or work to show: only outside a run, with a reason (F20).
        const advance = checked.find((r) => r.check.outsideRunOnly);
        if (advance && !outside) throw new Refusal(`${advance.payee} is an advance: send it outside a run and say why.`);
        const inRun = payouts.filter((p) => p.runId);
        if (inRun.length) {
          const runs = await tx.finPaymentRun.findMany({ where: { id: { in: inRun.map((p) => p.runId!) }, status: { not: "DECIDED" } }, select: { id: true } });
          if (runs.length) throw new Refusal("A payment is already in a run. Take it out of that run first.");
        }
        let run;
        if (outside) {
          run = await tx.finPaymentRun.create({
            data: { runDate: new Date(`${nextRunDay(new Date()).slice(0, 10)}T00:00:00Z`), kind: "OUTSIDE_RUN", reason, preparedById: actor.userId },
          });
        } else {
          const day = nextRunDay(new Date());
          run =
            (await tx.finPaymentRun.findFirst({ where: { kind: "RUN", runDate: new Date(`${day}T00:00:00Z`), status: { in: ["OPEN", "SUBMITTED"] } } })) ??
            (await tx.finPaymentRun.create({ data: { runDate: new Date(`${day}T00:00:00Z`), kind: "RUN", preparedById: actor.userId } }));
        }
        await tx.payout.updateMany({ where: { id: { in: payoutIds }, status: "PENDING" }, data: { runId: run.id, runAddedById: actor.userId } });
        return { runId: run.id, added: payoutIds.length };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    for (const id of payoutIds) {
      await writeHrOpsAudit({ entityType: "Payout", entityId: id, action: "ADDED_TO_RUN", field: "runId", newValue: result.runId, actorId: actor.userId, reason: outside ? reason : null });
    }
    refresh();
    return ok(result);
  });
}

/** Take a payment out of its run (before the MD approves it). */
export async function removeFromRun(input: { payoutId: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance prepares payment runs.");
    const id = text(input?.payoutId, 64);
    const p = await prisma.payout.findUnique({ where: { id }, select: { status: true, runId: true } });
    if (!p?.runId) return no("This payment is not in a run.");
    if (p.status !== "PENDING") return no("An approved payment stays in its run.");
    await prisma.payout.update({ where: { id }, data: { runId: null, runAddedById: null } });
    await writeHrOpsAudit({ entityType: "Payout", entityId: id, action: "REMOVED_FROM_RUN", field: "runId", oldValue: p.runId, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

/** Send the run to the MD. */
export async function submitRun(input: { runId: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!actor.isFinance) return no("Only Finance prepares payment runs.");
    const id = text(input?.runId, 64);
    const run = await prisma.finPaymentRun.findUnique({ where: { id } });
    if (!run || run.status !== "OPEN") return no("This run was already sent to the MD.");
    const count = await prisma.payout.count({ where: { runId: id, status: "PENDING" } });
    if (count === 0) return no("The run is empty.");
    await prisma.finPaymentRun.update({ where: { id }, data: { status: "SUBMITTED", submittedAt: new Date() } });
    await writeHrOpsAudit({ entityType: "FinPaymentRun", entityId: id, action: "SUBMITTED", actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

// ------------------------------------------------------------
// MD approval (screen 3)
// ------------------------------------------------------------

/**
 * The MD approves the ticked payments of a run, all together. Every check is
 * run again here, inside one serializable transaction; one failure approves
 * nothing. The amount and the bank account are fixed at this moment.
 */
export async function approvePayments(input: { runId: string; payoutIds: string[] }): Promise<Result<{ approved: number; total: number }>> {
  return as(async (actor) => {
    const runId = text(input?.runId, 64);
    if (!actor.isMd) return refused(actor.userId, "FinPaymentRun", runId, "Only the MD approves payments.");
    const payoutIds = ids(input?.payoutIds);
    if (payoutIds.length === 0) return no("Pick at least one payment.");

    const result = await prisma.$transaction(
      async (tx) => {
        const run = await tx.finPaymentRun.findUnique({ where: { id: runId } });
        if (!run || run.status === "DECIDED") throw new Refusal("This run is closed. Refresh to see the current one.");
        const rows = await loadPaymentRows(tx, { id: { in: payoutIds } }, run.preparedById);
        if (rows.length !== payoutIds.length) throw new Refusal("A payment was not found. Refresh and try again.");
        for (const r of rows) {
          if (r.runId !== run.id) throw new Refusal(`${r.payee} is not in this run.`);
          const refusal =
            approvalRefusal({ userId: actor.userId, isMd: actor.isMd }, { createdById: r.createdById, preparedById: run.preparedById }) ??
            (r.runAddedById === actor.userId ? "You put this payment in the run, so you can't approve it." : null);
          if (refusal) throw new Refusal(`${r.payee}: ${refusal}`);
          if (!r.check.ready) throw new Refusal(`${r.payee} is held: ${r.check.reasons[0]}. Nothing was approved.`);
        }
        let total = 0;
        for (const r of rows) {
          const flip = await tx.payout.updateMany({
            where: { id: r.id, status: "PENDING", runId: run.id, holdReason: null },
            data: { status: "APPROVED", approvedById: actor.userId, bankAccountId: r.bank.activeId },
          });
          if (flip.count !== 1) throw new Refusal(`${r.payee} changed while you were approving. Nothing was approved.`);
          total += r.amount;
        }
        const left = await tx.payout.count({ where: { runId: run.id, status: "PENDING" } });
        await tx.finPaymentRun.update({
          where: { id: run.id },
          data: { status: left === 0 ? "DECIDED" : run.status === "OPEN" ? "SUBMITTED" : run.status, decidedById: actor.userId, decidedAt: new Date() },
        });
        return { approved: rows.length, total, names: rows.map((r) => [r.id, r.amount] as const) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    for (const [id, amount] of result.names) {
      await writeHrOpsAudit({ entityType: "Payout", entityId: id, action: "APPROVED", field: "status", oldValue: "PENDING", newValue: `APPROVED ${rupees(amount)}`, actorId: actor.userId });
    }
    refresh();
    return ok({ approved: result.approved, total: result.total });
  });
}

// ------------------------------------------------------------
// Vendor bank accounts (DECISIONS F8)
// ------------------------------------------------------------

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI_RE = /^[\w.\-]{2,256}@[a-zA-Z]{2,64}$/;

/** Add a vendor's new bank account. Every unpaid payment to the vendor is held at once. */
export async function addVendorBankAccount(input: { vendorId: string; holderName: string; accountNo?: string; ifsc?: string; upiId?: string }): Promise<Result<{ id: string; held: number }>> {
  return as(async (actor) => {
    if (!actor.isFinance && !actor.isMd) return no("Only Finance or the MD can add a vendor's bank account.");
    const vendorId = text(input?.vendorId, 64);
    const holderName = text(input?.holderName, 120);
    const accountNo = text(input?.accountNo, 34).replace(/\s+/g, "");
    const ifsc = text(input?.ifsc, 11).toUpperCase();
    const upiId = text(input?.upiId, 256);
    if (!holderName) return no("Enter the account holder's name.");
    if (!accountNo && !upiId) return no("Enter an account number and IFSC, or a UPI id.");
    if (accountNo && (!/^\d{6,20}$/.test(accountNo) || !IFSC_RE.test(ifsc))) return no("Check the account number (digits only) and the IFSC (like SBIN0001234).");
    if (upiId && !UPI_RE.test(upiId)) return no("Check the UPI id (like name@bank).");
    const vendor = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true } });
    if (!vendor) return no("Vendor not found.");
    const res = await prisma.$transaction(async (tx) => {
      const held = await tx.payout.count({ where: { vendorId, status: { in: ["PENDING", "APPROVED"] } } });
      const acc = await tx.finVendorBankAccount.create({
        data: { vendorId, holderName, accountNo: accountNo || null, ifsc: accountNo ? ifsc : null, upiId: upiId || null, createdById: actor.userId },
      });
      return { id: acc.id, held };
    });
    await writeHrOpsAudit({ entityType: "FinVendorBankAccount", entityId: res.id, action: "ADDED", field: "vendorId", newValue: vendorId, actorId: actor.userId, reason: res.held ? `${res.held} payment(s) held` : null });
    refresh();
    return ok(res);
  });
}

/** Record the call to the vendor on the phone number already on file. */
export async function recordBankAccountCall(input: { accountId: string; note: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!actor.isFinance && !actor.isMd) return no("Only Finance or the MD can record this call.");
    const id = text(input?.accountId, 64);
    const note = text(input?.note);
    if (note.length < 5) return no("Write what the vendor confirmed on the call.");
    const acc = await prisma.finVendorBankAccount.findUnique({ where: { id } });
    if (!acc || acc.status !== "PENDING") return no("This account is not waiting for a call.");
    // The number on file when the change was asked for (snapshotted by the
    // database). If the vendor's phone was changed since, refuse: never call a
    // number that arrived with the change.
    const vendor = await prisma.vendor.findUnique({ where: { id: acc.vendorId }, select: { phone: true } });
    const phone = acc.phoneOnFile?.trim();
    if (!phone) return no("The vendor had no phone number on file when this account was added. Turn this account down, add the phone from a source you trust, then add the account again.");
    if ((vendor?.phone ?? "").trim() !== phone) return no("The vendor's phone number changed after this account was added. Turn the account down and check both changes with the vendor in person.");
    await prisma.finVendorBankAccount.update({ where: { id }, data: { calledById: actor.userId, calledAt: new Date(), calledPhone: phone, callNote: note } });
    await writeHrOpsAudit({ entityType: "FinVendorBankAccount", entityId: id, action: "CALL_RECORDED", newValue: note, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

/**
 * The MD approves the new account. The old one is retired, the bank-change
 * hold is lifted, and any payment that was already approved goes back to the
 * MD (its bank account changed, so the approval is cancelled by the guard).
 */
export async function approveVendorBankAccount(input: { accountId: string }): Promise<Result<{ released: number }>> {
  return as(async (actor) => {
    const id = text(input?.accountId, 64);
    if (!actor.isMd) return refused(actor.userId, "FinVendorBankAccount", id, "Only the MD approves a new bank account.");
    const res = await prisma.$transaction(
      async (tx) => {
        const acc = await tx.finVendorBankAccount.findUnique({ where: { id } });
        if (!acc || acc.status !== "PENDING") throw new Refusal("This account is not waiting for approval.");
        if (!acc.calledAt) throw new Refusal("Record the call to the vendor first.");
        if (acc.createdById === actor.userId) throw new Refusal("You added this account, so someone else must check it. Ask Finance to add it.");
        await tx.finVendorBankAccount.updateMany({ where: { vendorId: acc.vendorId, status: "ACTIVE" }, data: { status: "RETIRED", retiredAt: new Date() } });
        await tx.finVendorBankAccount.update({ where: { id }, data: { status: "ACTIVE", approvedById: actor.userId } });
        const others = await tx.finVendorBankAccount.count({ where: { vendorId: acc.vendorId, status: "PENDING" } });
        let released = 0;
        if (others === 0) {
          const approved = await tx.payout.updateMany({ where: { vendorId: acc.vendorId, status: "APPROVED" }, data: { bankAccountId: id, holdReason: null, heldAt: null } });
          const pending = await tx.payout.updateMany({ where: { vendorId: acc.vendorId, status: "PENDING", holdReason: "BANK_CHANGED" }, data: { holdReason: null, heldAt: null } });
          released = approved.count + pending.count;
        }
        return { released, vendorId: acc.vendorId };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    await writeHrOpsAudit({ entityType: "FinVendorBankAccount", entityId: id, action: "APPROVED", actorId: actor.userId, reason: `${res.released} payment(s) released for fresh approval` });
    refresh();
    return ok({ released: res.released });
  });
}

/** Turn down a new account (the call did not confirm it). Payments go back to the old account. */
export async function rejectVendorBankAccount(input: { accountId: string; reason: string }): Promise<Result<null>> {
  return as(async (actor) => {
    if (!actor.isFinance && !actor.isMd) return no("Only Finance or the MD can turn down a bank account.");
    const id = text(input?.accountId, 64);
    const reason = text(input?.reason);
    if (reason.length < 5) return no("Say why the account was turned down.");
    await prisma.$transaction(async (tx) => {
      const acc = await tx.finVendorBankAccount.findUnique({ where: { id } });
      if (!acc || acc.status !== "PENDING") throw new Refusal("This account is not waiting for approval.");
      await tx.finVendorBankAccount.update({ where: { id }, data: { status: "RETIRED", retiredAt: new Date(), callNote: acc.callNote ?? reason } });
      const others = await tx.finVendorBankAccount.count({ where: { vendorId: acc.vendorId, status: "PENDING" } });
      if (others === 0) {
        await tx.payout.updateMany({ where: { vendorId: acc.vendorId, status: { in: ["PENDING", "APPROVED"] }, holdReason: "BANK_CHANGED" }, data: { holdReason: null, heldAt: null } });
      }
    });
    await writeHrOpsAudit({ entityType: "FinVendorBankAccount", entityId: id, action: "REJECTED", actorId: actor.userId, reason });
    refresh();
    return ok(null);
  });
}

// ------------------------------------------------------------
// Event Operations: the work was done (DECISIONS F7)
// ------------------------------------------------------------

export async function confirmVendorWork(input: { billId: string; note?: string }): Promise<Result<null>> {
  return as(async (actor) => {
    const billId = text(input?.billId, 64);
    if (!actor.isEventOps) return refused(actor.userId, "VendorBill", billId, "Only Event Operations confirms that a vendor's work was done.");
    const bill = await prisma.vendorBill.findUnique({ where: { id: billId }, select: { status: true, createdById: true } });
    if (!bill) return no("Bill not found.");
    if (bill.status !== "APPROVED") return no("Only an approved bill can be confirmed.");
    if (bill.createdById === actor.userId) return no("You entered this bill, so someone else from Event Operations must confirm the work.");
    const prepared = await prisma.payout.findFirst({ where: { billId, createdById: actor.userId, status: { in: ["PENDING", "APPROVED"] } }, select: { id: true } });
    if (prepared) return no("You prepared a payment for this bill, so someone else must confirm the work.");
    const exists = await prisma.finWorkConfirmation.findUnique({ where: { billId }, select: { id: true } });
    if (exists) return no("The work on this bill is already confirmed.");
    const row = await prisma.finWorkConfirmation.create({ data: { billId, confirmedById: actor.userId, note: text(input?.note) || null } });
    await writeHrOpsAudit({ entityType: "VendorBill", entityId: billId, action: "WORK_CONFIRMED", newValue: row.id, actorId: actor.userId });
    refresh();
    return ok(null);
  });
}

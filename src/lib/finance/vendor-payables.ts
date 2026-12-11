// ============================================================
// Vendor payables — the IO half (runs inside a caller's transaction).
// ------------------------------------------------------------
// syncVendorBillsFromQuotation(): one quotation-sourced VendorBill per vendor
// package line of a CONVERTED (slot-blocked) quotation. Idempotent: re-run it
// after a revision and amounts follow the quote. The rules live in the pure
// vendor-payables-plan.ts; this file only reads, applies and posts.
//
// GL choice for an APPROVED (already accrued) bill whose amount changes: we
// post a DELTA accrual in the same transaction (Dr expense / Cr AP 2010 for an
// increase, the reverse for a decrease), keyed vbadj_<billId>_<n>. The delta
// is computed from the stored bill amount, which is updated in the same
// transaction, so a re-run posts nothing more — that is the idempotency. When
// posting is not safely possible (chart of accounts missing, or today's period
// closed) the line's change is REFUSED and reported in notes rather than
// letting the books and the bill drift apart. Nothing here may throw a DB error
// mid-transaction for a foreseeable reason, because that would abort the
// caller's quote revision/conversion; everything is pre-checked instead.
//
// Also home to the shared tx-level accrual / advance-netting / payout-GL
// helpers that Vendor Bills, Payouts and Vendor Payments all reuse.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { postWithinTx, fyForDate, periodForDate } from "./ledger";
import { FIN_ACCOUNT_CODES } from "./coa-seed";
import { postPayoutPaid } from "./payables";
import { logActivity } from "@/lib/activity-logger";
import { reportSystemFailure } from "@/lib/ops-alert";
import {
  resolveVendorLines,
  planVendorBillSync,
  expenseCodeForCategory,
  billApprovalRefusal,
  quoteBillBookingEnded,
  round2,
  type PlanCatalogPackage,
  type PlanExistingBill,
  type PlanQuoteLine,
  type ResolvedVendorLine,
} from "./vendor-payables-plan";

type Tx = Prisma.TransactionClient;

export interface VendorPayablesSyncResult { created: number; updated: number; cancelled: number; skipped: number; notes: string[] }

const AP_CODE = FIN_ACCOUNT_CODES.creditors; // 2010
const ADV_CODE = FIN_ACCOUNT_CODES.advancesToVendors; // 1300
const EPS = 0.005;
const dec = (n: number) => new Prisma.Decimal(round2(n).toFixed(2));
const inr = (n: number) => `₹${round2(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

// ------------------------------------------------------------
// Bill numbers — VB-YYMM-#### (same series as Vendor Bills). Collision-checked
// up front: a P2002 inside an interactive transaction would abort it.
// ------------------------------------------------------------
export function vendorBillNumberCandidate(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const y = String(ist.getUTCFullYear()).slice(2);
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `VB-${y}${m}-${rand}`;
}

export async function allocateVendorBillNumber(tx: Tx): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const candidate = vendorBillNumberCandidate();
    const taken = await tx.vendorBill.findUnique({ where: { billNumber: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  // 8 misses in a 9,000-number month series: fall back to a longer suffix.
  return `${vendorBillNumberCandidate().slice(0, 8)}${Date.now().toString().slice(-6)}`;
}

// ------------------------------------------------------------
// Accrual (Finance approval of a bill): Dr expense / Cr AP 2010.
// ------------------------------------------------------------
async function accountIds(tx: Tx, codes: string[]): Promise<Map<string, string>> {
  const rows = await tx.finAccount.findMany({ where: { code: { in: Array.from(new Set(codes)) } }, select: { id: true, code: true } });
  return new Map(rows.map((a) => [a.code, a.id]));
}

/**
 * Approve (accrue) a DRAFT bill inside the caller's transaction. Throws a
 * plain-English Error when it can't (not a draft, already accrued, same
 * person who raised it, chart of accounts not set up).
 */
export async function accrueVendorBillWithinTx(
  tx: Tx,
  billId: string,
  actor: { id: string; role?: string | null },
): Promise<{ entryNo: string; amount: number; vendorId: string }> {
  const bill = await tx.vendorBill.findUnique({ where: { id: billId } });
  if (!bill) throw new Error("Bill not found.");
  if (bill.status !== "DRAFT" || bill.accrualJournalEntryId) throw new Error("Only a draft bill that isn't accrued yet can be approved.");
  // Maker-checker: the person who raised a bill (for a quotation bill: who
  // booked / re-priced the quote) can't also accrue it. SUPER_ADMIN is exempt
  // for quotation bills only (see billApprovalRefusal).
  const refusal = billApprovalRefusal(bill, actor);
  if (refusal) throw new Error(refusal);
  // A quotation bill for an event whose booking was cancelled must not be
  // accrued (the booking-ended sync cancels it; this is the backstop).
  if (bill.source === "QUOTATION") {
    const booking = bill.bookingId ? await tx.booking.findUnique({ where: { id: bill.bookingId }, select: { status: true } }) : null;
    if (quoteBillBookingEnded(bill, booking?.status ?? null)) {
      throw new Error(`The booking for ${bill.billNumber}'s event was cancelled, so this bill can't be approved. Use Close entries on its event in Vendor Payments to close it.`);
    }
  }

  const ids = await accountIds(tx, [bill.expenseCode, AP_CODE]);
  const expId = ids.get(bill.expenseCode);
  const apId = ids.get(AP_CODE);
  if (!expId) throw new Error(`Event cost account (${bill.expenseCode}) is missing — seed the chart of accounts in Finance first.`);
  if (!apId) throw new Error(`Accounts Payable account (${AP_CODE}) is missing — seed the chart of accounts in Finance first.`);
  const amount = Number(bill.amount);

  // Claim the draft atomically first: a second approver racing this one (or a
  // double click) updates 0 rows and stops here instead of accruing twice.
  const claimed = await tx.vendorBill.updateMany({
    where: { id: billId, status: "DRAFT", accrualJournalEntryId: null },
    data: { status: "APPROVED", approvedById: actor.id, approvedAt: new Date() },
  });
  if (claimed.count === 0) throw new Error("This bill was just approved by someone else.");

  const entry = await postWithinTx(tx, {
    date: new Date(),
    narration: `Vendor bill ${bill.billNumber}`,
    sourceModule: "PAYABLE",
    sourceRefId: bill.id,
    createdById: actor.id,
    lines: [
      { accountId: expId, debit: amount, narration: "Vendor cost accrual" },
      { accountId: apId, credit: amount, narration: "Payable to vendor" },
    ],
  });
  await tx.vendorBill.update({ where: { id: billId }, data: { accrualJournalEntryId: entry.id } });
  return { entryNo: entry.entryNo, amount, vendorId: bill.vendorId };
}

/**
 * Net paid vendor ADVANCES (in 1300) against an approved bill: Dr AP / Cr 1300
 * for what fits. Idempotent (works from the bill's stored netted total and PAID
 * payouts); a no-op when Finance isn't seeded. Returns the amount netted now.
 */
export async function netVendorAdvancesWithinTx(
  tx: Tx,
  billId: string,
  vendorId: string,
  billAmount: number,
  actorId: string | null,
): Promise<number> {
  const ids = await accountIds(tx, [AP_CODE, ADV_CODE]);
  const apId = ids.get(AP_CODE);
  const advId = ids.get(ADV_CODE);
  if (!apId || !advId) return 0;

  const bill = await tx.vendorBill.findUnique({
    where: { id: billId },
    select: { nettedAdvanceAmount: true, payouts: { select: { amount: true, status: true } } },
  });
  if (!bill) return 0;
  const paid = bill.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0);
  let remaining = round2(billAmount - Number(bill.nettedAdvanceAmount ?? 0) - paid);
  if (remaining <= EPS) return 0;

  const advances = await tx.payout.findMany({
    where: { vendorId, isAdvance: true, status: "PAID" },
    orderBy: { createdAt: "asc" },
    select: { id: true, amount: true, nettedAmount: true },
  });
  let netTotal = 0;
  for (const a of advances) {
    if (remaining <= EPS) break;
    const available = round2(Number(a.amount) - Number(a.nettedAmount ?? 0));
    if (available <= EPS) continue;
    const apply = round2(Math.min(available, remaining));
    if (apply <= EPS) continue;
    const newNetted = round2(Number(a.nettedAmount ?? 0) + apply);
    await tx.payout.update({
      where: { id: a.id },
      data: {
        nettedAmount: dec(newNetted),
        ...(newNetted >= Number(a.amount) - EPS ? { nettedBillId: billId } : {}),
      },
    });
    remaining = round2(remaining - apply);
    netTotal = round2(netTotal + apply);
  }
  if (netTotal <= EPS) return 0;

  await tx.vendorBill.update({ where: { id: billId }, data: { nettedAdvanceAmount: { increment: dec(netTotal) } } });
  await postWithinTx(tx, {
    date: new Date(),
    narration: `Vendor advance netting — bill ${billId}`,
    sourceModule: "PAYABLE",
    sourceRefId: `net_${billId}`,
    createdById: actorId,
    lines: [
      { accountId: apId, debit: netTotal, narration: "Net advance vs payable" },
      { accountId: advId, credit: netTotal, narration: "Advance applied to bill" },
    ],
  });
  return netTotal;
}

/**
 * Can the GL take a posting dated `date` right now? Pre-checked so a closed
 * period never throws inside (and aborts) the caller's transaction.
 */
export async function glPeriodOpen(tx: Tx, date: Date): Promise<{ ok: true } | { ok: false; reason: string }> {
  const fy = fyForDate(date);
  const period = periodForDate(date);
  const p = await tx.finPeriod.findUnique({ where: { fy_period: { fy, period } }, select: { status: true } });
  if (p && p.status !== "OPEN") return { ok: false, reason: `the books for ${fy} period ${period} are ${p.status.toLowerCase()}` };
  return { ok: true };
}

/**
 * Post the change to an accrued bill's amount (delta = new − old). Assumes the
 * caller already confirmed the accounts exist and the period is open.
 */
async function postAccrualAdjustment(
  tx: Tx,
  args: { billId: string; billNumber: string; expenseId: string; apId: string; from: number; to: number; actorId: string | null; why: string },
): Promise<void> {
  const delta = round2(args.to - args.from);
  const abs = Math.abs(delta);
  if (abs <= EPS) return;
  const prefix = `vbadj_${args.billId}_`;
  const seq = (await tx.finJournalEntry.count({ where: { sourceModule: "PAYABLE", sourceRefId: { startsWith: prefix } } })) + 1;
  await postWithinTx(tx, {
    date: new Date(),
    narration: `Vendor bill ${args.billNumber} adjusted ${inr(args.from)} → ${inr(args.to)} (${args.why})`,
    sourceModule: "PAYABLE",
    sourceRefId: `${prefix}${seq}`,
    createdById: args.actorId,
    lines:
      delta > 0
        ? [
            { accountId: args.expenseId, debit: abs, narration: "Vendor cost increased" },
            { accountId: args.apId, credit: abs, narration: "More payable to vendor" },
          ]
        : [
            { accountId: args.apId, debit: abs, narration: "Less payable to vendor" },
            { accountId: args.expenseId, credit: abs, narration: "Vendor cost reduced" },
          ],
  });
}

// ------------------------------------------------------------
// Payout → GL (Dr AP / Cr Bank), the one path markPayoutPaid and Vendor
// Payments both use. Never throws; genuine failures are logged + alerted.
// Call it from after() once the PAID payout has committed.
// ------------------------------------------------------------
export async function postPayoutPaidWithAlerts(payoutId: string, actorId: string): Promise<void> {
  try {
    const res = await postPayoutPaid(payoutId, actorId);
    const benign = new Set(["not-seeded", "already-posted", "non-positive-amount"]);
    if (!res.posted && !benign.has(res.reason)) {
      console.error("[PAYOUT_GL_POST_ERROR]", payoutId, res.reason);
      await logActivity({ userId: actorId, action: "updated", entityType: "Payout", entityId: payoutId, changes: { glPostingFailed: res.reason } });
      void reportSystemFailure({
        area: "GL posting",
        title: "Vendor payout failed to post",
        detail: `Payout ${payoutId}: ${res.reason}. AP/cash may be unreconciled.`,
        actionUrl: "/finance",
      });
    }
  } catch (err) {
    console.error("[PAYOUT_GL_POST_ERROR]", err);
    void reportSystemFailure({
      area: "GL posting",
      title: "Vendor payout failed to post",
      detail: `Payout ${payoutId}: ${err instanceof Error ? err.message : "unknown"}. AP/cash may be unreconciled.`,
      actionUrl: "/finance",
    });
  }
}

// ------------------------------------------------------------
// Quote → resolved vendor lines (shared by the sync and the quote preview).
// ------------------------------------------------------------
export async function loadResolvedVendorLines(
  db: Pick<Tx, "vendorPackage">,
  packageLines: readonly PlanQuoteLine[] | null | undefined,
): Promise<ResolvedVendorLine[]> {
  const ids = Array.from(
    new Set((packageLines ?? []).map((l) => (typeof l?.vendorPackageId === "string" ? l.vendorPackageId.trim() : "")).filter(Boolean)),
  );
  if (ids.length === 0) return [];
  const pkgs = await db.vendorPackage.findMany({
    where: { id: { in: ids } },
    select: { id: true, vendorId: true, vendorPrice: true, name: true, category: true },
  });
  const catalog = new Map<string, PlanCatalogPackage>(
    pkgs.map((p) => [p.id, { id: p.id, vendorId: p.vendorId, vendorPrice: p.vendorPrice == null ? null : Number(p.vendorPrice), name: p.name, category: p.category }]),
  );
  return resolveVendorLines(packageLines, catalog);
}

function packageLinesOf(inputsJson: unknown): PlanQuoteLine[] {
  if (!inputsJson || typeof inputsJson !== "object") return [];
  const lines = (inputsJson as { packageLines?: unknown }).packageLines;
  return Array.isArray(lines) ? (lines.filter((l) => l && typeof l === "object") as PlanQuoteLine[]) : [];
}

export function quotationEventName(q: { occasion: string | null; clientName: string | null; quoteNumber: string }, bookingEventName?: string | null): string {
  if (q.occasion) return `${q.occasion} — ${q.clientName ?? "Guest"}`;
  return bookingEventName || `Event for ${q.quoteNumber}`;
}

/**
 * Create / refresh one quotation-sourced VendorBill per vendor package line of a
 * CONVERTED quotation (idempotent; called at slot block and after a revision).
 */
export async function syncVendorBillsFromQuotation(
  tx: Tx,
  args: {
    quotationId: string;
    actorId: string;
    /**
     * Who counts as the MAKER of bills created (or re-priced while still a
     * draft) by this run, for the approve-maker-checker. Default: the actor
     * (slot-block / quote-revision). "slot-blocker": the person who blocked
     * the quote's slot — for Finance's Refresh / one-click backfill, where the
     * clicker didn't price anything. The automated system user never counts.
     */
    maker?: "actor" | "slot-blocker";
  },
): Promise<VendorPayablesSyncResult> {
  const result: VendorPayablesSyncResult = { created: 0, updated: 0, cancelled: 0, skipped: 0, notes: [] };
  const actorId = args.actorId || null;

  const q = await tx.salesQuotation.findUnique({
    where: { id: args.quotationId },
    select: { id: true, quoteNumber: true, status: true, bookingId: true, inputsJson: true, occasion: true, clientName: true, eventDate: true },
  });
  if (!q) {
    result.notes.push("Quotation not found — no vendor payment entries were changed.");
    return result;
  }
  // Bills only ever exist for a quote that was CONVERTED (slot blocked). One
  // that is no longer CONVERTED was unlinked from its cancelled booking and
  // then reopened to draft (reopenSalesQuotation refuses while a booking is
  // linked): any bill still live on it must be closed like a cancelled booking.
  const converted = q.status === "CONVERTED";

  // A CONVERTED quote whose booking was cancelled / released (cancelBooking,
  // releaseHold and the lapsed-hold sweep unlink it; other paths may leave it
  // pointing at a CANCELLED booking): the event won't happen, so its vendor
  // bills are reconciled against an EMPTY set of lines instead of being left
  // live, accrued and payable.
  const booking = converted && q.bookingId
    ? await tx.booking.findUnique({
        where: { id: q.bookingId },
        select: { status: true, date: true, eventName: true, contact: { select: { firstName: true, lastName: true } } },
      })
    : null;
  const bookingEnded = !converted || !q.bookingId || !booking || booking.status === "CANCELLED";

  const existing = await tx.vendorBill.findMany({
    where: { quotationId: q.id },
    orderBy: { createdAt: "asc" },
    select: {
      id: true, billNumber: true, packageLineKey: true, status: true, vendorId: true, amount: true, expenseCode: true,
      accrualJournalEntryId: true, nettedAdvanceAmount: true, notes: true,
      payouts: { select: { amount: true, status: true, referenceNumber: true } },
    },
  });
  if (bookingEnded && !existing.some((b) => b.status !== "CANCELLED")) {
    // Never had (live) bills: nothing to close — the old early return.
    result.notes.push(
      converted
        ? "Vendor payment entries are raised when the slot is blocked; this quotation has no booked slot, so only the preview applies."
        : "Vendor payment entries are raised when the slot is blocked; this quotation isn't booked yet, so only the preview applies.",
    );
    return result;
  }
  const byId = new Map(existing.map((b) => [b.id, b]));

  const eventName = quotationEventName(q, booking?.eventName);
  const eventDate = q.eventDate ?? booking?.date ?? null;
  const contactName = booking?.contact ? [booking.contact.firstName, booking.contact.lastName].filter(Boolean).join(" ").trim() : "";
  const clientName = q.clientName || contactName || null;

  const lines = bookingEnded ? [] : await loadResolvedVendorLines(tx, packageLinesOf(q.inputsJson));
  const fallbackNames = lines.filter((l) => l.usedFallback && !l.skipReason).map((l) => `"${l.name}"`);
  if (fallbackNames.length) {
    result.notes.push(
      `The quote had no frozen vendor cost for ${fallbackNames.join(", ")}, so today's catalogue vendor and vendor price were used.`,
    );
  }
  if (bookingEnded) {
    result.notes.push(`The booking for quotation ${q.quoteNumber} was cancelled, so its vendor payment entries are being closed.`);
  }
  // Payouts raised against a bill but not paid yet. If the bill is cancelled or
  // moves to another vendor they can no longer be paid (markPayoutPaid refuses),
  // so Finance is told to cancel them.
  const queuedNote = (billId: string): string | null => {
    const queued = (byId.get(billId)?.payouts ?? []).filter((p) => p.status === "PENDING" || p.status === "APPROVED");
    if (queued.length === 0) return null;
    const total = round2(queued.reduce((s, p) => s + Number(p.amount), 0));
    const refs = queued.map((p) => p.referenceNumber).filter(Boolean).join(", ");
    return `${inr(total)} is still queued in payout ${refs || "(unpaid)"} for this bill and can no longer be paid against it; cancel that payout on the Payouts page.`;
  };
  const planBills: PlanExistingBill[] = existing.map((b) => ({
    id: b.id,
    billNumber: b.billNumber,
    packageLineKey: b.packageLineKey,
    status: b.status,
    vendorId: b.vendorId,
    amount: Number(b.amount),
    settled: round2(b.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0) + Number(b.nettedAdvanceAmount ?? 0)),
    accrued: b.status === "APPROVED" || !!b.accrualJournalEntryId,
  }));

  // Vendors must exist (VendorBill.vendorId is a plain ref, not an FK).
  const vendorIds = Array.from(new Set(lines.map((l) => l.vendorId).filter((v): v is string => !!v)));
  const vendors = vendorIds.length ? await tx.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, name: true } }) : [];
  const knownVendors = new Set(vendors.map((v) => v.id));
  const vendorNameOf = new Map(vendors.map((v) => [v.id, v.name]));
  for (const l of lines) {
    if (!l.skipReason && l.vendorId && !knownVendors.has(l.vendorId)) l.skipReason = `"${l.name}"'s vendor no longer exists`;
  }

  // Bills Finance already raised BY HAND for this booking (no quotationId): a
  // new quote line for the same vendor must not bill the vendor a second time.
  const manualBillsByVendor = new Map<string, { billNumber: string; vendorName: string | null }>();
  if (!bookingEnded && q.bookingId && lines.length > 0) {
    const manual = await tx.vendorBill.findMany({
      where: { bookingId: q.bookingId, quotationId: null, status: { not: "CANCELLED" }, vendorId: { in: vendorIds } },
      orderBy: { createdAt: "asc" },
      select: { vendorId: true, billNumber: true },
    });
    for (const m of manual) {
      if (!manualBillsByVendor.has(m.vendorId)) manualBillsByVendor.set(m.vendorId, { billNumber: m.billNumber, vendorName: vendorNameOf.get(m.vendorId) ?? null });
    }
  }

  const ops = planVendorBillSync(lines, planBills, { bookingEnded, manualBillsByVendor });

  // Maker of bills this run creates / re-prices as drafts (resolved lazily).
  let makerPromise: Promise<string | null> | null = null;
  const maker = (): Promise<string | null> =>
    (makerPromise ??= resolveBillMaker(tx, q.id, args.maker === "slot-blocker" ? null : actorId, args.maker === "slot-blocker"));

  // GL capability, resolved once and only if some op needs a delta posting.
  let gl: { ok: true; ids: Map<string, string> } | { ok: false; reason: string } | null = null;
  const glFor = async (expenseCode: string) => {
    if (!gl) {
      const period = await glPeriodOpen(tx, new Date());
      const codes = Array.from(new Set([AP_CODE, ...existing.map((b) => b.expenseCode)]));
      const ids = await accountIds(tx, codes);
      gl = !period.ok ? { ok: false, reason: period.reason } : { ok: true, ids };
    }
    if (!gl.ok) return gl;
    const expenseId = gl.ids.get(expenseCode);
    const apId = gl.ids.get(AP_CODE);
    if (!expenseId || !apId) return { ok: false as const, reason: `account ${!apId ? AP_CODE : expenseCode} is missing from the chart of accounts` };
    return { ok: true as const, expenseId, apId };
  };

  const snapshot = (l: ResolvedVendorLine) => ({
    vendorId: l.vendorId as string,
    vendorPackageId: l.vendorPackageId,
    packageLineKey: l.key,
    eventName,
    eventDate,
    clientName,
    category: l.category || null,
    quotedQty: l.qty,
    unitCost: dec(l.unitCost ?? 0),
    amount: dec(l.amount),
    description: `${l.name} — ${l.qty} × ${inr(l.unitCost ?? 0)} (${q.quoteNumber})`,
    bookingId: q.bookingId,
  });

  for (const op of ops) {
    switch (op.kind) {
      case "skip":
        result.skipped++;
        result.notes.push(`Skipped ${op.reason}.`);
        break;
      case "hold": {
        // A kept bill for a cancelled event: any payout still queued on it can
        // no longer be paid either (Vendor Payments / markPayoutPaid refuse).
        const queued = bookingEnded ? queuedNote(op.billId) : null;
        const reason = queued ? `${op.reason} ${queued}` : op.reason;
        result.notes.push(reason);
        await appendNote(tx, byId.get(op.billId)?.notes ?? null, op.billId, reason);
        break;
      }
      case "create": {
        const billNumber = await allocateVendorBillNumber(tx);
        await tx.vendorBill.create({
          data: {
            ...snapshot(op.line),
            billNumber,
            source: "QUOTATION",
            quotationId: q.id,
            expenseCode: expenseCodeForCategory(op.line.category),
            status: "DRAFT",
            // Maker = whoever booked / re-priced the quote (null for the
            // automated system user, e.g. a customer's one-tap), so the same
            // person can't then approve the vendor cost their own quote set.
            createdById: await maker(),
            notes: `Raised automatically from quotation ${q.quoteNumber}${op.line.usedFallback ? " (vendor cost taken from today's catalogue — the quote had none frozen)" : ""}.`,
          },
        });
        result.created++;
        break;
      }
      case "update": {
        const bill = byId.get(op.billId)!;
        if (Math.abs(op.accrualDelta) > EPS) {
          const g = await glFor(bill.expenseCode);
          if (!g.ok) {
            const why = `${op.billNumber} is already approved and accrued, and the ${inr(op.amountBefore)} → ${inr(op.line.amount)} change could not be posted to the books (${g.reason}). The bill was left unchanged. Don't post the adjustment by hand (it would be posted twice): once the books are open again, re-run Refresh on the quotation and it is posted then.`;
            result.notes.push(why);
            await appendNote(tx, bill.notes, bill.id, why);
            break;
          }
          await postAccrualAdjustment(tx, {
            billId: bill.id, billNumber: bill.billNumber, expenseId: g.expenseId, apId: g.apId,
            from: op.amountBefore, to: op.line.amount, actorId, why: `quotation ${q.quoteNumber} revised`,
          });
        }
        const reMaker = bill.status === "DRAFT" && (op.moneyChanged || op.vendorChanged) ? await maker() : null;
        await tx.vendorBill.update({
          where: { id: bill.id },
          data: {
            ...snapshot(op.line),
            source: "QUOTATION",
            // A draft follows the line's category; an accrued bill keeps the
            // account its accrual (and any adjustment) was posted to.
            ...(bill.status === "DRAFT" ? { expenseCode: expenseCodeForCategory(op.line.category) } : {}),
            // A draft re-priced by a person: that person is now its maker.
            ...(reMaker ? { createdById: reMaker } : {}),
          },
        });
        if (op.vendorChanged) {
          const q2 = queuedNote(bill.id);
          if (q2) {
            const why = `${op.billNumber}: the vendor changed on the quote. ${q2}`;
            result.notes.push(why);
            await appendNote(tx, bill.notes, bill.id, why);
          }
        }
        if (op.moneyChanged || op.vendorChanged) {
          result.updated++;
          const what = [
            op.moneyChanged ? `${inr(op.amountBefore)} → ${inr(op.line.amount)}` : null,
            op.vendorChanged ? "vendor changed" : null,
            Math.abs(op.accrualDelta) > EPS ? "GL adjustment posted" : null,
          ].filter(Boolean).join(", ");
          result.notes.push(`${op.billNumber} updated (${what}).`);
        }
        break;
      }
      case "cancel": {
        const bill = byId.get(op.billId)!;
        if (Math.abs(op.accrualDelta) > EPS) {
          const g = await glFor(bill.expenseCode);
          if (!g.ok) {
            const why = `${op.billNumber}${bookingEnded ? "'s booking was cancelled" : "'s line was removed from the quote"}, but it is already accrued and the reversal could not be posted (${g.reason}). It was kept. Don't reverse it by hand (that would reverse it twice): once the books are open again, use Close entries on its event in Vendor Payments (or Refresh on the quotation) and the reversal is posted then.`;
            result.notes.push(why);
            await appendNote(tx, bill.notes, bill.id, why);
            break;
          }
          await postAccrualAdjustment(tx, {
            billId: bill.id, billNumber: bill.billNumber, expenseId: g.expenseId, apId: g.apId,
            from: op.amountBefore, to: 0, actorId,
            why: bookingEnded ? `booking for quotation ${q.quoteNumber} cancelled` : `line removed from quotation ${q.quoteNumber}`,
          });
        }
        const q3 = queuedNote(bill.id);
        const reason = q3 ? `${op.reason} ${q3}` : op.reason;
        await tx.vendorBill.update({
          where: { id: bill.id },
          data: {
            status: "CANCELLED",
            notes: joinNote(bill.notes, reason),
          },
        });
        result.cancelled++;
        result.notes.push(reason);
        break;
      }
    }
  }
  return result;
}

function joinNote(existing: string | null, line: string): string {
  const trimmed = (existing ?? "").trim();
  if (trimmed.split("\n").includes(line)) return trimmed; // idempotent re-runs don't pile up
  const next = trimmed ? `${trimmed}\n${line}` : line;
  return next.length > 4000 ? next.slice(next.length - 4000) : next;
}

async function appendNote(tx: Tx, existing: string | null, billId: string, line: string): Promise<void> {
  const next = joinNote(existing, line);
  if (next === (existing ?? "").trim()) return;
  await tx.vendorBill.update({ where: { id: billId }, data: { notes: next } });
}

// ------------------------------------------------------------
// Maker of quotation-sourced bills (for the approve maker-checker).
// ------------------------------------------------------------
async function resolveBillMaker(tx: Tx, quotationId: string, actorId: string | null, fromSlotBlock: boolean): Promise<string | null> {
  let candidate = actorId;
  if (fromSlotBlock) {
    const t = await tx.salesQuotationTransition.findFirst({
      where: { quotationId, toStatus: "CONVERTED", OR: [{ fromStatus: null }, { fromStatus: { not: "CONVERTED" } }] },
      orderBy: { createdAt: "desc" },
      select: { actorId: true },
    });
    candidate = t?.actorId ?? null;
  }
  if (!candidate) return null;
  // The automated "system" user (first active admin — one-tap bookings, crons)
  // is not a person who priced anything; stamping it would wrongly block that
  // admin from approving as a real Finance approver. Same id the one-tap uses.
  try {
    const { getSystemUserId } = await import("@/lib/lead-capture");
    const systemId = await getSystemUserId();
    if (systemId && systemId === candidate) return null;
  } catch (e) {
    console.error("[VENDOR_BILL_MAKER_LOOKUP_ERROR]", e);
    return null; // can't tell — don't block a real approver; payment still needs a second person
  }
  return candidate;
}

// ------------------------------------------------------------
// Booking ended → close its quotation's vendor bills. Called by cancelBooking,
// releaseHold and the lapsed-hold sweep AFTER they unlink the quotation (pass
// the quotation ids captured BEFORE the unlink). Best-effort: its own
// Serializable transaction per quotation, one retry on a serialization
// conflict, never throws — the booking is already cancelled either way, and
// Refresh on the quotation (or the next quote edit) re-runs the same sync.
// ------------------------------------------------------------
export async function closeVendorBillsForEndedBooking(
  quotationIds: readonly string[],
  actorId: string | null,
  context: string,
): Promise<void> {
  for (const quotationId of Array.from(new Set(quotationIds.filter(Boolean)))) {
    const run = () =>
      prisma.$transaction((tx) => syncVendorBillsFromQuotation(tx, { quotationId, actorId: actorId ?? "" }), {
        isolationLevel: "Serializable",
        maxWait: 10_000,
        timeout: 30_000,
      });
    try {
      let res: VendorPayablesSyncResult;
      try {
        res = await run();
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") res = await run();
        else throw e;
      }
      if (res.cancelled || res.notes.length) console.info(`[${context}_VENDOR_BILLS]`, quotationId, res.notes.join(" | "));
    } catch (e) {
      console.error(`[${context}_VENDOR_BILLS_ERROR]`, quotationId, e instanceof Error ? e.message : e);
    }
  }
}

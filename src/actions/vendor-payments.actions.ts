"use server";

// ============================================================
// Vendor Payments — what we owe each vendor per event, what has been paid,
// and recording a payment that has already gone out from the bank.
// ------------------------------------------------------------
// One row per VendorBill (quotation-sourced bills carry the event snapshot;
// older manual bills borrow it from their booking). Paid-ness is DERIVED:
//   paid = Σ PAID payouts linked to the bill + advances netted into it
// and the status (Payment Pending / Partial Payment Made / Full Payment Made)
// comes from the one shared rule, vendorPaymentSummary().
//
// Recording a payment: amount > 0 and ≤ outstanding, re-checked inside a
// Serializable transaction; a DRAFT bill is first approved (accrued) through
// the same tx-level accrual Vendor Bills uses; the Payout is created already
// PAID (the bank transfer has happened — the UTR is the evidence) and its GL
// entry is posted by the same postPayoutPaid bridge markPayoutPaid uses.
// ============================================================

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { Prisma } from "@prisma/client";
import { hasPermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity-logger";
import { isSafeReceiptUrl } from "@/lib/sales/receipt";
import { storeIncomingFile } from "@/lib/storage/data-url";
import { VENDOR_MODULE_CATEGORY_LABELS } from "@/lib/constants";
import { vendorPaymentSummary, type VendorPaymentStatus } from "@/lib/finance/vendor-payment-status";
import {
  accrueVendorBillWithinTx,
  glPeriodOpen,
  netVendorAdvancesWithinTx,
  postPayoutPaidWithAlerts,
  syncVendorBillsFromQuotation,
} from "@/lib/finance/vendor-payables";
import { checkPaymentDetails, monthRange, parseRupees, round2 } from "@/lib/finance/vendor-payables-plan";

type Result<T> = { success: true; data: T } | { success: false; error: string };

async function gate(perm: "payouts:read" | "payouts:approve") {
  const session = await auth();
  const u = session?.user as { id?: string; role?: string } | undefined;
  if (!u?.id || !hasPermission(u.role ?? "", perm)) return null;
  return { id: u.id, role: u.role ?? "" };
}

const inr = (n: number) => `₹${round2(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const MAX_ROWS = 1000;

// ============================================================
// Types (type-only exports are fine in a "use server" file)
// ============================================================
export type VendorPaymentFilters = {
  status?: "ALL" | "PENDING" | "PARTIAL" | "FULL";
  /** "YYYY-MM" — the EVENT month. */
  month?: string;
  vendorId?: string;
  search?: string;
};

export type VendorPaymentHistoryItem = {
  id: string;
  kind: "PAYOUT" | "NETTED_ADVANCE";
  referenceNumber: string | null;
  amount: number;
  status: string; // PAID | PENDING | APPROVED (netting rows: PAID)
  paidOn: string | null; // YYYY-MM-DD (India day)
  paidAt: string | null;
  paymentMode: string | null;
  transactionRef: string | null;
  hasProof: boolean;
  recordedBy: string | null;
  notes: string | null;
};

export type VendorPaymentRow = {
  billId: string;
  billNumber: string;
  billStatus: string; // DRAFT | APPROVED
  source: "QUOTATION" | "MANUAL";
  vendorId: string;
  vendorName: string;
  service: string;
  category: string | null;
  qty: number | null;
  unitCost: number | null;
  amount: number;
  paid: number;
  outstanding: number;
  /** Raised but not yet paid payouts against this bill (pending / approved). */
  inFlight: number;
  status: VendorPaymentStatus;
  notes: string | null;
  history: VendorPaymentHistoryItem[];
};

export type VendorPaymentEventGroup = {
  key: string;
  eventName: string;
  eventDate: string | null; // YYYY-MM-DD
  clientName: string | null;
  quotationId: string | null;
  quoteNumber: string | null;
  bookingId: string | null;
  bookingNumber: string | null;
  amount: number;
  paid: number;
  outstanding: number;
  status: VendorPaymentStatus;
  rows: VendorPaymentRow[];
};

export type VendorPaymentsData = {
  groups: VendorPaymentEventGroup[];
  totals: { amount: number; paid: number; outstanding: number; count: number; byStatus: Record<"PENDING" | "PARTIAL" | "FULL", number> };
  vendors: { id: string; name: string }[];
  truncated: boolean;
};

/** For @db.Date-style values stored as UTC midnight of the India day. */
const dayKey = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
/** For real timestamps: the India calendar day they fall on. */
const istDayKey = (d: Date | null | undefined) => (d ? new Date(new Date(d).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10) : null);
const groupStatus = (amount: number, paid: number) => vendorPaymentSummary({ amount, paidPayouts: paid }).status;

// ============================================================
// Read
// ============================================================
export async function getVendorPayments(filters: VendorPaymentFilters = {}): Promise<Result<VendorPaymentsData>> {
  const u = await gate("payouts:read");
  if (!u) return { success: false, error: "You don't have access to vendor payments." };

  try {
    const where: Prisma.VendorBillWhereInput = { status: { not: "CANCELLED" } };
    if (filters.vendorId) where.vendorId = filters.vendorId;

    const range = monthRange(filters.month);
    if (range) {
      // Event month: the bill's own event date, else (older manual bills) its booking's date.
      const bookingsInMonth = await prisma.booking.findMany({
        where: { date: { gte: range.start, lt: range.end } },
        select: { id: true },
        take: 5000,
      });
      where.OR = [
        { eventDate: { gte: range.start, lt: range.end } },
        { eventDate: null, bookingId: { in: bookingsInMonth.map((b) => b.id) } },
      ];
    }

    const [bills, total] = await Promise.all([
      prisma.vendorBill.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS,
        select: {
          id: true, billNumber: true, status: true, source: true, vendorId: true, bookingId: true, quotationId: true,
          vendorPackageId: true, description: true, amount: true, nettedAdvanceAmount: true, notes: true,
          eventName: true, eventDate: true, clientName: true, category: true, quotedQty: true, unitCost: true, approvedAt: true,
          payouts: {
            where: { status: { not: "CANCELLED" } },
            orderBy: { createdAt: "asc" },
            select: {
              id: true, referenceNumber: true, amount: true, status: true, paidAt: true, paidOn: true,
              paymentMode: true, transactionRef: true, recordedById: true, approvedById: true, notes: true,
            },
          },
        },
      }),
      prisma.vendorBill.count({ where }),
    ]);

    const billIds = bills.map((b) => b.id);
    const vendorIds = Array.from(new Set(bills.map((b) => b.vendorId)));
    const bookingIds = Array.from(new Set(bills.map((b) => b.bookingId).filter((x): x is string => !!x)));
    const quotationIds = Array.from(new Set(bills.map((b) => b.quotationId).filter((x): x is string => !!x)));
    const packageIds = Array.from(new Set(bills.map((b) => b.vendorPackageId).filter((x): x is string => !!x)));
    const userIds = Array.from(
      new Set(bills.flatMap((b) => b.payouts.map((p) => p.recordedById ?? p.approvedById)).filter((x): x is string => !!x)),
    );

    const [vendors, bookings, quotes, packages, users, withProof, allVendors] = await Promise.all([
      prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, name: true } }),
      bookingIds.length
        ? prisma.booking.findMany({
            where: { id: { in: bookingIds } },
            select: { id: true, bookingNumber: true, eventName: true, date: true, contact: { select: { firstName: true, lastName: true } } },
          })
        : Promise.resolve([]),
      quotationIds.length
        ? prisma.salesQuotation.findMany({ where: { id: { in: quotationIds } }, select: { id: true, quoteNumber: true } })
        : Promise.resolve([]),
      packageIds.length ? prisma.vendorPackage.findMany({ where: { id: { in: packageIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
      userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : Promise.resolve([]),
      billIds.length
        ? prisma.payout.findMany({ where: { billId: { in: billIds }, proofUrl: { not: null } }, select: { id: true } })
        : Promise.resolve([]),
      prisma.vendor.findMany({ where: { isArchived: false }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 1000 }),
    ]);
    const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
    const bookingById = new Map(bookings.map((b) => [b.id, b]));
    const quoteNo = new Map(quotes.map((q) => [q.id, q.quoteNumber]));
    const packageName = new Map(packages.map((p) => [p.id, p.name]));
    const userName = new Map(users.map((x) => [x.id, x.name || x.email]));
    const proofIds = new Set(withProof.map((p) => p.id));

    const search = (filters.search ?? "").trim().toLowerCase();
    const groups = new Map<string, VendorPaymentEventGroup>();
    const totals: VendorPaymentsData["totals"] = { amount: 0, paid: 0, outstanding: 0, count: 0, byStatus: { PENDING: 0, PARTIAL: 0, FULL: 0 } };
    const wantStatus = filters.status && filters.status !== "ALL" ? filters.status : null;

    for (const b of bills) {
      const booking = b.bookingId ? bookingById.get(b.bookingId) : undefined;
      const contactName = booking?.contact ? `${booking.contact.firstName} ${booking.contact.lastName}`.trim() : null;
      const eventName = b.eventName || booking?.eventName || "Unlinked vendor bill";
      const eventDate = dayKey(b.eventDate ?? booking?.date ?? null);
      const clientName = b.clientName || contactName || null;
      const service =
        (b.vendorPackageId && packageName.get(b.vendorPackageId)) || (b.description ? b.description.split(" — ")[0] : null) || "Vendor services";

      const paidPayouts = round2(b.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0));
      const netted = round2(Number(b.nettedAdvanceAmount ?? 0));
      const summary = vendorPaymentSummary({ amount: Number(b.amount), paidPayouts, nettedAdvance: netted });
      const inFlight = round2(b.payouts.filter((p) => p.status === "PENDING" || p.status === "APPROVED").reduce((s, p) => s + Number(p.amount), 0));

      const history: VendorPaymentHistoryItem[] = b.payouts.map((p) => ({
        id: p.id,
        kind: "PAYOUT",
        referenceNumber: p.referenceNumber,
        amount: Number(p.amount),
        status: p.status,
        paidOn: dayKey(p.paidOn),
        paidAt: p.paidAt ? p.paidAt.toISOString() : null,
        paymentMode: p.paymentMode,
        transactionRef: p.transactionRef,
        hasProof: proofIds.has(p.id),
        recordedBy: (p.recordedById && userName.get(p.recordedById)) || (p.approvedById && userName.get(p.approvedById)) || null,
        notes: p.notes,
      }));
      if (netted > 0.005) {
        history.push({
          id: `net_${b.id}`, kind: "NETTED_ADVANCE", referenceNumber: null, amount: netted, status: "PAID",
          paidOn: istDayKey(b.approvedAt), paidAt: null, paymentMode: null, transactionRef: null, hasProof: false,
          recordedBy: null, notes: "Advance paid earlier, adjusted against this bill",
        });
      }

      const row: VendorPaymentRow = {
        billId: b.id,
        billNumber: b.billNumber,
        billStatus: b.status,
        source: b.source === "QUOTATION" ? "QUOTATION" : "MANUAL",
        vendorId: b.vendorId,
        vendorName: vendorName.get(b.vendorId) ?? "Unknown vendor",
        service,
        category: b.category ? VENDOR_MODULE_CATEGORY_LABELS[b.category] ?? b.category : null,
        qty: b.quotedQty,
        unitCost: b.unitCost == null ? null : Number(b.unitCost),
        amount: summary.amount,
        paid: summary.paid,
        outstanding: summary.outstanding,
        inFlight,
        status: summary.status,
        notes: b.notes,
        history,
      };

      const quoteNumber = b.quotationId ? quoteNo.get(b.quotationId) ?? null : null;
      if (search) {
        const hay = [eventName, clientName, row.vendorName, row.service, row.billNumber, quoteNumber, booking?.bookingNumber, ...history.map((h) => h.transactionRef)]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(search)) continue;
      }

      // Header stats ignore the status chip, so the chips can show their counts.
      totals.amount = round2(totals.amount + row.amount);
      totals.paid = round2(totals.paid + Math.min(row.paid, row.amount));
      totals.outstanding = round2(totals.outstanding + row.outstanding);
      totals.count++;
      if (row.status !== "CANCELLED") totals.byStatus[row.status]++;
      if (wantStatus && row.status !== wantStatus) continue;

      const key = b.quotationId ? `q:${b.quotationId}` : b.bookingId ? `b:${b.bookingId}` : `bill:${b.id}`;
      let g = groups.get(key);
      if (!g) {
        g = {
          key, eventName, eventDate, clientName,
          quotationId: b.quotationId, quoteNumber,
          bookingId: b.bookingId, bookingNumber: booking?.bookingNumber ?? null,
          amount: 0, paid: 0, outstanding: 0, status: "PENDING", rows: [],
        };
        groups.set(key, g);
      }
      g.rows.push(row);
      g.amount = round2(g.amount + row.amount);
      g.paid = round2(g.paid + Math.min(row.paid, row.amount));
      g.outstanding = round2(g.outstanding + row.outstanding);
    }

    const sorted = Array.from(groups.values())
      .map((g) => ({ ...g, status: groupStatus(g.amount, g.paid), rows: g.rows.sort((a, b) => a.vendorName.localeCompare(b.vendorName)) }))
      .sort((a, b) => (b.eventDate ?? "").localeCompare(a.eventDate ?? "") || a.eventName.localeCompare(b.eventName));

    return {
      success: true,
      data: { groups: sorted, totals, vendors: allVendors, truncated: total > bills.length },
    };
  } catch (e) {
    console.error("[GET_VENDOR_PAYMENTS_ERROR]", e);
    return { success: false, error: "Couldn't load vendor payments. Please refresh." };
  }
}

// ============================================================
// Record a payment that has already been made
// ============================================================
export type RecordVendorPaymentInput = {
  billId: string;
  amount: number | string;
  paidOn: string; // YYYY-MM-DD (India date)
  paymentMode: string;
  transactionRef?: string;
  proofUrl?: string; // data-URL from FileUpload, or https link
  notes?: string;
};

export type RecordVendorPaymentResult = {
  payoutId: string;
  referenceNumber: string;
  amount: number;
  paid: number;
  outstanding: number;
  status: VendorPaymentStatus;
  /** "₹30,000 outstanding" | "Fully paid" */
  message: string;
  approvedNow: boolean;
  nettedAdvance: number;
};

class RefuseError extends Error {}

function payoutReference(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const y = String(ist.getUTCFullYear()).slice(-2);
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  return `PO-${y}${m}-${Math.floor(1000 + Math.random() * 9000)}`;
}

export async function recordVendorPayment(input: RecordVendorPaymentInput): Promise<Result<RecordVendorPaymentResult>> {
  const u = await gate("payouts:approve");
  if (!u) return { success: false, error: "Only Finance or an admin can record vendor payments." };

  const billId = typeof input?.billId === "string" ? input.billId.trim() : "";
  if (!billId) return { success: false, error: "Pick the vendor bill this payment is for." };
  const amount = parseRupees(input.amount);
  if (amount == null) return { success: false, error: "Enter the amount paid (more than zero, at most 2 decimals)." };
  const details = checkPaymentDetails({ paidOn: input.paidOn, paymentMode: input.paymentMode, transactionRef: input.transactionRef });
  if (!details.ok) return { success: false, error: details.error };
  const notes = (input.notes ?? "").trim();
  if (notes.length > 1000) return { success: false, error: "Notes are too long (1,000 characters at most)." };
  const proofRaw = (input.proofUrl ?? "").trim();
  if (proofRaw && !isSafeReceiptUrl(proofRaw)) return { success: false, error: "The proof must be an image or a PDF." };

  const proofUrl = proofRaw
    ? await storeIncomingFile(proofRaw, { prefix: "finance/vendor-payments", ownerType: "VendorBill", ownerId: billId, createdById: u.id })
    : null;

  const run = () =>
    prisma.$transaction(
      async (tx) => {
        const bill = await tx.vendorBill.findUnique({
          where: { id: billId },
          select: {
            id: true, billNumber: true, status: true, vendorId: true, bookingId: true, amount: true, nettedAdvanceAmount: true, eventName: true,
            payouts: { select: { amount: true, status: true, transactionRef: true, referenceNumber: true } },
          },
        });
        if (!bill) throw new RefuseError("That vendor bill no longer exists.");
        if (bill.status === "CANCELLED") throw new RefuseError("This vendor bill was cancelled, so it can't be paid.");

        // Same bank transfer recorded twice (double click, two tabs)?
        if (details.transactionRef) {
          const dupe = bill.payouts.find(
            (p) => p.status === "PAID" && p.transactionRef === details.transactionRef && Math.abs(Number(p.amount) - amount) < 0.005,
          );
          if (dupe) throw new RefuseError(`This payment (${details.transactionRef}, ${inr(amount)}) is already recorded on this bill as ${dupe.referenceNumber ?? "a payout"}.`);
        }

        // Finance must be able to post the cash entry for the payment.
        const seeded = (await tx.finAccount.count()) > 0;
        if (seeded) {
          const period = await glPeriodOpen(tx, new Date());
          if (!period.ok) throw new RefuseError(`The payment can't be posted because ${period.reason}. Ask Finance to reopen it.`);
        }

        // A draft bill is approved (accrued) first — the same accrual Vendor Bills uses.
        let approvedNow = false;
        let nettedNow = 0;
        if (bill.status === "DRAFT") {
          try {
            await accrueVendorBillWithinTx(tx, bill.id, u);
          } catch (e) {
            throw new RefuseError(`The bill couldn't be approved first: ${e instanceof Error ? e.message : "unknown error"}`);
          }
          approvedNow = true;
        }
        // Apply any paid advance to this vendor that hasn't been netted yet
        // (idempotent; a no-op when there is none) — otherwise we'd pay twice
        // for what the advance already covered.
        nettedNow = await netVendorAdvancesWithinTx(tx, bill.id, bill.vendorId, Number(bill.amount), u.id);

        const paid = bill.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0);
        const netted = Number(bill.nettedAdvanceAmount ?? 0) + nettedNow;
        const outstanding = round2(Math.max(0, Number(bill.amount) - paid - netted));
        const inFlight = round2(bill.payouts.filter((p) => p.status === "PENDING" || p.status === "APPROVED").reduce((s, p) => s + Number(p.amount), 0));
        if (outstanding <= 0.005) {
          throw new RefuseError(
            nettedNow > 0
              ? `Nothing is left to pay: an earlier advance of ${inr(nettedNow)} to this vendor already covers the bill.`
              : "This bill is already fully paid.",
          );
        }
        if (amount > outstanding + 0.005) {
          throw new RefuseError(
            `That's more than what's owed. Only ${inr(outstanding)} is outstanding on ${bill.billNumber}${nettedNow > 0 ? ` (after an earlier advance of ${inr(nettedNow)})` : ""}.`,
          );
        }
        if (inFlight > 0.005 && amount > round2(outstanding - inFlight) + 0.005) {
          const queued = bill.payouts.filter((p) => p.status === "PENDING" || p.status === "APPROVED").map((p) => p.referenceNumber).filter(Boolean).join(", ");
          throw new RefuseError(
            `${inr(inFlight)} for this bill is already queued in payout ${queued || "(pending)"}. If this transfer is that payout, mark it paid from the Payouts page instead; otherwise cancel it first.`,
          );
        }

        const now = new Date();
        const payout = await tx.payout.create({
          data: {
            amount: new Prisma.Decimal(amount.toFixed(2)),
            status: "PAID",
            type: "VENDOR_PAYMENT",
            description: `Vendor payment — ${bill.billNumber}${bill.eventName ? ` · ${bill.eventName}` : ""}`,
            referenceNumber: payoutReference(),
            vendorId: bill.vendorId,
            bookingId: bill.bookingId,
            billId: bill.id,
            isAdvance: false,
            createdById: u.id,
            approvedById: u.id,
            paidAt: now,
            paidOn: details.paidOn,
            paymentMode: details.paymentMode,
            transactionRef: details.transactionRef,
            proofUrl,
            recordedById: u.id,
            notes: notes || null,
          },
          select: { id: true, referenceNumber: true },
        });

        const summary = vendorPaymentSummary({ amount: Number(bill.amount), paidPayouts: paid + amount, nettedAdvance: netted });
        return { payout, summary, approvedNow, nettedNow, billNumber: bill.billNumber };
      },
      { isolationLevel: "Serializable" },
    );

  let out: Awaited<ReturnType<typeof run>>;
  try {
    try {
      out = await run();
    } catch (e) {
      // Serialization conflict with a concurrent payment: re-read and re-check once.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") out = await run();
      else throw e;
    }
  } catch (e) {
    if (e instanceof RefuseError) return { success: false, error: e.message };
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") {
      return { success: false, error: "Someone else recorded a payment on this bill at the same moment. Refresh and check before trying again." };
    }
    console.error("[RECORD_VENDOR_PAYMENT_ERROR]", e);
    return { success: false, error: "Couldn't record the payment. Nothing was saved — please try again." };
  }

  // Same GL entry markPayoutPaid posts (Dr AP 2010 / Cr Bank), after commit.
  after(() => postPayoutPaidWithAlerts(out.payout.id, u.id));

  await logActivity({
    userId: u.id,
    action: "vendor_payment_recorded",
    entityType: "VendorBill",
    entityId: billId,
    changes: {
      payoutId: out.payout.id,
      referenceNumber: out.payout.referenceNumber,
      amount,
      paidOn: details.paidOnKey,
      paymentMode: details.paymentMode,
      transactionRef: details.transactionRef,
      proofAttached: !!proofUrl,
      approvedBillFirst: out.approvedNow,
      outstandingAfter: out.summary.outstanding,
    },
  });

  revalidatePath("/payouts/vendor-payments");
  revalidatePath("/payouts/bills");
  revalidatePath("/payouts");

  const s = out.summary;
  return {
    success: true,
    data: {
      payoutId: out.payout.id,
      referenceNumber: out.payout.referenceNumber ?? "",
      amount,
      paid: s.paid,
      outstanding: s.outstanding,
      status: s.status,
      message: s.status === "FULL" ? "Fully paid" : `${inr(s.outstanding)} outstanding`,
      approvedNow: out.approvedNow,
      nettedAdvance: out.nettedNow,
    },
  };
}

// ============================================================
// Raise / refresh vendor entries from booked quotations
// ============================================================

/** Re-run the vendor-bill sync for one quotation (Finance; idempotent). */
export async function refreshQuotationVendorBills(
  quotationId: string,
): Promise<Result<{ created: number; updated: number; cancelled: number; skipped: number; notes: string[] }>> {
  const u = await gate("payouts:approve");
  if (!u) return { success: false, error: "Only Finance or an admin can refresh vendor payment entries." };
  if (!quotationId) return { success: false, error: "Quotation missing." };
  try {
    const res = await prisma.$transaction((tx) => syncVendorBillsFromQuotation(tx, { quotationId, actorId: u.id }), {
      isolationLevel: "Serializable",
    });
    if (res.created || res.updated || res.cancelled) {
      await logActivity({ userId: u.id, action: "vendor_bills_synced", entityType: "SalesQuotation", entityId: quotationId, changes: { ...res } });
    }
    revalidatePath("/payouts/vendor-payments");
    revalidatePath(`/quotations/${quotationId}`);
    return { success: true, data: res };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") {
      return { success: false, error: "The quotation was being updated at the same moment — please try again." };
    }
    console.error("[REFRESH_QUOTE_VENDOR_BILLS_ERROR]", e);
    return { success: false, error: "Couldn't refresh the vendor payment entries. Please try again." };
  }
}

/** Booked quotations with vendor package lines but no vendor entries yet. */
async function findUnsyncedQuotations(limit: number): Promise<{ id: string; quoteNumber: string }[]> {
  const quotes = await prisma.salesQuotation.findMany({
    where: { status: "CONVERTED", bookingId: { not: null } },
    orderBy: { slotBlockedAt: "desc" },
    take: 500,
    select: { id: true, quoteNumber: true, inputsJson: true },
  });
  const withVendorLines = quotes.filter((q) => {
    const lines = (q.inputsJson as { packageLines?: { vendorPackageId?: string }[] } | null)?.packageLines;
    return Array.isArray(lines) && lines.some((l) => l && typeof l.vendorPackageId === "string" && l.vendorPackageId);
  });
  if (withVendorLines.length === 0) return [];
  const billed = await prisma.vendorBill.findMany({
    where: { quotationId: { in: withVendorLines.map((q) => q.id) } },
    select: { quotationId: true },
    distinct: ["quotationId"],
  });
  const has = new Set(billed.map((b) => b.quotationId));
  return withVendorLines.filter((q) => !has.has(q.id)).slice(0, limit).map((q) => ({ id: q.id, quoteNumber: q.quoteNumber }));
}

export async function countUnsyncedQuotations(): Promise<number> {
  const u = await gate("payouts:approve");
  if (!u) return 0;
  try {
    return (await findUnsyncedQuotations(500)).length;
  } catch (e) {
    console.error("[COUNT_UNSYNCED_QUOTES_ERROR]", e);
    return 0;
  }
}

/** Raise vendor entries for booked quotations that don't have them yet (50 per run). */
export async function syncBookedQuotationsVendorBills(): Promise<Result<{ quotations: number; created: number; notes: string[] }>> {
  const u = await gate("payouts:approve");
  if (!u) return { success: false, error: "Only Finance or an admin can raise vendor payment entries." };
  try {
    const pending = await findUnsyncedQuotations(50);
    let created = 0;
    const notes: string[] = [];
    for (const q of pending) {
      try {
        const res = await prisma.$transaction((tx) => syncVendorBillsFromQuotation(tx, { quotationId: q.id, actorId: u.id }), {
          isolationLevel: "Serializable",
        });
        created += res.created;
        for (const n of res.notes) notes.push(`${q.quoteNumber}: ${n}`);
      } catch (e) {
        console.error("[SYNC_BOOKED_QUOTE_VENDOR_BILLS_ERROR]", q.id, e);
        notes.push(`${q.quoteNumber}: couldn't be processed — try again.`);
      }
    }
    if (created) {
      await logActivity({ userId: u.id, action: "vendor_bills_synced", entityType: "VendorBill", entityId: "bulk", changes: { quotations: pending.length, created } });
    }
    revalidatePath("/payouts/vendor-payments");
    return { success: true, data: { quotations: pending.length, created, notes: notes.slice(0, 50) } };
  } catch (e) {
    console.error("[SYNC_BOOKED_QUOTES_ERROR]", e);
    return { success: false, error: "Couldn't raise the vendor entries. Please try again." };
  }
}

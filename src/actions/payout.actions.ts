"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import {
  createPayoutSchema,
  approvePayoutSchema,
  type CreatePayoutInput,
} from "@/schemas/payout.schema";
import type { PayoutStatus } from "@prisma/client";
import { serialize } from "@/lib/utils";
import { logActivity } from "@/lib/activity-logger";
import { refused } from "@/lib/finance-ops/server/refused";
import { notify } from "@/lib/notify";
import { after } from "next/server";
import { Prisma } from "@prisma/client";
import { hasPermission } from "@/lib/permissions";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/flags";
import { finGuardMessage, isFinGuardError } from "@/lib/finance-ops/db-guards";
import { findDuplicatePayouts } from "@/lib/finance/payables";
import { postPayoutPaidWithAlerts } from "@/lib/finance/vendor-payables";
import { checkPaymentDetails, quoteBillBookingEnded } from "@/lib/finance/vendor-payables-plan";
import { isSafeReceiptUrl } from "@/lib/sales/receipt";
import { readFileValueAsDataUrl, storeIncomingFile } from "@/lib/storage/data-url";
import { MONEY_REFUSED, moneyRefused } from "@/lib/finance-ops/server/actor";

// ============================================================
// Generate Reference Number
// ============================================================

function generateReferenceNumber(): string {
  const date = new Date();
  const y = date.getFullYear().toString().slice(-2);
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `PO-${y}${m}-${rand}`;
}

// ============================================================
// Get Payouts (Filtered)
// ============================================================

export async function getPayouts(params?: {
  status?: PayoutStatus;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:read")) {
      return { success: false as const, error: "Not authorized to view payouts" };
    }
    if (await moneyRefused()) return { success: false as const, error: MONEY_REFUSED };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {};

    if (params?.status) {
      where.status = params.status;
    }

    const payouts = await prisma.payout.findMany({
      where,
      include: {
        vendor: {
          select: {
            id: true,
            name: true,
          },
        },
        booking: {
          select: {
            id: true,
            bookingNumber: true,
            eventName: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // The proof file can be a multi-MB data-URL (object storage off): never ship
    // it in the list — the detail page fetches it on demand (getPayoutProof).
    return {
      success: true as const,
      data: serialize(payouts.map((p) => ({ ...p, proofUrl: null, hasProof: !!p.proofUrl }))),
    };
  } catch (error) {
    console.error("[GET_PAYOUTS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch payouts" };
  }
}

// ============================================================
// Get Payout By ID
// ============================================================

export async function getPayoutById(id: string) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:read")) {
      return { success: false as const, error: "Not authorized to view payouts" };
    }
    if (await moneyRefused()) return { success: false as const, error: MONEY_REFUSED };

    const payout = await prisma.payout.findUnique({
      where: { id },
      include: {
        vendor: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            category: true,
          },
        },
        booking: {
          select: {
            id: true,
            bookingNumber: true,
            eventName: true,
            date: true,
            totalAmount: true,
            status: true,
          },
        },
        bill: {
          select: {
            id: true,
            billNumber: true,
            amount: true,
            status: true,
          },
        },
      },
    });

    if (!payout) {
      return { success: false as const, error: "Payout not found" };
    }

    // Who approved / recorded it, by name; the proof file itself is fetched on
    // demand (getPayoutProof) rather than shipped with every page view.
    const peopleIds = [payout.approvedById, payout.recordedById].filter((x): x is string => !!x);
    const people = peopleIds.length
      ? await prisma.user.findMany({ where: { id: { in: peopleIds } }, select: { id: true, name: true, email: true } })
      : [];
    const nameOf = (uid: string | null) => {
      const p = uid ? people.find((x) => x.id === uid) : undefined;
      return p ? p.name || p.email : null;
    };

    return {
      success: true as const,
      data: serialize({
        ...payout,
        proofUrl: null,
        hasProof: !!payout.proofUrl,
        approvedByName: nameOf(payout.approvedById),
        recordedByName: nameOf(payout.recordedById),
      }),
    };
  } catch (error) {
    console.error("[GET_PAYOUT_BY_ID_ERROR]", error);
    return { success: false as const, error: "Failed to fetch payout" };
  }
}

// ============================================================
// Create Payout
// ============================================================

export async function createPayout(data: CreatePayoutInput) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:create")) {
      return { success: false as const, error: "Not authorized to create payouts" };
    }

    const parsed = createPayoutSchema.safeParse(data);
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const payoutData = parsed.data;

    // Normalize optional FKs ("" is allowed by the schema but is not a real id).
    const vendorId = payoutData.vendorId || null;
    const bookingId = payoutData.bookingId || null;

    // Validate that referenced vendor/booking actually exist before creating the
    // payout. The schema only checks these are strings, so without this guard we
    // could persist orphaned payouts pointing at non-existent records.
    if (vendorId) {
      const vendor = await prisma.vendor.findUnique({
        where: { id: vendorId },
        select: { id: true },
      });
      if (!vendor) {
        return { success: false as const, error: "Selected vendor does not exist" };
      }
    }

    if (bookingId) {
      const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: { id: true },
      });
      if (!booking) {
        return { success: false as const, error: "Selected booking does not exist" };
      }
    }

    // Validate a linked vendor BILL: it must exist, be APPROVED, belong to the same
    // vendor, and the payout must not exceed its outstanding. Without this a payout
    // could be linked to another vendor's bill (wrongly reducing that bill's
    // outstanding) or over-pay a bill and drive AP 2010 negative.
    let billVendorId: string | null = null;
    const billId = payoutData.billId || null;
    if (billId) {
      const bill = await prisma.vendorBill.findUnique({
        where: { id: billId },
        select: {
          id: true, vendorId: true, amount: true, status: true, nettedAdvanceAmount: true,
          source: true, bookingId: true, billNumber: true,
          payouts: { select: { amount: true, status: true } },
        },
      });
      if (!bill) return { success: false as const, error: "Selected bill does not exist" };
      // An advance sits in Advances-to-Vendors (1300) and is later netted into a
      // bill. Linking one straight to a bill would count it twice on that bill:
      // once as a paid payout, and again when it's netted.
      if (payoutData.type === "VENDOR_PAYMENT" && payoutData.isAdvance) {
        return { success: false as const, error: "An advance can't be linked to a bill. Untick \"advance\" to pay this bill, or remove the bill to pay an advance." };
      }
      if (bill.status !== "APPROVED") return { success: false as const, error: "Only an approved bill can be paid." };
      if (bill.source === "QUOTATION") {
        const bk = bill.bookingId ? await prisma.booking.findUnique({ where: { id: bill.bookingId }, select: { status: true } }) : null;
        if (quoteBillBookingEnded(bill, bk?.status ?? null))
          return { success: false as const, error: `The booking for bill ${bill.billNumber}'s event was cancelled, so nothing more can be paid on it.` };
      }
      if (vendorId && bill.vendorId !== vendorId) return { success: false as const, error: "That bill belongs to a different vendor." };
      billVendorId = bill.vendorId;
      const paid = bill.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0);
      const outstanding = Number(bill.amount) - paid - Number(bill.nettedAdvanceAmount ?? 0);
      if (payoutData.amount > outstanding + 0.5) {
        return { success: false as const, error: `Amount exceeds the bill's outstanding (₹${Math.max(0, outstanding).toFixed(2)}).` };
      }
    }

    // Duplicate-payment control (Rule 4): block a near-identical payout to the
    // same vendor (same amount + type within the dedup window) BEFORE creating
    // it. Checking up-front — rather than warning after the row is already
    // persisted — also closes the double-submit / retry race that would
    // otherwise create two identical payouts. A failure in the dedup query
    // itself must not block legitimate creation, so it is caught and ignored.
    if (vendorId) {
      try {
        const dupes = await findDuplicatePayouts({
          vendorId,
          amount: payoutData.amount,
          type: payoutData.type,
        });
        if (dupes.length > 0) {
          const refs = dupes.map((d) => d.referenceNumber ?? d.id).join(", ");
          return {
            success: false as const,
            error: `Duplicate payout blocked: ${dupes.length} recent payout(s) to this vendor for the same amount and type already exist (${refs}). Cancel the existing payout or change the amount/type before creating a new one.`,
          };
        }
      } catch (dupErr) {
        console.error("[PAYOUT_DUP_CHECK_ERROR]", dupErr);
      }
    }

    const payout = await prisma.payout.create({
      data: {
        amount: payoutData.amount,
        type: payoutData.type,
        description: payoutData.description || null,
        referenceNumber: generateReferenceNumber(),
        // A bill-linked payout inherits the bill's vendor when none was passed, so
        // it correctly reduces that bill's outstanding and joins dup-detection.
        vendorId: vendorId ?? billVendorId,
        bookingId,
        billId,
        // isAdvance is meaningful only for a vendor payment (a prepayment that
        // debits Advances-to-Vendors 1300). Coerce false otherwise, so a crafted
        // call can't mis-post an owner/commission payout to the 1300 asset.
        isAdvance: payoutData.type === "VENDOR_PAYMENT" ? (payoutData.isAdvance ?? false) : false,
        notes: payoutData.notes || null,
        createdById: session.user.id as string,
      },
    });

    logActivity({
      userId: session.user.id as string,
      action: "created",
      entityType: "Payout",
      entityId: payout.id,
    });

    notify({
      userId: session.user.id as string,
      type: "SYSTEM",
      title: "Payout Created",
      message: `Payout ${payout.referenceNumber} for ${payoutData.type.replace("_", " ")} has been created.`,
      actionUrl: `/payouts/${payout.id}`,
    });

    revalidatePath("/payouts");
    return { success: true as const, data: serialize(payout) };
  } catch (error) {
    console.error("[CREATE_PAYOUT_ERROR]", error);
    return { success: false as const, error: "Failed to create payout" };
  }
}

// ============================================================
// Approve Payout
// ============================================================

export async function approvePayout(id: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:approve")) {
      return { success: false as const, error: "Not authorized to approve payouts" };
    }

    // Finance controls on (docs/finance-ops, lock 1): only the MD approves, and
    // only in a payment run, where the order, bill, work and bank are checked.
    if (await isHrOpsFlagOn("finance_ops")) {
      return refused(session.user.id as string, "Payout", id, "Payments are approved by the MD in Approve payments, as part of a payment run.");
    }

    const parsed = approvePayoutSchema.safeParse({ id });
    if (!parsed.success) {
      return {
        success: false as const,
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      };
    }

    const existing = await prisma.payout.findUnique({ where: { id } });
    if (!existing) {
      return { success: false as const, error: "Payout not found" };
    }

    if (existing.status !== "PENDING") {
      return {
        success: false as const,
        error: "Only pending payouts can be approved",
      };
    }

    // Segregation of duties (maker-checker): the user who created a payout
    // cannot approve it — except SUPER_ADMIN, who is never gated by the approval
    // process in any module.
    if (
      existing.createdById &&
      existing.createdById === (session.user.id as string) &&
      (session.user.role as string) !== "SUPER_ADMIN"
    ) {
      return {
        success: false as const,
        error: "You can't approve a payout you created.",
      };
    }

    const payout = await prisma.payout.update({
      where: { id },
      data: {
        status: "APPROVED",
        approvedById: session.user.id as string,
      },
    });

    logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "Payout",
      entityId: id,
      changes: { status: "APPROVED" },
    });

    notify({
      userId: session.user.id as string,
      type: "SYSTEM",
      title: "Payout Approved",
      message: `Payout ${payout.referenceNumber} has been approved.`,
      actionUrl: `/payouts/${payout.id}`,
    });

    revalidatePath("/payouts");
    revalidatePath(`/payouts/${id}`);
    return { success: true as const, data: serialize(payout) };
  } catch (error) {
    console.error("[APPROVE_PAYOUT_ERROR]", error);
    return { success: false as const, error: "Failed to approve payout" };
  }
}

// ============================================================
// Mark Payout as Paid
// ============================================================

/**
 * Optional details of the real transfer. When given they are validated and
 * stored on the payout (date, mode, UTR — required unless cash — and proof).
 * The GL posting is unchanged (Dr payable / Cr Bank via postPayoutPaid).
 */
export type MarkPayoutPaidDetails = {
  paidOn?: string; // YYYY-MM-DD, India date
  paymentMode?: string; // one of PAYMENT_MODES
  transactionRef?: string; // UTR / cheque no. / UPI ref
  proofUrl?: string; // data-URL or https link
};

export async function markPayoutPaid(id: string, details?: MarkPayoutPaidDetails) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:approve")) {
      return { success: false as const, error: "Not authorized to mark payouts as paid" };
    }
    const actorId = session.user.id as string;

    const existing = await prisma.payout.findUnique({ where: { id } });
    if (!existing) {
      return { success: false as const, error: "Payout not found" };
    }

    if (existing.status !== "APPROVED") {
      return {
        success: false as const,
        error: "Only approved payouts can be marked as paid",
      };
    }
    if (existing.holdReason && (await isHrOpsFlagOn("finance_ops"))) {
      return refused(actorId, "Payout", id, "This payment is held by the system (the vendor's bank account changed). It can't be paid until the MD approves the new account and the payment again.");
    }

    // Payment details, when the caller sends them (the payout page always does).
    const hasDetails = !!details && Object.values(details).some((v) => typeof v === "string" && v.trim() !== "");
    let paymentData: {
      paidOn: Date;
      paymentMode: string;
      transactionRef: string | null;
      proofUrl: string | null;
      recordedById: string;
    } | null = null;
    if (hasDetails) {
      const checked = checkPaymentDetails(details ?? {});
      if (!checked.ok) return { success: false as const, error: checked.error };
      const proof = details?.proofUrl?.trim() || null;
      if (proof && !isSafeReceiptUrl(proof)) {
        return { success: false as const, error: "The proof must be an image or PDF." };
      }
      paymentData = {
        paidOn: checked.paidOn,
        paymentMode: checked.paymentMode,
        transactionRef: checked.transactionRef,
        proofUrl: proof ? await storeIncomingFile(proof, { prefix: "finance/payouts", ownerType: "Payout", ownerId: id, createdById: actorId }) : null,
        recordedById: actorId,
      };
    }

    // Flip to PAID atomically, and never let a bill-linked payout pay more than
    // the bill still owes (another payment may have landed since it was raised).
    const payout = await prisma.$transaction(
      async (tx) => {
        const fresh = await tx.payout.findUnique({ where: { id }, select: { status: true, amount: true, billId: true, vendorId: true } });
        if (!fresh || fresh.status !== "APPROVED") throw new PayoutError("This payout was just updated by someone else — refresh and try again.");
        if (fresh.billId) {
          const bill = await tx.vendorBill.findUnique({
            where: { id: fresh.billId },
            select: { billNumber: true, status: true, vendorId: true, amount: true, nettedAdvanceAmount: true, source: true, bookingId: true, payouts: { select: { amount: true, status: true } } },
          });
          if (bill) {
            // The bill may have changed since this payout was raised: a quote
            // revision can cancel it (line removed — its accrual reversed) or move
            // it to another vendor. Paying it then would debit Accounts Payable
            // for nothing owed, or pay the wrong vendor.
            if (bill.status !== "APPROVED") {
              throw new PayoutError(
                `Bill ${bill.billNumber} is ${bill.status === "CANCELLED" ? "cancelled" : "not approved"}, so this payout can't be paid against it. Cancel this payout.`,
              );
            }
            if (bill.source === "QUOTATION") {
              const bk = bill.bookingId ? await tx.booking.findUnique({ where: { id: bill.bookingId }, select: { status: true } }) : null;
              if (quoteBillBookingEnded(bill, bk?.status ?? null)) {
                throw new PayoutError(`The booking for bill ${bill.billNumber}'s event was cancelled, so this payout can't be paid against it. Cancel this payout.`);
              }
            }
            if (fresh.vendorId && bill.vendorId !== fresh.vendorId) {
              throw new PayoutError(`Bill ${bill.billNumber} now belongs to a different vendor, so this payout can't be paid against it. Cancel this payout.`);
            }
            const paid = bill.payouts.filter((p) => p.status === "PAID").reduce((s, p) => s + Number(p.amount), 0);
            const outstanding = Number(bill.amount) - paid - Number(bill.nettedAdvanceAmount ?? 0);
            if (Number(fresh.amount) > outstanding + 0.5) {
              throw new PayoutError(
                `This would overpay the bill: only ₹${Math.max(0, outstanding).toLocaleString("en-IN", { maximumFractionDigits: 2 })} is still outstanding on it.`,
              );
            }
          }
        }
        return tx.payout.update({
          where: { id },
          data: {
            status: "PAID",
            paidAt: new Date(),
            ...(paymentData ?? {}),
          },
        });
      },
      { isolationLevel: "Serializable" },
    );

    logActivity({
      userId: actorId,
      action: "updated",
      entityType: "Payout",
      entityId: id,
      changes: {
        status: "PAID",
        ...(paymentData
          ? { paidOn: paymentData.paidOn.toISOString().slice(0, 10), paymentMode: paymentData.paymentMode, transactionRef: paymentData.transactionRef, proofAttached: !!paymentData.proofUrl }
          : {}),
      },
    });

    // Post the disbursement to the General Ledger via after() so it survives a
    // serverless freeze (idempotent; reconcile backstop). Alerts on failure.
    after(() => postPayoutPaidWithAlerts(payout.id, actorId));

    notify({
      userId: actorId,
      type: "SYSTEM",
      title: "Payout Paid",
      message: `Payout ${payout.referenceNumber} has been marked as paid.`,
      actionUrl: `/payouts/${payout.id}`,
    });

    revalidatePath("/payouts");
    revalidatePath(`/payouts/${id}`);
    revalidatePath("/payouts/vendor-payments");
    return { success: true as const, data: serialize({ ...payout, proofUrl: null, hasProof: !!payout.proofUrl }) };
  } catch (error) {
    if (error instanceof PayoutError) return { success: false as const, error: error.message };
    if (isFinGuardError(error)) return refused((await auth())?.user?.id ?? null, "Payout", id, finGuardMessage(error));
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return { success: false as const, error: "Someone else updated this payout at the same moment — please try again." };
    }
    console.error("[MARK_PAYOUT_PAID_ERROR]", error);
    return { success: false as const, error: "Failed to mark payout as paid" };
  }
}

/** Plain-English refusal raised inside a transaction (rolls it back). */
class PayoutError extends Error {}

/** The proof file Finance attached when recording a payout paid (as a data-URL). */
export async function getPayoutProof(id: string) {
  const session = await auth();
  if (!session?.user?.id) return { success: false as const, error: "Unauthorized" };
  if (!hasPermission(session.user.role as string, "payouts:read")) {
    return { success: false as const, error: "Not authorized to view payouts" };
  }
  if (await moneyRefused()) return { success: false as const, error: MONEY_REFUSED };
  const p = await prisma.payout.findUnique({ where: { id }, select: { proofUrl: true } });
  if (!p?.proofUrl) return { success: false as const, error: "No proof was attached to this payment." };
  return { success: true as const, data: { url: await readFileValueAsDataUrl(p.proofUrl) } };
}

// ============================================================
// Cancel Payout
// ============================================================

export async function cancelPayout(id: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:approve")) {
      return { success: false as const, error: "Not authorized to cancel payouts" };
    }

    const existing = await prisma.payout.findUnique({ where: { id } });
    if (!existing) {
      return { success: false as const, error: "Payout not found" };
    }

    if (existing.status === "PAID" || existing.status === "CANCELLED") {
      return {
        success: false as const,
        error: `Cannot cancel a payout that is already ${existing.status.toLowerCase()}`,
      };
    }

    const payout = await prisma.payout.update({
      where: { id },
      data: {
        status: "CANCELLED",
      },
    });

    logActivity({
      userId: session.user.id as string,
      action: "updated",
      entityType: "Payout",
      entityId: id,
      changes: { status: "CANCELLED" },
    });

    notify({
      userId: session.user.id as string,
      type: "SYSTEM",
      title: "Payout Cancelled",
      message: `Payout ${payout.referenceNumber} has been cancelled.`,
      actionUrl: `/payouts/${payout.id}`,
    });

    revalidatePath("/payouts");
    revalidatePath(`/payouts/${id}`);
    return { success: true as const, data: serialize(payout) };
  } catch (error) {
    console.error("[CANCEL_PAYOUT_ERROR]", error);
    return { success: false as const, error: "Failed to cancel payout" };
  }
}

// ============================================================
// Get Payout Stats
// ============================================================

export async function getPayoutStats() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:read")) {
      return { success: false as const, error: "Not authorized to view payout stats" };
    }
    if (await moneyRefused()) return { success: false as const, error: MONEY_REFUSED };

    const [pendingResult, approvedResult, paidResult] = await Promise.all([
      prisma.payout.aggregate({
        where: { status: "PENDING" },
        _sum: { amount: true },
        _count: true,
      }),
      prisma.payout.aggregate({
        where: { status: "APPROVED" },
        _sum: { amount: true },
        _count: true,
      }),
      prisma.payout.aggregate({
        where: { status: "PAID" },
        _sum: { amount: true },
        _count: true,
      }),
    ]);

    return {
      success: true as const,
      data: serialize({
        totalPending: pendingResult._sum.amount ?? 0,
        pendingCount: pendingResult._count,
        totalApproved: approvedResult._sum.amount ?? 0,
        approvedCount: approvedResult._count,
        totalPaid: paidResult._sum.amount ?? 0,
        paidCount: paidResult._count,
      }),
    };
  } catch (error) {
    console.error("[GET_PAYOUT_STATS_ERROR]", error);
    return { success: false as const, error: "Failed to fetch payout stats" };
  }
}

// ============================================================
// Get Vendors (for payout form select)
// ============================================================

export async function getVendorsForPayout() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:read")) {
      return { success: false as const, error: "Not authorized to view vendors" };
    }

    const vendors = await prisma.vendor.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        category: true,
      },
      orderBy: { name: "asc" },
    });

    return { success: true as const, data: serialize(vendors) };
  } catch (error) {
    console.error("[GET_VENDORS_FOR_PAYOUT_ERROR]", error);
    return { success: false as const, error: "Failed to fetch vendors" };
  }
}

// ============================================================
// Get Bookings (for payout form select)
// ============================================================

export async function getBookingsForPayout() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "payouts:read")) {
      return { success: false as const, error: "Not authorized to view bookings" };
    }

    const bookings = await prisma.booking.findMany({
      where: {
        status: { in: ["CONFIRMED", "COMPLETED", "IN_PROGRESS"] },
      },
      select: {
        id: true,
        bookingNumber: true,
        eventName: true,
        totalAmount: true,
      },
      orderBy: { date: "desc" },
    });

    return { success: true as const, data: serialize(bookings) };
  } catch (error) {
    console.error("[GET_BOOKINGS_FOR_PAYOUT_ERROR]", error);
    return { success: false as const, error: "Failed to fetch bookings" };
  }
}

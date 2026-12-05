import { prisma } from "@/lib/prisma";
import { notifyAwait } from "@/lib/notify";
import { formatINR } from "@/lib/utils";
import { bookingAdvanceMet } from "@/lib/sales/quotation-calc";

// ============================================================
// Advance paid on a quotation's proforma, but no slot blocked yet.
// ------------------------------------------------------------
// In the proforma-first flow the rep raises "Generate proforma invoice" on a
// quotation and sends the /pay link before any booking exists. When the
// customer pays, the payment is recorded but no booking is confirmed (there
// is none) and, before this, nobody on the team was told. So the date stayed
// free until someone happened to open the quotation.
//
// This tells the quote's owner, the rep who sent it, the lead's owner, Finance
// and admins: money is in, now block the slot. The one-tap /q flow is skipped
// (finalizeOneTapBlock creates the booking itself and alerts on failure).
//
// Called from applyRazorpayCapture only by the call that flipped the payment
// to COMPLETED, so it runs once per payment. Never throws.
// ============================================================

const TEAM_ROLES = ["FINANCE", "ADMIN", "SUPER_ADMIN"] as const;

/** Returns how many staff were told (0 when the invoice has a booking or no quotation). */
export async function alertPaidProformaWithoutBooking(paymentId: string): Promise<number> {
  try {
    const p = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        amount: true,
        status: true,
        receiptNumber: true,
        invoice: {
          select: {
            id: true,
            invoiceNumber: true,
            bookingId: true,
            totalAmount: true,
            paidAmount: true,
          },
        },
      },
    });
    if (!p || p.status !== "COMPLETED" || p.invoice.bookingId) return 0;

    const quote = await prisma.salesQuotation.findFirst({
      where: { invoiceId: p.invoice.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        quoteNumber: true,
        clientName: true,
        bookingId: true,
        createdById: true,
        sentById: true,
        lead: { select: { assignedToId: true } },
      },
    });
    if (!quote || quote.bookingId) return 0;

    // One-tap /q links block the slot themselves.
    const oneTap = await prisma.quoteShareLink.findFirst({
      where: { payInvoiceId: p.invoice.id, status: "ACTIVE" },
      select: { id: true },
    });
    if (oneTap) return 0;

    const owners = [quote.createdById, quote.sentById, quote.lead?.assignedToId].filter(
      (id): id is string => !!id,
    );
    const team = await prisma.user.findMany({
      where: {
        isActive: true,
        OR: [{ id: { in: owners } }, { role: { in: [...TEAM_ROLES] } }],
      },
      select: { id: true },
    });
    const ids = [...new Set(team.map((u) => u.id))];
    if (ids.length === 0) return 0;

    const advanceMet = bookingAdvanceMet(Number(p.invoice.paidAmount), Number(p.invoice.totalAmount));
    const customer = quote.clientName?.trim() || "The customer";
    const next = advanceMet
      ? "Open the quotation and block the slot."
      : "This is below the booking advance, so Sales can't block the slot yet. Collect the rest, or ask Finance to block it.";

    await Promise.all(
      ids.map((userId) =>
        notifyAwait({
          userId,
          type: "PAYMENT_RECEIVED",
          title: `Advance received on ${quote.quoteNumber}: slot not blocked`,
          message:
            `${customer} paid ${formatINR(p.amount)}${p.receiptNumber ? ` (receipt ${p.receiptNumber})` : ""} ` +
            `on ${p.invoice.invoiceNumber}. No booking exists yet, so the date is still open to others. ${next}`,
          actionUrl: `/quotations/${quote.id}`,
          metadata: { kind: "PAID_PROFORMA_NO_BOOKING", invoiceId: p.invoice.id, quotationId: quote.id },
        }),
      ),
    );
    return ids.length;
  } catch (e) {
    console.error("[PAID_PROFORMA_ALERT_ERROR]", e);
    return 0;
  }
}

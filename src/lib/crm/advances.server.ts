import "server-only";
import { firstPaidAt, isSaleOfItsMonth } from "@/lib/crm/advances";
import { prisma } from "@/lib/prisma";

export interface Advance {
  invoiceId: string;
  leadId: string | null;
  /** The salesperson: whoever the lead belongs to. */
  ownerId: string | null;
  /** The whole booking, not only the part paid. */
  value: number;
  at: Date;
}

/** Bookings whose first payment came in between these times. Refunded or cancelled ones are not in it. */
export async function advancesBetween(start: Date, end: Date): Promise<Advance[]> {
  const invoices = await prisma.invoice.findMany({
    where: {
      status: { notIn: ["CANCELLED", "REFUNDED"] },
      payments: { some: { status: "COMPLETED", OR: [{ paidAt: { gte: start, lt: end } }, { paidAt: null, createdAt: { gte: start, lt: end } }] } },
    },
    select: {
      id: true,
      totalAmount: true,
      salesQuotationId: true,
      booking: { select: { date: true } },
      payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } },
    },
  });
  if (invoices.length === 0) return [];

  const quotes = await prisma.salesQuotation.findMany({
    where: { OR: [{ invoiceId: { in: invoices.map((i) => i.id) } }, { id: { in: invoices.flatMap((i) => i.salesQuotationId ?? []) } }] },
    orderBy: { createdAt: "desc" },
    select: { id: true, invoiceId: true, leadId: true, eventDate: true, lead: { select: { assignedToId: true, deletedAt: true, eventDate: true } } },
  });

  return invoices.flatMap((i) => {
    const value = Number(i.totalAmount);
    if (!(value > 0)) return [];
    const at = firstPaidAt(i.payments);
    if (!at || at < start || at >= end) return [];
    const mine = quotes.filter((q) => q.invoiceId === i.id || q.id === i.salesQuotationId);
    const q = mine.find((x) => x.leadId) ?? mine[0];
    // A hidden lead counts nowhere else in the CRM either.
    if (q?.lead?.deletedAt) return [];
    if (!isSaleOfItsMonth(at, q?.eventDate ?? i.booking?.date ?? q?.lead?.eventDate ?? null)) return [];
    return [{ invoiceId: i.id, leadId: q?.leadId ?? null, ownerId: q?.lead?.assignedToId ?? null, value, at }];
  });
}

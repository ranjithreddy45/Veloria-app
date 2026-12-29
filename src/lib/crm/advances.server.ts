import "server-only";
import { firstPaidAt, isSaleOfItsMonth } from "@/lib/crm/advances";
import { prisma } from "@/lib/prisma";

export interface Advance {
  invoiceId: string;
  leadId: string | null;
  /** The salesperson: whoever the lead belongs to. */
  ownerId: string | null;
  /**
   * The whole booking, not only the part paid, WITHOUT GST: that part is passed
   * on to the government, so it is nobody's sale (owner, 29 Dec 2026).
   */
  value: number;
  at: Date;
  /**
   * When the lead first paid anything, on any of its invoices. A lead closes
   * once: an invoice whose lead already paid earlier is an old booking being
   * re-invoiced or settled, not a new close (owner, 21 Dec 2026). Null = no lead.
   */
  leadFirstPaidAt: Date | null;
}

/** Leads closed between these times: each lead once, in the month of its first-ever payment. */
export function closedLeads(advances: readonly Advance[], start: Date, end: Date): Advance[] {
  const seen = new Set<string>();
  const out: Advance[] = [];
  for (const a of [...advances].sort((x, y) => x.at.getTime() - y.at.getTime())) {
    const first = a.leadId ? a.leadFirstPaidAt : a.at;
    if (!first || first < start || first >= end) continue;
    const key = a.leadId ?? `invoice:${a.invoiceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

/** An invoice's amount without its GST. */
export function beforeGst(i: { totalAmount: unknown; cgstAmount: unknown; sgstAmount: unknown; igstAmount: unknown }): number {
  const paise = (n: unknown) => Math.round(Number(n ?? 0) * 100);
  return (paise(i.totalAmount) - paise(i.cgstAmount) - paise(i.sgstAmount) - paise(i.igstAmount)) / 100;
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
      cgstAmount: true,
      sgstAmount: true,
      igstAmount: true,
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

  const firstByLead = await leadsFirstPaid(quotes.flatMap((q) => (q.leadId ? [q.leadId] : [])));

  return invoices.flatMap((i) => {
    const value = beforeGst(i);
    if (!(value > 0)) return [];
    const at = firstPaidAt(i.payments);
    if (!at || at < start || at >= end) return [];
    const mine = quotes.filter((q) => q.invoiceId === i.id || q.id === i.salesQuotationId);
    const q = mine.find((x) => x.leadId) ?? mine[0];
    // A hidden lead counts nowhere else in the CRM either.
    if (q?.lead?.deletedAt) return [];
    if (!isSaleOfItsMonth(at, q?.eventDate ?? i.booking?.date ?? q?.lead?.eventDate ?? null)) return [];
    const leadId = q?.leadId ?? null;
    return [{ invoiceId: i.id, leadId, ownerId: q?.lead?.assignedToId ?? null, value, at, leadFirstPaidAt: leadId ? (firstByLead.get(leadId) ?? at) : null }];
  });
}

/** Each lead's first completed payment, on any invoice raised from any of its quotations, ever. */
async function leadsFirstPaid(leadIds: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  const ids = [...new Set(leadIds)];
  if (ids.length === 0) return out;
  const quotes = await prisma.salesQuotation.findMany({ where: { leadId: { in: ids } }, select: { id: true, leadId: true, invoiceId: true } });
  if (quotes.length === 0) return out;
  const invoices = await prisma.invoice.findMany({
    where: { OR: [{ id: { in: quotes.flatMap((q) => q.invoiceId ?? []) } }, { salesQuotationId: { in: quotes.map((q) => q.id) } }] },
    select: { id: true, salesQuotationId: true, payments: { where: { status: "COMPLETED" }, select: { amount: true, paidAt: true, createdAt: true } } },
  });
  for (const i of invoices) {
    const first = firstPaidAt(i.payments);
    if (!first) continue;
    for (const q of quotes) {
      if (!q.leadId || (q.invoiceId !== i.id && q.id !== i.salesQuotationId)) continue;
      const had = out.get(q.leadId);
      if (!had || first < had) out.set(q.leadId, first);
    }
  }
  return out;
}

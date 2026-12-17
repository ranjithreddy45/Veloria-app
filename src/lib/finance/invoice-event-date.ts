import "server-only";
// The event date an invoice is for, so Finance can match invoices to events.
// An invoice raised for a booked slot takes the booking's date; an advance
// proforma raised before the slot is blocked (no booking yet) takes the event
// date of the quotation it was raised from. Read-only.
import { prisma } from "@/lib/prisma";
import { eventDayKey } from "./event-day";

/** invoiceId → event day ("YYYY-MM-DD") or null when neither the booking nor a quotation says. */
export async function invoiceEventDays(
  invoices: readonly { id: string; booking?: { date?: Date | string | null } | null }[]
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const missing: string[] = [];
  for (const inv of invoices) {
    const fromBooking = eventDayKey(inv.booking?.date ?? null);
    out.set(inv.id, fromBooking);
    if (!fromBooking) missing.push(inv.id);
  }
  if (missing.length) {
    const quotes = await prisma.salesQuotation.findMany({
      where: { invoiceId: { in: missing }, eventDate: { not: null } },
      select: { invoiceId: true, eventDate: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    for (const q of quotes) {
      if (q.invoiceId && !out.get(q.invoiceId)) out.set(q.invoiceId, eventDayKey(q.eventDate));
    }
  }
  return out;
}

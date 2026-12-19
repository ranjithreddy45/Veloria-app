import "server-only";
import { prisma } from "@/lib/prisma";

const SALES = new Set<string>(["SALES_EXEC", "SALES_HEAD"]);

/**
 * Who sold each booking. Finance and managers type most bookings in, so the
 * person who created the record is not the seller: it is the owner of the lead.
 * With no lead it is whoever made the booking, if they are in sales. A booking
 * with no known seller is left out of the map.
 */
export async function bookingSellers(bookingIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(bookingIds)];
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const [bookings, quotes] = await Promise.all([
    prisma.booking.findMany({
      where: { id: { in: ids } },
      select: { id: true, createdBy: { select: { id: true, role: true } }, deal: { select: { assignedToId: true, lead: { select: { assignedToId: true } } } } },
    }),
    prisma.salesQuotation.findMany({
      where: { bookingId: { in: ids }, leadId: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { bookingId: true, lead: { select: { assignedToId: true } } },
    }),
  ]);
  const byQuote = new Map(quotes.map((q) => [q.bookingId, q.lead?.assignedToId]));
  for (const b of bookings) {
    const seller = byQuote.get(b.id) ?? b.deal?.lead?.assignedToId ?? b.deal?.assignedToId ?? (SALES.has(b.createdBy.role) ? b.createdBy.id : null);
    if (seller) out.set(b.id, seller);
  }
  return out;
}

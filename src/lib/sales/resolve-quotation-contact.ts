// ============================================================
// The customer behind a quotation that was built without one linked.
// ------------------------------------------------------------
// Plain module (no "use server"): shared by the rep's "Generate proforma
// invoice" (booking-invoice.actions.ts) and the customer's one-tap pay on /q
// (quote-onetap.ts). Both used to stop at "Link a customer to the quotation
// first" when the rep typed the client in by hand instead of picking a lead,
// and no screen can link a customer to an approved quote. Exported from a
// "use server" file this would be a public endpoint, so it lives here.
// ============================================================

import { prisma } from "@/lib/prisma";
import { coarseContactWhere, matchesContactKey } from "@/lib/dedup";

export interface QuotationClientIdentity {
  leadId: string | null;
  clientName: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
}

/**
 * Resolve the customer for a quotation:
 * 1. the linked lead's contact, else
 * 2. an existing contact matched by normalized phone/email (same rule as the
 *    rest of the app's dedup), else
 * 3. a new contact created from the quote's client name/phone/email.
 * Returns null only when the quote has no phone AND no email to work from.
 */
export async function resolveQuotationContact(q: QuotationClientIdentity): Promise<string | null> {
  if (q.leadId) {
    const lead = await prisma.lead.findUnique({
      where: { id: q.leadId },
      select: { contactId: true },
    });
    if (lead?.contactId) return lead.contactId;
  }
  const phone = q.clientPhone?.trim() || null;
  const email = q.clientEmail?.trim() || null;
  if (!phone && !email) return null;

  const coarse = coarseContactWhere(email, phone);
  if (coarse) {
    const candidates = await prisma.contact.findMany({
      where: { AND: [{ deletedAt: null }, coarse] },
      select: { id: true, email: true, phone: true },
      take: 25,
    });
    const matched = matchesContactKey(candidates, email, phone);
    if (matched.length > 0) return matched[0].id;
  }

  const nameParts = (q.clientName?.trim() || "Customer").split(/\s+/);
  const created = await prisma.contact.create({
    data: {
      firstName: nameParts[0] || "Customer",
      lastName: nameParts.slice(1).join(" ") || "",
      phone,
      email,
      enquirySource: "DIRECT",
    },
    select: { id: true },
  });
  return created.id;
}

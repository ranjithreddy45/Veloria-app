// ============================================================
// CRM venue scope for quote share links (QuoteShareLink). A link reaches a
// venue through its primary quotation (plain-string ref) or, for links with
// no primary quotation (tier sets), its denormalised venueId. Always true for
// unscoped roles, with no query. Plain module, not "use server".
// ============================================================

import { prisma } from "@/lib/prisma";
import { quotationInScope, venueInScope, type VenueScope } from "@/lib/crm-venue/scope";

export async function shareLinkInScope(
  scope: VenueScope,
  link: { primaryQuotationId?: string | null; venueId?: string | null },
): Promise<boolean> {
  if (!scope.scoped) return true;
  if (link.primaryQuotationId) return quotationInScope(scope, link.primaryQuotationId);
  return venueInScope(scope, link.venueId);
}

/** Same check by link id (missing link = out of scope). */
export async function shareLinkIdInScope(scope: VenueScope, shareLinkId: string): Promise<boolean> {
  if (!scope.scoped) return true;
  const link = await prisma.quoteShareLink.findUnique({
    where: { id: shareLinkId },
    select: { primaryQuotationId: true, venueId: true },
  });
  return !!link && (await shareLinkInScope(scope, link));
}

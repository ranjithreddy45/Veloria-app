import { formatContactAddress } from "@/lib/sales/client-address";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { leadScopeWhere, venueScopeFor } from "@/lib/crm-venue/scope";
import { withScope } from "@/lib/crm-venue-sales/guards";
import { hasPermission } from "@/lib/permissions";
import { bookingAdvanceMet, reducedAdvanceMet } from "@/lib/sales/quotation-calc";
import { getSalesQuotation } from "@/actions/sales-quotation.actions";
import { getQuoteShareLink } from "@/actions/quote-share.actions";
import { getTierGroupForQuotation } from "@/actions/quote-tiers.actions";
import { getQuotationRevisions } from "@/actions/quote-revision.actions";
import { QuoteVendorPayments } from "./_components/quote-vendor-payments";
import type { QuotationInput } from "@/lib/sales/quotation-calc";
import { QuotationDetail } from "../_components/quotation-detail";
import { QuoteRadarPanel } from "../_components/quote-radar-panel";
import { TierBuilder } from "../_components/tier-builder";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata: Metadata = { title: "Quotation" };

export default async function QuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [res, session] = await Promise.all([getSalesQuotation(id), auth()]);
  if (!res.success || !res.data) notFound();

  const role = session?.user?.role ?? "";
  const isAdmin = role === "SUPER_ADMIN" || role === "ADMIN";
  const perms = {
    canApprove: isAdmin || hasPermission(role, "quotes:approve"),
    canSend: isAdmin || hasPermission(role, "quotes:send"),
    canCreate: isAdmin || hasPermission(role, "quotes:create"),
    canEdit: isAdmin || hasPermission(role, "quotes:update"),
    // The server deletes only with quotes:delete; Sales saw the button and got "Unauthorized".
    canDelete: isAdmin || hasPermission(role, "quotes:delete"),
    // The Block-the-slot card used to be gated on canSend (quotes:send), which
    // FINANCE does not hold — so Finance could never see the card at all, and
    // bookings:block-reduced-advance was unreachable through the UI. Gate it on
    // actually being able to block instead.
    canBlockSlot:
      isAdmin ||
      hasPermission(role, "bookings:create") ||
      hasPermission(role, "bookings:block-reduced-advance"),
    // Edit an approved / sent / booked quote in place (Sales Head, Admin,
    // Finance). reviseSalesQuotation re-checks this on the server.
    canRevise: hasPermission(role, "quotes:revise"),
  };

  // Version chain: the newer quote that replaced this one, and any it replaced.
  const supersededById = (res.data as { supersededById?: string | null }).supersededById ?? null;
  const [supersededBy, replaces, revisionsRes] = await Promise.all([
    supersededById
      ? prisma.salesQuotation.findUnique({ where: { id: supersededById }, select: { id: true, quoteNumber: true } })
      : Promise.resolve(null),
    prisma.salesQuotation.findMany({
      where: { supersededById: id },
      select: { id: true, quoteNumber: true },
      orderBy: { createdAt: "asc" },
    }),
    getQuotationRevisions(id).catch(() => null),
  ]);
  const revisions = revisionsRes && revisionsRes.success ? revisionsRes.data : [];

  // CRM venue scope: the lead and venue pickers list only the CRM's own ({} otherwise).
  const scope = await venueScopeFor(session?.user);
  const [leadsRaw, venues] = await Promise.all([
    prisma.lead.findMany({
      where: withScope<Prisma.LeadWhereInput>({ deletedAt: null, status: { notIn: ["WON", "LOST"] } }, leadScopeWhere(scope)),
      select: {
        id: true,
        title: true,
        contactId: true,
        contact: {
          select: { firstName: true, lastName: true, phone: true, email: true, address: true, city: true, state: true, pincode: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    prisma.venue.findMany({
      where: { isActive: true, ...(scope.scoped ? { id: { in: scope.venueIds } } : {}) },
      select: {
        id: true,
        name: true,
        inHouseCateringRequired: true,
        inHouseCateringNote: true,
        // Needed by the editable calculator so a draft reopened here shows the
        // same GST picker the new-quotation screen does.
        taxSlabs: {
          where: { isActive: true },
          orderBy: [{ isDefault: "desc" }, { name: "asc" }],
          select: {
            id: true,
            name: true,
            cgstRate: true,
            sgstRate: true,
            igstRate: true,
            isDefault: true,
          },
        },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const leads = leadsRaw.map((l) => ({
    id: l.id,
    title: l.title,
    contactId: l.contactId,
    clientName: [l.contact?.firstName, l.contact?.lastName].filter(Boolean).join(" ") || null,
    clientPhone: l.contact?.phone ?? null,
    clientEmail: l.contact?.email ?? null,
    clientAddress: formatContactAddress(l.contact),
  }));

  // Proforma-first flow: slot booking is gated until the booking advance is
  // paid (PAYMENT_TERMS-derived), unless the viewer may override that gate.
  // on the quotation's invoice.
  const quoteInvoiceId = (res.data as { invoiceId?: string | null }).invoiceId;
  let advancePaid = false;
  let reducedAdvancePaid = false;
  // A cancelled advance proforma can't take a payment. Show the quote as having
  // no invoice, so the slot card offers "Generate proforma invoice" again
  // (createBookingInvoiceFromQuotation unlinks the cancelled one) instead of
  // pointing at a dead invoice forever.
  let invoiceCancelled = false;
  if (quoteInvoiceId && quoteInvoiceId !== "__pending__") {
    const inv = await prisma.invoice.findUnique({
      where: { id: quoteInvoiceId },
      select: { paidAmount: true, totalAmount: true, status: true },
    });
    invoiceCancelled = !inv || inv.status === "CANCELLED";
    if (inv && !invoiceCancelled) {
      advancePaid = bookingAdvanceMet(Number(inv.paidAmount), Number(inv.totalAmount));
      reducedAdvancePaid = reducedAdvanceMet(Number(inv.paidAmount), Number(inv.totalAmount));
    }
  }

  // Quote radar: existing share-link signals (best-effort — never block render).
  const radarRes = await getQuoteShareLink(id).catch(() => null);
  const radarSignals = radarRes && radarRes.success ? radarRes.data : null;
  // A quote replaced by a newer version is never shared or tiered again: the
  // customer should only ever see the live one.
  const canShare =
    !supersededById && (isAdmin || hasPermission(role, "quotes:send") || hasPermission(role, "publicquotes:manage"));
  const canBuildTiers = !supersededById && (isAdmin || hasPermission(role, "quotes:create"));
  // Same rule publishTierShareLink checks (the rule for sharing one quote link).
  const canPublishTiers =
    !supersededById &&
    (isAdmin ||
    hasPermission(role, "publicquotes:manage") ||
    hasPermission(role, "quotes:send") ||
    hasPermission(role, "quotes:create"));
  const tierGroupRes = await getTierGroupForQuotation(id).catch(() => null);
  const tierGroup = tierGroupRes && tierGroupRes.success ? tierGroupRes.data : null;

  // Base calculator inputs (frozen on the quote) seed the Good-Better-Best builder.
  const quoteData = res.data as {
    inputsJson?: unknown;
    status?: string;
    venueId?: string | null;
    customVenueName?: string | null;
    eventDate?: string | null;
  };
  const outsideVenueName = !quoteData.venueId ? quoteData.customVenueName?.trim() || null : null;
  const baseInput = quoteData.inputsJson as QuotationInput | undefined;
  const quoteStatus = quoteData.status ?? "";
  const quoteForDetail = invoiceCancelled ? { ...(res.data as object), invoiceId: null } : res.data;

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      <QuotationDetail
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        quote={quoteForDetail as any}
        perms={perms}
        leads={leads}
        venues={venues}
        advancePaid={advancePaid}
        reducedAdvancePaid={reducedAdvancePaid}
        mayUseReducedAdvance={hasPermission(role, "bookings:block-reduced-advance")}
        revisions={revisions}
        supersededBy={supersededBy}
        replaces={replaces}
        vendorPayments={<QuoteVendorPayments quotationId={id} />}
        canUseOutsideVenue={!scope.scoped}
      />
      <QuoteRadarPanel
        quotationId={id}
        initial={radarSignals}
        canShare={canShare}
        missingHallOrDate={!outsideVenueName && (!quoteData.venueId || !quoteData.eventDate)}
        outsideVenueName={outsideVenueName}
      />
      {baseInput && typeof baseInput === "object" && (
        <TierBuilder
          baseQuotationId={id}
          baseInput={baseInput}
          status={quoteStatus}
          canBuild={canBuildTiers}
          canPublish={canPublishTiers}
          group={tierGroup}
        />
      )}
    </div>
  );
}

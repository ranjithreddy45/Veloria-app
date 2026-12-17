// ============================================================
// Quotation pricing — shared server helpers (NOT "use server").
// ------------------------------------------------------------
// The create / edit / approve actions (sales-quotation.actions.ts) and the
// in-place revision action (quote-revision.actions.ts) must price a quote the
// same way: catalogue-checked package lines, the property's GST rate frozen
// into the stored input, denormalised headline figures from the one engine,
// and the vendor cost frozen onto package lines. These lived as private
// functions inside the "use server" file; a "use server" file can only export
// async actions callable from the browser, so they moved here instead.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { computeQuotation, type PackageLine, type QuotationInput } from "@/lib/sales/quotation-calc";
import { blocksApproval, resolveTaxSlab, totalRate } from "@/lib/sales/tax-slab";
import { getVenueSlabs } from "@/lib/sales/venue-tax";
import { formatContactAddress } from "@/lib/sales/client-address";
import { applyVendorCosts, type PackageDiscountCap, type VendorCostSource } from "@/lib/sales/quote-revision";

// Customer + context metadata captured alongside the calculator inputs.
export interface QuotationMeta {
  clientName?: string;
  clientPhone?: string;
  clientEmail?: string;
  /** Shown in the quotation's client header (screen and PDF). */
  clientAddress?: string;
  occasion?: string;
  eventDate?: string | Date | null;
  timeSlot?: string;
  notes?: string;
  leadId?: string | null;
  contactId?: string | null;
  venueId?: string | null;
  /**
   * An outside venue typed by hand (lib/sales/custom-venue.ts). Only kept when
   * venueId is empty. Omitted = keep what is stored; null/"" = clear it.
   */
  customVenueName?: string | null;
  /**
   * The GST rate (fraction) chosen for an outside venue — one of
   * CUSTOM_VENUE_GST_OPTIONS. Ignored for our own halls, whose rate comes from
   * the property.
   */
  customTaxRate?: number | null;
  /** Which of the property's GST rates to use. Omitted = let the property decide. */
  taxSlabId?: string | null;
}

// ------------------------------------------------------------
// Which GST rate does this quotation carry?
//
// The property decides. One rate applies itself, a property with several needs
// someone to pick, and a property with none falls back to the planner's 5% —
// which is every quotation raised before rates existed, so nothing moves under
// a quote that was already sent.
//
// The resolved rate is written INTO the stored input, so every later recompute
// (the approval freeze, the PDF, the public view) reproduces the same number
// without having to re-resolve it against a property whose rates may since
// have changed.
// ------------------------------------------------------------
export interface QuoteTaxResolution {
  /** Fraction, e.g. 0.18. Null = no rates configured, use the fallback. */
  taxRate: number | null;
  taxSlabId: string | null;
  /** Several rates and nobody has picked — must not go for approval. */
  mustAsk: boolean;
  options: { id: string; name: string; total: number }[];
}

export async function resolveQuoteTax(
  venueId: string | null | undefined,
  chosenSlabId?: string | null
): Promise<QuoteTaxResolution> {
  const empty: QuoteTaxResolution = { taxRate: null, taxSlabId: null, mustAsk: false, options: [] };
  if (!venueId) return empty;
  try {
    const slabs = await getVenueSlabs(venueId);
    const res = resolveTaxSlab(slabs, chosenSlabId);
    if (res.kind === "NONE") return empty;
    if (res.kind === "MUST_ASK") {
      return {
        taxRate: null,
        taxSlabId: null,
        mustAsk: blocksApproval(res),
        options: res.options.map((o) => ({ id: o.id, name: o.name, total: totalRate(o) })),
      };
    }
    return { taxRate: totalRate(res.slab) / 100, taxSlabId: res.slab.id, mustAsk: false, options: [] };
  } catch (e) {
    // A quotation must never fail because the rate lookup did. Falling back is
    // the same behaviour as a property with no rates.
    console.error("[QUOTE_TAX_RESOLVE]", venueId, e);
    return empty;
  }
}

// Denormalised headline figures derived from the engine — kept in sync on
// every create/update so list views and sorting never need to recompute.
export function headline(input: QuotationInput, meta: QuotationMeta) {
  const out = computeQuotation(input);
  return {
    clientName: meta.clientName?.trim() || null,
    clientPhone: meta.clientPhone?.trim() || null,
    clientEmail: meta.clientEmail?.trim() || null,
    clientAddress: meta.clientAddress?.trim() || null,
    occasion: meta.occasion?.trim() || null,
    eventDate: meta.eventDate ? new Date(meta.eventDate) : null,
    timeSlot: meta.timeSlot?.trim() || null,
    guestCount: Math.max(0, Math.floor(input.guestCount || 0)),
    subtotal: new Prisma.Decimal(out.subtotal),
    discountPct: new Prisma.Decimal(out.discountPct),
    taxAmount: new Prisma.Decimal(out.tax),
    grandTotal: new Prisma.Decimal(out.grandTotal),
    notes: meta.notes?.trim() || null,
  };
}

// The client a quotation is for, read from its linked lead. The form only knows
// a lead's contact when that lead is in its picker list, so a quote saved or
// edited from outside that window was storing no contact, and every version
// cloned from it inherited the gap, so the enquiry's address never appeared.
// The server resolves both from the lead instead of trusting the form.
export async function clientFromLead(
  leadId: string | null | undefined
): Promise<{ contactId: string | null; address: string | null } | null> {
  if (!leadId) return null;
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      contactId: true,
      contact: { select: { address: true, city: true, state: true, pincode: true } },
    },
  });
  if (!lead) return null;
  return { contactId: lead.contactId, address: formatContactAddress(lead.contact) };
}

/**
 * Freeze vendorId + vendorUnitCost (VendorPackage.vendorPrice) onto package
 * lines, read from the catalogue right now. Whatever the client sent in those
 * two fields is discarded. INTERNAL: these never reach a customer — the
 * customer-facing documents render the computed lines, and the staff getters
 * strip them (stripVendorCosts).
 */
export async function freezeVendorCosts(lines: PackageLine[] | undefined): Promise<PackageLine[] | undefined> {
  if (!lines || lines.length === 0) return lines;
  const ids = Array.from(new Set(lines.map((l) => l.vendorPackageId).filter(Boolean)));
  const pkgs = ids.length
    ? await prisma.vendorPackage.findMany({
        where: { id: { in: ids } },
        select: { id: true, vendorId: true, vendorPrice: true },
      })
    : [];
  const byId = new Map<string, VendorCostSource>(
    pkgs.map((p) => [p.id, { vendorId: p.vendorId, vendorPrice: p.vendorPrice == null ? null : Number(p.vendorPrice) }])
  );
  return applyVendorCosts(lines, byId);
}

/**
 * Each package's discount cap (VendorPackage.maxDiscountType / Value), for
 * re-checking a line that keeps its earlier price (keptPriceFloorErrors).
 */
export async function packageDiscountCaps(ids: readonly string[]): Promise<Map<string, PackageDiscountCap>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return new Map();
  const pkgs = await prisma.vendorPackage.findMany({
    where: { id: { in: unique } },
    select: { id: true, maxDiscountType: true, maxDiscountValue: true },
  });
  return new Map(
    pkgs.map((p) => [
      p.id,
      {
        maxDiscountType: p.maxDiscountType ?? null,
        maxDiscountValue: p.maxDiscountValue == null ? null : Number(p.maxDiscountValue),
      },
    ])
  );
}

// ============================================================
// Custom (outside) venue on a sales quotation.
// ------------------------------------------------------------
// Sales sometimes quote an event at a hall or hotel that is not one of ours —
// we arrange the vendors, the customer's venue is somewhere else. The quote
// then has no Venue row (venueId null) and carries the name typed by the rep
// in SalesQuotation.customVenueName instead.
//
// Rules (enforced on the server, mirrored in the editor):
//   • venueId and customVenueName are never both set — picking one of our
//     halls clears the typed name.
//   • An outside venue has no GST slab of its own, so the rep must choose the
//     rate; without one the quote cannot go for approval (it would otherwise
//     fall back to the planner's 5% silently — wrong for an outside 4-/5-star
//     hotel or hall rent, which are 18%).
//   • There is no slot of ours to block, and so no online advance against one.
//
// Pure — no database, no network. Safe to import from client components.
// ============================================================

import { GST_PRESETS, presetTotal } from "@/lib/sales/property-type";

export const CUSTOM_VENUE_MAX_LENGTH = 120;

/** The GST rates an outside venue may be quoted at, as fractions (0.18 …). */
export const CUSTOM_VENUE_GST_OPTIONS: readonly { rate: number; label: string }[] = GST_PRESETS.map((p) => ({
  rate: presetTotal(p) / 100,
  label: p.name,
}));

/**
 * The typed name, cleaned: control characters dropped, whitespace collapsed,
 * capped. Empty → null (no custom venue).
 */
export function cleanCustomVenueName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CUSTOM_VENUE_MAX_LENGTH)
    .trim();
  return s || null;
}

/** One of the allowed rates, or null. Anything else from the browser is ignored. */
export function validCustomVenueTaxRate(raw: unknown): number | null {
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const hit = CUSTOM_VENUE_GST_OPTIONS.find((o) => Math.abs(o.rate - n) < 1e-6);
  return hit ? hit.rate : null;
}

/**
 * Where the event is, for display: our hall's name, else the typed outside
 * venue. Null = no venue chosen yet.
 */
export function quoteHallLabel(q: {
  venue?: { name?: string | null } | null;
  customVenueName?: string | null;
}): string | null {
  return q.venue?.name?.trim() || q.customVenueName?.trim() || null;
}

/** True when the quote is for an outside venue (typed name, none of our halls). */
export function isOutsideVenue(q: { venueId?: string | null; customVenueName?: string | null }): boolean {
  return !q.venueId && !!q.customVenueName?.trim();
}

/**
 * The venue fields to store, given what the editor sent and what is stored.
 * `undefined` in `next` = keep the stored value; null/"" = clear it. Our hall
 * always wins: when a venueId ends up set, the typed name is dropped.
 */
export function nextVenueFields(
  next: { venueId?: string | null; customVenueName?: string | null },
  stored: { venueId?: string | null; customVenueName?: string | null } = {}
): { venueId: string | null; customVenueName: string | null } {
  const venueId = next.venueId !== undefined ? next.venueId || null : stored.venueId ?? null;
  if (venueId) return { venueId, customVenueName: null };
  const customVenueName =
    next.customVenueName !== undefined
      ? cleanCustomVenueName(next.customVenueName)
      : cleanCustomVenueName(stored.customVenueName);
  return { venueId: null, customVenueName };
}

/** Message for a custom-venue quote that has no GST rate yet. */
export function customVenueNeedsRateError(name: string, action: string): string {
  return `${name} is an outside venue, so choose its GST rate on the quotation before ${action}.`;
}

/** Shown to a venue-scoped CRM: outside venues are quoted by the Sales team. */
export const OUTSIDE_VENUE_SCOPED =
  "Quotes for an outside venue are raised by the Sales team. Pick one of your venues instead.";

/** The tax basis of an outside-venue quote: the validated chosen rate, no slab. */
export function outsideVenueTax(rate: unknown): { taxRate: number | null; taxSlabId: null } {
  return { taxRate: validCustomVenueTaxRate(rate), taxSlabId: null };
}

/**
 * The input with exactly this GST rate — the browser's own taxRate is never
 * kept. Null drops it (the quote then cannot be approved until one is chosen).
 */
export function withTaxRate<T extends { taxRate?: number }>(input: T, rate: number | null): T {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { taxRate: _ignored, ...rest } = input;
  return (rate != null ? { ...rest, taxRate: rate } : rest) as T;
}

// ============================================================
// The lead page's 8 steps, pure and unit-tested.
// ------------------------------------------------------------
//   1 Lead Details · 2 Requirements · 3 Vendor Selection · 4 Menu Selection ·
//   5 Quotation Creation · 6 Approval · 7 Payment · 8 Handover to Events Team
//
// Owner rules (16 Dec 2026):
//  - Steps are NOT locked. Each step's done state comes from its own data,
//    independently; "current" is the FIRST step that is not done. A later step
//    that is already done still shows done (old leads skipped steps).
//  - Step 2 done = event type, date, guests >= 1 and slot. The qualification
//    gaps (50-guest rule) are advisory only.
//  - Step 3 never includes catering; catering belongs to Step 4 (Menu).
//  - Step 7 done = a non-cancelled booking that is CONFIRMED / IN_PROGRESS /
//    COMPLETED (not Lead.wonAt).
//  - Step 8 done = that booking's handover meeting is COMPLETED.
//  - Old leads with no LeadPlan: Steps 3-4 read "Covered in quotation <no.>"
//    when the live quotation's inputs carry vendor package lines / a food mode.
//    Nothing is ever written for them.
//
// No Prisma, no React: the server loader (lead-journey.server.ts) feeds it and
// the page renders it. Types the UI needs live here too.
// ============================================================

import { qualificationGaps } from "@/lib/marketing/lead-status-rules";
import { FROZEN_QUOTE_STATUSES, QUOTE_CATALOG } from "@/lib/sales/quotation-calc";
import { isCateringCategory } from "@/schemas/lead-plan.schema";

// ---- Steps ----

export const LEAD_JOURNEY_STEPS = [
  { key: "details", label: "Lead Details" },
  { key: "requirements", label: "Requirements" },
  { key: "vendors", label: "Vendor Selection" },
  { key: "menu", label: "Menu Selection" },
  { key: "quotation", label: "Quotation Creation" },
  { key: "approval", label: "Approval" },
  { key: "payment", label: "Payment" },
  { key: "handover", label: "Handover to Events Team" },
] as const;

export type JourneyStepKey = (typeof LEAD_JOURNEY_STEPS)[number]["key"];

/** Same union WorkflowStepper's `Step.status` takes. */
export type JourneyStepStatus = "complete" | "current" | "upcoming";

export interface JourneyStep {
  key: JourneyStepKey;
  /** 1-based, for "Step N" and the section anchor id="step-N". */
  number: number;
  label: string;
  status: JourneyStepStatus;
  done: boolean;
  /** One short line for the section header (what is done / what is missing). */
  note?: string;
  /** Advisory line that never affects done (Step 2 qualification gaps). */
  advisory?: string;
  /** The viewer may not see this step's details (status is still real). */
  noAccess?: boolean;
  /** The record behind this step is at a venue outside a CRM's scope. */
  otherVenue?: boolean;
  /** Done because an old quotation covers it, not because of a LeadPlan decision. */
  legacy?: boolean;
}

export interface LeadJourney {
  steps: JourneyStep[];
  /** Index of the first not-done step; the last index when every step is done. */
  currentIndex: number;
  allDone: boolean;
}

// ---- Inputs ----

export const QUOTE_DONE_STATUSES: ReadonlySet<string> = new Set(["PENDING_APPROVAL", "APPROVED", "SENT", "CONVERTED"]);
export const BOOKING_CONFIRMED_STATUSES: ReadonlySet<string> = new Set(["CONFIRMED", "IN_PROGRESS", "COMPLETED"]);

export interface JourneyQuote {
  id: string;
  quoteNumber: string;
  status: string;
  createdAt?: string | Date | null;
  supersededById?: string | null;
  approvedAt?: string | Date | null;
  rejectedReason?: string | null;
  invoiceId?: string | null;
  bookingId?: string | null;
  quoteGroupId?: string | null;
  tierLabel?: string | null;
  /** SalesQuotation.inputsJson, only read for the old-lead fallback. */
  inputsJson?: unknown;
}

export interface JourneyBooking {
  id: string;
  status: string;
  /** HandoverMeeting.status, null when no meeting row exists. */
  handoverStatus?: string | null;
}

export interface JourneyInput {
  lead: {
    phone?: string | null;
    email?: string | null;
    assignedToId?: string | null;
    eventType?: string | null;
    eventDate?: string | Date | null;
    guestCount?: number | null;
    slot?: string | null;
  };
  plan: { vendorsStatus?: string | null; menuStatus?: string | null; vendorCount?: number; foodPackageId?: string | null } | null;
  /** The live quotation (see pickLiveQuote), null when none. */
  liveQuote: JourneyQuote | null;
  /** The live booking (see pickLiveBooking), null when none. */
  booking: JourneyBooking | null;
  access?: {
    /** quotes:read: Steps 3-6 details. */
    quotes?: boolean;
    /** bookings:read: Steps 7-8 details. */
    bookings?: boolean;
    /** CRM venue scope: false when the live quote is at another venue. */
    quoteInScope?: boolean;
    /** CRM venue scope: false when the live booking is at another venue. */
    bookingInScope?: boolean;
  };
}

// ---- Helpers ----

const ts = (d: string | Date | null | undefined): number => (d ? new Date(d).getTime() || 0 : 0);
const realInvoiceId = (id: string | null | undefined): boolean => !!id && id !== "__pending__";
const hasText = (s: string | null | undefined): boolean => typeof s === "string" && s.trim().length > 0;

/**
 * The quotation the steps follow. Superseded versions never count. Among the
 * rest (tier siblings are all live), the one with a booking wins, then the one
 * with a real invoice, then the one furthest along (approved/sent/converted,
 * the original over its tiers; then waiting for approval), then the newest.
 * This keeps fresh DRAFT Good-Better-Best tiers from knocking an approved base
 * quote's steps back to not done; once the client picks a tier, its invoice or
 * booking makes it the live one.
 */
export function pickLiveQuote<Q extends JourneyQuote>(quotes: readonly Q[]): Q | null {
  const live = quotes.filter((q) => !q.supersededById).sort((a, b) => ts(b.createdAt) - ts(a.createdAt));
  return (
    live.find((q) => !!q.bookingId) ??
    live.find((q) => realInvoiceId(q.invoiceId)) ??
    live.find((q) => FROZEN_QUOTE_STATUSES.has(q.status) && !q.tierLabel) ??
    live.find((q) => FROZEN_QUOTE_STATUSES.has(q.status)) ??
    live.find((q) => q.status === "PENDING_APPROVAL") ??
    live[0] ??
    null
  );
}

/** The newest booking that is not cancelled (bookings arrive newest first). */
export function pickLiveBooking<B extends { status: string }>(bookings: readonly B[]): B | null {
  return bookings.find((b) => b.status !== "CANCELLED") ?? null;
}

/**
 * What an old quotation's stored inputs already cover, for leads that never
 * had a LeadPlan: vendor package lines other than catering (Step 3), and a
 * food decision (Step 4).
 */
export function legacyCoverage(inputsJson: unknown): { vendors: boolean; menu: boolean } {
  if (!inputsJson || typeof inputsJson !== "object") return { vendors: false, menu: false };
  const i = inputsJson as { packageLines?: unknown; foodMode?: unknown; foodPackageId?: unknown };
  const lines = Array.isArray(i.packageLines) ? (i.packageLines as { vendorPackageId?: unknown; category?: unknown }[]) : [];
  const vendors = lines.some(
    (l) => !!l && typeof l.vendorPackageId === "string" && l.vendorPackageId !== "" && !isCateringCategory(typeof l.category === "string" ? l.category : null),
  );
  const menu = hasText(typeof i.foodMode === "string" ? i.foodMode : null) || hasText(typeof i.foodPackageId === "string" ? i.foodPackageId : null);
  return { vendors, menu };
}

export function foodPackageLabel(id: string | null | undefined): string | null {
  if (!id) return null;
  return QUOTE_CATALOG.food.find((f) => f.id === id)?.label ?? null;
}

const isDecided = (s: string | null | undefined) => s === "SELECTED" || s === "NOT_NEEDED";

// ---- The steps ----

export function computeLeadJourney(input: JourneyInput): LeadJourney {
  const { lead, plan, liveQuote: q, booking: b } = input;
  const access = input.access ?? {};
  const canQuotes = access.quotes !== false;
  const canBookings = access.bookings !== false;
  const quoteOtherVenue = !!q && access.quoteInScope === false;
  const bookingOtherVenue = !!b && access.bookingInScope === false;
  const legacy = q ? legacyCoverage(q.inputsJson) : { vendors: false, menu: false };

  const steps: Omit<JourneyStep, "status" | "number" | "label">[] = [];

  // 1 Lead Details: a way to reach the client, and an owner.
  {
    const reachable = hasText(lead.phone) || hasText(lead.email);
    const owned = !!lead.assignedToId;
    const missing = [!reachable && "a phone or email", !owned && "an owner"].filter(Boolean);
    steps.push({ key: "details", done: reachable && owned, note: missing.length ? `Needs ${missing.join(" and ")}` : undefined });
  }

  // 2 Requirements: type, date, guests, slot. Qualification gaps are advice only.
  {
    const missing = [
      !hasText(lead.eventType) && "event type",
      !lead.eventDate && "event date",
      !(lead.guestCount != null && lead.guestCount >= 1) && "guest count",
      !hasText(lead.slot) && "slot",
    ].filter(Boolean) as string[];
    const gaps = qualificationGaps({ eventDate: lead.eventDate ?? null, guestCount: lead.guestCount ?? null, eventType: lead.eventType ?? null });
    steps.push({
      key: "requirements",
      done: missing.length === 0,
      note: missing.length ? `Missing ${missing.join(", ")}` : undefined,
      advisory: gaps.length ? `Before it can be marked Qualified: ${gaps.join(", ")}` : undefined,
    });
  }

  // 3 Vendor Selection.
  {
    const s = plan?.vendorsStatus;
    if (isDecided(s)) {
      const n = plan?.vendorCount ?? 0;
      steps.push({
        key: "vendors",
        done: true,
        note: s === "NOT_NEEDED" ? "No vendors needed" : `${n} package${n === 1 ? "" : "s"} chosen`,
        noAccess: !canQuotes,
      });
    } else if (legacy.vendors && q) {
      steps.push({ key: "vendors", done: true, legacy: true, note: `Covered in quotation ${q.quoteNumber}`, noAccess: !canQuotes });
    } else {
      steps.push({ key: "vendors", done: false, noAccess: !canQuotes });
    }
  }

  // 4 Menu Selection.
  {
    const s = plan?.menuStatus;
    if (isDecided(s)) {
      steps.push({
        key: "menu",
        done: true,
        note: s === "NOT_NEEDED" ? "No food (hall only)" : foodPackageLabel(plan?.foodPackageId) ?? "Caterer chosen",
        noAccess: !canQuotes,
      });
    } else if (legacy.menu && q) {
      steps.push({ key: "menu", done: true, legacy: true, note: `Covered in quotation ${q.quoteNumber}`, noAccess: !canQuotes });
    } else {
      steps.push({ key: "menu", done: false, noAccess: !canQuotes });
    }
  }

  // 5 Quotation Creation: submitted or further.
  {
    const done = !!q && QUOTE_DONE_STATUSES.has(q.status);
    const note = !q ? "No quotation yet" : done ? `Quotation ${q.quoteNumber}` : `Draft ${q.quoteNumber} in progress`;
    steps.push({ key: "quotation", done, note, noAccess: !canQuotes, otherVenue: quoteOtherVenue });
  }

  // 6 Approval: approved and frozen.
  {
    const done = !!q && !!q.approvedAt && FROZEN_QUOTE_STATUSES.has(q.status);
    let note: string | undefined;
    if (done) note = "Approved";
    else if (q?.status === "PENDING_APPROVAL") note = "Waiting for approval";
    else if (q?.status === "DRAFT" && hasText(q.rejectedReason))
      // The approver's reason is internal: only show it to viewers who may open this quotation.
      note = canQuotes && !quoteOtherVenue ? `Returned: ${q.rejectedReason!.trim()}` : "Returned for changes";
    else if (q?.status === "DRAFT") note = "Not submitted yet";
    steps.push({ key: "approval", done, note, noAccess: !canQuotes, otherVenue: quoteOtherVenue });
  }

  // 7 Payment: a confirmed booking (advance met, slot locked).
  const confirmed = !!b && BOOKING_CONFIRMED_STATUSES.has(b.status);
  {
    let note: string | undefined;
    if (confirmed) note = "Booking confirmed";
    else if (b && (b.status === "HOLD" || b.status === "TENTATIVE")) note = "Slot held, advance pending";
    else if (q?.invoiceId && realInvoiceId(q.invoiceId)) note = "Invoice raised, advance pending";
    else note = "No booking yet";
    steps.push({ key: "payment", done: confirmed, note, noAccess: !canBookings, otherVenue: bookingOtherVenue });
  }

  // 8 Handover: the confirmed booking's handover meeting is completed.
  {
    const hs = b?.handoverStatus ?? null;
    const done = confirmed && hs === "COMPLETED";
    let note: string | undefined;
    if (done) note = "Handover completed";
    else if (!confirmed) note = "After the booking is confirmed";
    else if (hs === "SCHEDULED") note = "Handover scheduled";
    else if (hs === "CANCELLED") note = "Handover cancelled";
    else note = "Handover not scheduled";
    steps.push({ key: "handover", done, note, noAccess: !canBookings, otherVenue: bookingOtherVenue });
  }

  const firstOpen = steps.findIndex((s) => !s.done);
  const allDone = firstOpen === -1;
  const currentIndex = allDone ? steps.length - 1 : firstOpen;

  return {
    steps: steps.map((s, i) => {
      const def = LEAD_JOURNEY_STEPS[i];
      const status: JourneyStepStatus = s.done ? "complete" : i === currentIndex ? "current" : "upcoming";
      // Drop the false/undefined flags so the shape stays small and serialisable.
      const out: JourneyStep = { key: def.key, number: i + 1, label: def.label, status, done: s.done };
      if (s.note) out.note = s.note;
      if (s.advisory) out.advisory = s.advisory;
      if (s.noAccess) out.noAccess = true;
      if (s.otherVenue) out.otherVenue = true;
      if (s.legacy) out.legacy = true;
      return out;
    }),
    currentIndex,
    allDone,
  };
}

// ---- LeadPlan DTO (shared by getLeadPlan and the loader) ----

export interface LeadPlanVendorDTO {
  id: string;
  vendorPackageId: string;
  category: string;
  name: string;
  vendorName: string | null;
  /** Snapshot at save time; the quotation re-prices from the live catalogue. */
  unitPrice: number;
  priceUnit: string | null;
  /** null = derived from guests at quote time (per-plate packages). */
  qty: number | null;
  minPax: number | null;
}

export interface LeadPlanDTO {
  id: string;
  leadId: string;
  vendorsStatus: "SELECTED" | "NOT_NEEDED" | null;
  vendorsSavedAt: string | null;
  vendorsSavedById: string | null;
  menuStatus: "SELECTED" | "NOT_NEEDED" | null;
  foodMode: "WITH_FOOD" | "HALL_ONLY" | null;
  foodPackageId: string | null;
  foodPackageLabel: string | null;
  foodPerPlateOverride: number | null;
  cateringPackageId: string | null;
  menuNotes: string | null;
  menuSavedAt: string | null;
  menuSavedById: string | null;
  updatedAt: string;
  vendors: LeadPlanVendorDTO[];
}

type DecimalLike = number | string | { toString(): string } | null | undefined;
const toNum = (v: DecimalLike): number | null => {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(String(v));
  return Number.isFinite(n) ? n : null;
};
const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const decided = (s: string | null | undefined): "SELECTED" | "NOT_NEEDED" | null => (s === "SELECTED" || s === "NOT_NEEDED" ? s : null);

export interface LeadPlanRow {
  id: string;
  leadId: string;
  vendorsStatus: string | null;
  vendorsSavedAt: Date | string | null;
  vendorsSavedById: string | null;
  menuStatus: string | null;
  foodMode: string | null;
  foodPackageId: string | null;
  foodPerPlateOverride: DecimalLike;
  cateringPackageId: string | null;
  menuNotes: string | null;
  menuSavedAt: Date | string | null;
  menuSavedById: string | null;
  updatedAt: Date | string;
  vendors: {
    id: string;
    vendorPackageId: string;
    category: string;
    name: string;
    vendorName: string | null;
    unitPrice: DecimalLike;
    priceUnit: string | null;
    qty: number | null;
    minPax: number | null;
  }[];
}

/** Prisma LeadPlan (+ vendors) -> plain, client-safe DTO. */
export function toLeadPlanDTO(row: LeadPlanRow): LeadPlanDTO {
  return {
    id: row.id,
    leadId: row.leadId,
    vendorsStatus: decided(row.vendorsStatus),
    vendorsSavedAt: iso(row.vendorsSavedAt),
    vendorsSavedById: row.vendorsSavedById,
    menuStatus: decided(row.menuStatus),
    foodMode: row.foodMode === "WITH_FOOD" || row.foodMode === "HALL_ONLY" ? row.foodMode : null,
    foodPackageId: row.foodPackageId,
    foodPackageLabel: foodPackageLabel(row.foodPackageId),
    foodPerPlateOverride: toNum(row.foodPerPlateOverride),
    cateringPackageId: row.cateringPackageId,
    menuNotes: row.menuNotes,
    menuSavedAt: iso(row.menuSavedAt),
    menuSavedById: row.menuSavedById,
    updatedAt: iso(row.updatedAt) ?? "",
    vendors: row.vendors.map((v) => ({
      id: v.id,
      vendorPackageId: v.vendorPackageId,
      category: v.category,
      name: v.name,
      vendorName: v.vendorName,
      unitPrice: toNum(v.unitPrice) ?? 0,
      priceUnit: v.priceUnit,
      qty: v.qty,
      minPax: v.minPax,
    })),
  };
}

/**
 * Quantity a plan line goes into a quotation with: per-plate packages follow
 * the CURRENT guest count (never below the package minimum); anything else
 * keeps the saved units (never below the minimum). Shared by the save action's
 * catalogue check and the quotation pre-fill.
 */
export function planLineQty(opt: { priceUnit: string | null | undefined; minPax: number | null | undefined }, savedQty: number | null | undefined, guestCount: number | null | undefined): number {
  const min = opt.minPax && opt.minPax > 0 ? opt.minPax : 1;
  if (opt.priceUnit === "PER_PLATE") return Math.max(guestCount && guestCount > 0 ? Math.floor(guestCount) : 0, min);
  return Math.max(savedQty && savedQty > 0 ? Math.floor(savedQty) : 0, min);
}

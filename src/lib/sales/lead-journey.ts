// ============================================================
// The lead page's 8 steps, pure and unit-tested.
// ------------------------------------------------------------
//   1 Lead Details · 2 Requirements · 3 Vendor Selection · 4 Food Package ·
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
import { BOOKING_ADVANCE_PCT, FROZEN_QUOTE_STATUSES, QUOTE_CATALOG } from "@/lib/sales/quotation-calc";
import { isCateringCategory, isFoodVendorCategory } from "@/schemas/lead-plan.schema";
import type { JourneyAccess, JourneyFlags } from "@/lib/sales/lead-journey.types";

// ---- Steps ----

export const LEAD_JOURNEY_STEPS = [
  { key: "details", label: "Lead Details" },
  { key: "requirements", label: "Requirements" },
  { key: "vendors", label: "Vendor Selection" },
  { key: "menu", label: "Food Package" },
  { key: "quotation", label: "Quotation Creation" },
  { key: "approval", label: "Approval" },
  { key: "payment", label: "Payment" },
  { key: "handover", label: "Handover to Events Team" },
] as const;

export type JourneyStepKey = (typeof LEAD_JOURNEY_STEPS)[number]["key"];

/** Same union WorkflowStepper's `Step.status` takes. */
export type JourneyStepStatus = "complete" | "current" | "upcoming";

export type JourneyStepProgress = "started" | "waiting" | "blocked";

export interface JourneyStep {
  key: JourneyStepKey;
  /** 1-based, for "Step N" and the section anchor id="step-N". */
  number: number;
  label: string;
  status: JourneyStepStatus;
  done: boolean;
  /** One short line for the section header (what is done / what is missing).
   *  Always set by computeLeadJourney, so a header never gains or loses a line on save. */
  note?: string;
  /** A step that is not done but under way: "started" (in progress), "waiting"
   *  (on someone else), "blocked" (needs action). Never set on a done step. */
  progress?: JourneyStepProgress;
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
  /** A PENDING handover past its 24h SLA (the loader computes it). */
  handoverOverdue?: boolean;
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
  plan: {
    vendorsStatus?: string | null;
    menuStatus?: string | null;
    /** Step 3 packages (non-food categories). */
    vendorCount?: number;
    foodPackageId?: string | null;
    /** Hall-only per-hour charge and hours. */
    hallRate?: number | null;
    hallHours?: number | null;
    /** Step 4 food-service vendor packages (+ an older single caterer). */
    foodVendorCount?: number;
  } | null;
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
 * had a LeadPlan: any vendor package line other than catering (Step 3; old
 * quotes predate the food / non-food split, so cakes and live counters still
 * count here), and a food decision (Step 4).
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
    steps.push({ key: "details", done: reachable && owned, note: missing.length ? `Needs ${missing.join(" and ")}` : "Contact and owner set" });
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
      note: missing.length ? `Missing ${missing.join(", ")}` : "Type, date, guests and slot in",
      progress: missing.length > 0 && missing.length < 4 ? "started" : undefined,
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
      steps.push({ key: "vendors", done: false, note: "Not chosen yet", noAccess: !canQuotes });
    }
  }

  // 4 Food Package.
  {
    const s = plan?.menuStatus;
    if (isDecided(s)) {
      steps.push({
        key: "menu",
        done: true,
        note:
          s === "NOT_NEEDED"
            ? [
                plan?.hallRate
                  ? `Hall only · ₹${plan.hallRate.toLocaleString("en-IN")}/hr × ${plan.hallHours ?? 4} h`
                  : "Hall only (per hour)",
                plan?.foodVendorCount ? `${plan.foodVendorCount} food vendor package${plan.foodVendorCount === 1 ? "" : "s"}` : null]
                .filter(Boolean)
                .join(" + ")
            : [
                foodPackageLabel(plan?.foodPackageId),
                plan?.foodVendorCount
                  ? `${plan.foodVendorCount} food vendor package${plan.foodVendorCount === 1 ? "" : "s"}`
                  : null,
              ]
                .filter(Boolean)
                .join(" + ") || "Food chosen",
        noAccess: !canQuotes,
      });
    } else if (legacy.menu && q) {
      steps.push({ key: "menu", done: true, legacy: true, note: `Covered in quotation ${q.quoteNumber}`, noAccess: !canQuotes });
    } else {
      steps.push({ key: "menu", done: false, note: "Not chosen yet", noAccess: !canQuotes });
    }
  }

  // 5 Quotation Creation: submitted or further.
  {
    const done = !!q && QUOTE_DONE_STATUSES.has(q.status);
    const note = !q ? "No quotation yet" : done ? `Quotation ${q.quoteNumber}` : `Draft ${q.quoteNumber} in progress`;
    const progress = !done && q?.status === "DRAFT" ? "started" : undefined;
    steps.push({ key: "quotation", done, note, progress, noAccess: !canQuotes, otherVenue: quoteOtherVenue });
  }

  // 6 Approval: approved and frozen.
  {
    const done = !!q && !!q.approvedAt && FROZEN_QUOTE_STATUSES.has(q.status);
    let note: string;
    let progress: JourneyStepProgress | undefined;
    if (done) note = "Approved";
    else if (q?.status === "PENDING_APPROVAL") {
      note = "Waiting for approval";
      progress = "waiting";
    } else if (q?.status === "DRAFT" && hasText(q.rejectedReason)) {
      // The approver's reason is internal: only show it to viewers who may open this quotation.
      note = canQuotes && !quoteOtherVenue ? `Returned: ${q.rejectedReason!.trim()}` : "Returned for changes";
      progress = "blocked";
    } else if (q?.status === "DRAFT") note = "Not submitted yet";
    else if (!q) note = "After the quotation is submitted";
    else note = "Not approved yet";
    steps.push({ key: "approval", done, note, progress, noAccess: !canQuotes, otherVenue: quoteOtherVenue });
  }

  // 7 Payment: a confirmed booking (advance met, slot locked).
  const confirmed = !!b && BOOKING_CONFIRMED_STATUSES.has(b.status);
  {
    let note: string;
    let progress: JourneyStepProgress | undefined;
    if (confirmed) note = "Booking confirmed";
    else if (b && (b.status === "HOLD" || b.status === "TENTATIVE")) {
      note = "Slot held, advance pending";
      progress = "started";
    } else if (q?.invoiceId && realInvoiceId(q.invoiceId)) {
      note = "Invoice raised, advance pending";
      progress = "started";
    } else note = "No booking yet";
    steps.push({ key: "payment", done: confirmed, note, progress, noAccess: !canBookings, otherVenue: bookingOtherVenue });
  }

  // 8 Handover: the confirmed booking's handover meeting is completed.
  {
    const hs = b?.handoverStatus ?? null;
    const done = confirmed && hs === "COMPLETED";
    let note: string;
    let progress: JourneyStepProgress | undefined;
    if (done) note = "Handover completed";
    else if (!confirmed) note = "After the booking is confirmed";
    else if (b?.handoverOverdue && hs !== "SCHEDULED") {
      note = "Handover overdue (past its 24h deadline)";
      progress = "blocked";
    } else if (hs === "SCHEDULED") {
      note = "Handover scheduled";
      progress = "started";
    } else if (hs === "CANCELLED") note = "Handover cancelled";
    else note = "Handover not scheduled";
    steps.push({ key: "handover", done, note, progress, noAccess: !canBookings, otherVenue: bookingOtherVenue });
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
      if (s.progress && !s.done) out.progress = s.progress;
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
  /** "Notes & details (shown to the customer)" from Step 4. */
  customerNotes: string | null;
  /** Hall-only: per-hour hall charge and hours. */
  hallRate: number | null;
  hallHours: number | null;
  menuSavedAt: string | null;
  menuSavedById: string | null;
  updatedAt: string;
  /** Every saved package row; split by step with stepVendors(). */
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
  customerNotes?: string | null;
  hallRate?: number | null;
  hallHours?: number | null;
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
    customerNotes: row.customerNotes ?? null,
    hallRate: row.hallRate ?? null,
    hallHours: row.hallHours ?? null,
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
 * The plan rows one step owns: food-service categories belong to Step 4
 * (Food Package), everything else to Step 3 (Vendors). Both steps share the
 * LeadPlanVendor table; each save replaces only its own rows.
 */
export function stepVendors<T extends { category: string }>(rows: readonly T[], step: "vendors" | "food"): T[] {
  return rows.filter((r) => isFoodVendorCategory(r.category) === (step === "food"));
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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A lead's event date as "03 May 2027", on India's calendar. The edit form's
 * calendar stores local (IST) midnight, i.e. 18:30 UTC the day before, so a
 * plain date-fns format on the UTC server showed the previous day, and the
 * server and browser disagreed (hydration error). Fixed month names, no Intl,
 * so every runtime prints the same text. null when missing / invalid.
 */
export function formatEventDay(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const [y, m, day] = istDayKey(d).split("-");
  return `${day} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** India's calendar day ("yyyy-mm-dd") of an instant. */
export function istDayKey(d: Date): string {
  return new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The saved plan's vendor estimate for the Step 3 header: Σ unit price ×
 * planLineQty over the chosen packages (unit prices are the save-time
 * snapshot; the quotation re-prices). null when there is no plan, vendors are
 * NOT_NEEDED / undecided, or nothing is chosen, so the header shows nothing.
 */
export function planVendorsEstimate(plan: LeadPlanDTO | null, guestCount: number | null): number | null {
  const rows = plan?.vendorsStatus === "SELECTED" ? stepVendors(plan.vendors, "vendors") : [];
  if (rows.length === 0) return null;
  return rows.reduce((sum, v) => sum + v.unitPrice * planLineQty(v, v.qty, guestCount), 0);
}

// ---- What to do next (the bar under the stepper) ----

export type RequirementKey = "slot" | "eventDate" | "guestCount" | "eventType";

const REQUIREMENT_WORDS: Record<RequirementKey, string> = {
  slot: "slot",
  eventDate: "event date",
  guestCount: "guest count",
  eventType: "event type",
};

/**
 * The first Step 2 field still missing, the inline-fixable ones first
 * (event type is only edited on the full form). null when Step 2 is complete.
 */
export function firstMissingRequirement(lead: JourneyInput["lead"]): RequirementKey | null {
  if (!lead.eventDate) return "eventDate";
  if (!(lead.guestCount != null && lead.guestCount >= 1)) return "guestCount";
  if (!hasText(lead.slot)) return "slot";
  if (!hasText(lead.eventType)) return "eventType";
  return null;
}

export interface NextLeadAction {
  /** The step the action belongs to; null = all done. */
  stepNumber: number | null;
  /** "Next: add the slot". Never carries an amount (venue scope stays trivially safe). */
  label: string;
  /** null = information only (no button), e.g. the viewer can't act or must wait. */
  cta: { text: string; href: string } | null;
  tone: "primary" | "warning" | "destructive" | "success" | "muted";
  /** Step 2 field the CTA should open after jumping to "#step-2". */
  focusField?: RequirementKey;
}

export interface NextLeadActionContext {
  leadId: string;
  access: Pick<
    JourneyAccess,
    | "canEditLead"
    | "canAssignLead"
    | "canReadQuotes"
    | "canSaveChoices"
    | "canCreateQuote"
    | "canApproveQuote"
    | "selfApprovalBlocked"
    | "canUpdateBookings"
  >;
  liveQuote: { id: string; quoteNumber: string; status: string } | null;
  flags: Pick<JourneyFlags, "quoteReturned" | "handoverOverdue" | "quoteOutOfScope" | "bookingOutOfScope">;
  /** JourneyPayment.slotBlock is set (the SlotBlockCard can raise the advance invoice). */
  paymentSlotBlock: boolean;
  /** slotBlock.invoiceId is set: the advance (proforma) invoice exists. Defaults to hasCollectibleInvoice. */
  slotInvoiceRaised?: boolean;
  /** The SlotBlockCard would let the viewer block the slot now (advance met, or the reduced-advance override applies). */
  slotCanBlock?: boolean;
  /** slotBlock.blocked is set: the slot is already blocked. */
  slotBlocked?: boolean;
  /** The live quote is for a venue outside our halls: there is no slot to block. */
  slotOutsideVenue?: boolean;
  canCreatePaymentLink: boolean;
  /** A billed invoice that can still collect money (SENT / PARTIALLY_PAID / OVERDUE). */
  hasCollectibleInvoice: boolean;
  missingRequirement: RequirementKey | null;
  /**
   * Lead.status. A LOST lead is closed: the bar says so instead of pushing the
   * next step (the steps themselves stay viewable). Omitted / any other
   * status (WON included) behaves exactly as before.
   */
  leadStatus?: string | null;
}

/** The closed-state line for a LOST lead: information only, no button. */
export const LOST_LEAD_NEXT_LABEL = "This lead is marked Lost — change its status to reopen it";

/** One line (and at most one button) saying what to do next on this lead. Pure. */
export function nextLeadAction(journey: LeadJourney, ctx: NextLeadActionContext): NextLeadAction {
  const { access, flags, liveQuote: q, leadId } = ctx;
  if (ctx.leadStatus === "LOST") {
    return { stepNumber: null, label: LOST_LEAD_NEXT_LABEL, cta: null, tone: "muted" };
  }
  const step = journey.steps.find((s) => !s.done);
  if (!step) {
    return { stepNumber: null, label: `All ${journey.steps.length} steps done`, cta: null, tone: "success" };
  }
  const n = step.number;
  const info = (label: string, tone: NextLeadAction["tone"] = "muted"): NextLeadAction => ({ stepNumber: n, label, cta: null, tone });
  const act = (label: string, cta: { text: string; href: string } | null, tone: NextLeadAction["tone"] = "primary"): NextLeadAction => ({
    stepNumber: n,
    label,
    cta,
    tone,
  });
  const jump = `#step-${n}`;

  if (step.noAccess) return info(`Next: ${step.label}. You don't have access to this step`);
  if (step.otherVenue) return info(`Next: ${step.label}. Handled at another venue`);

  switch (step.key) {
    case "details": {
      if (step.note?.includes("phone or email")) {
        return act("Next: add a phone or email", access.canEditLead ? { text: "Edit lead", href: `/leads/${leadId}/edit` } : null);
      }
      // The owner picker sits right above the stepper: no button needed.
      return act("Next: assign an owner", null);
    }
    case "requirements": {
      const f = ctx.missingRequirement;
      if (!f) return act("Next: complete the requirements", access.canEditLead ? { text: "Open requirements", href: jump } : null);
      const words = REQUIREMENT_WORDS[f];
      if (f === "eventType") {
        return act(`Next: add the ${words}`, access.canEditLead ? { text: `Add ${words}`, href: `/leads/${leadId}/edit` } : null);
      }
      const a = act(`Next: add the ${words}`, access.canEditLead ? { text: `Add ${words}`, href: jump } : null);
      return access.canEditLead ? { ...a, focusField: f } : a;
    }
    case "vendors":
      return act("Next: choose vendors", access.canSaveChoices ? { text: "Choose vendors", href: jump } : null);
    case "menu":
      return act("Next: choose the food package", access.canSaveChoices ? { text: "Choose food package", href: jump } : null);
    case "quotation":
    case "approval": {
      if (flags.quoteOutOfScope) return info(`Next: ${step.label}. Handled at another venue`);
      if (q && q.status === "DRAFT" && flags.quoteReturned) {
        return act(
          "Quotation returned: fix and resubmit",
          access.canReadQuotes ? { text: `Open ${q.quoteNumber}`, href: `/quotations/${q.id}` } : null,
          "destructive",
        );
      }
      if (step.key === "quotation") {
        if (!q) {
          return act(
            "Next: create the quotation",
            access.canCreateQuote ? { text: "Create quotation", href: `/quotations/new?leadId=${leadId}` } : null,
          );
        }
        return act(
          `Next: finish draft ${q.quoteNumber}`,
          access.canReadQuotes ? { text: "Open draft", href: `/quotations/${q.id}` } : null,
        );
      }
      if (q?.status === "PENDING_APPROVAL") {
        if (access.canApproveQuote && !access.selfApprovalBlocked) {
          return act(`Next: review & approve ${q.quoteNumber}`, { text: "Review & approve", href: jump });
        }
        return info("Waiting for a sales head to approve", "warning");
      }
      return info("Next: get the quotation approved");
    }
    case "payment": {
      if (flags.bookingOutOfScope) return info(`Next: ${step.label}. Handled at another venue`);
      // Same order as the SlotBlockCard: raise the advance invoice, collect it,
      // then block the slot. A paid invoice is no longer "collectible", so the
      // invoice's existence (not its collectibility) decides the first row.
      const invoiceRaised = ctx.slotInvoiceRaised ?? ctx.hasCollectibleInvoice;
      if (ctx.paymentSlotBlock && !invoiceRaised) {
        return act(`Next: raise the ${BOOKING_ADVANCE_PCT}% advance invoice`, { text: "Raise invoice", href: jump });
      }
      if (ctx.paymentSlotBlock && ctx.slotOutsideVenue) {
        if (ctx.hasCollectibleInvoice && ctx.canCreatePaymentLink) {
          return act("Next: collect the advance", { text: "Send payment link", href: jump });
        }
        return info(
          ctx.hasCollectibleInvoice ? "Waiting for the advance" : "Advance invoice settled. Outside venue: no slot to block",
          ctx.hasCollectibleInvoice ? "warning" : undefined,
        );
      }
      if (ctx.paymentSlotBlock && ctx.slotCanBlock && !ctx.slotBlocked) {
        return act("Next: block the slot", { text: "Block slot", href: jump });
      }
      if (ctx.hasCollectibleInvoice && ctx.canCreatePaymentLink) {
        return act("Next: collect the advance", { text: "Send payment link", href: jump });
      }
      return info("Waiting for the advance", "warning");
    }
    case "handover": {
      if (flags.bookingOutOfScope) return info(`Next: ${step.label}. Handled at another venue`);
      if (step.progress === "started") {
        return act("Next: hold the handover meeting", access.canUpdateBookings ? { text: "Open handover", href: jump } : null);
      }
      return act(
        "Next: schedule the handover",
        access.canUpdateBookings ? { text: "Schedule handover", href: jump } : null,
        flags.handoverOverdue ? "destructive" : "primary",
      );
    }
  }
}

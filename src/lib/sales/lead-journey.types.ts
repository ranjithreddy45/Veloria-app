// ============================================================
// Types for the lead page's 8 steps: what loadLeadJourney()
// (lead-journey.server.ts) returns and the step components receive.
// Types only: safe to import from server and client components.
// Every value is plain JSON (dates are ISO strings, money is a number).
// ============================================================

import type { HandoverMeeting } from "@/app/(dashboard)/bookings/[bookingId]/_components/handover-card";
import type { LeadJourney, LeadPlanDTO } from "@/lib/sales/lead-journey";

export type { JourneyStep, JourneyStepKey, JourneyStepStatus, LeadJourney, LeadPlanDTO, LeadPlanVendorDTO } from "@/lib/sales/lead-journey";

/** One quotation on the lead, for the Step 5 list. */
export interface JourneyQuoteRow {
  id: string;
  quoteNumber: string;
  version: number;
  status: string;
  /** Hidden (null) when the quote is at another venue for a CRM. */
  grandTotal: number | null;
  createdAt: string;
  isLive: boolean;
  superseded: boolean;
  /** Same quoteGroupId as the live quote (Good-Better-Best tier). */
  isTierSibling: boolean;
  tierLabel: string | null;
  /** False for a CRM when the quote is at another venue: no link, no amount. */
  inScope: boolean;
}

/** The quotation Steps 5-7 follow (pickLiveQuote). */
export interface JourneyLiveQuote {
  id: string;
  quoteNumber: string;
  version: number;
  status: string;
  /** null when out of the viewer's venue scope. */
  grandTotal: number | null;
  createdAt: string;
  submittedAt: string | null;
  submittedById: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  /** Real invoice id (the "__pending__" placeholder is reported as null). */
  invoiceId: string | null;
  bookingId: string | null;
  slotBlockedAt: string | null;
  venueId: string | null;
  eventDate: string | null;
  timeSlot: string | null;
  quoteGroupId: string | null;
  tierLabel: string | null;
  inScope: boolean;
}

/** Props for the reused SlotBlockCard (quotations/_components/slot-block-card.tsx). */
export interface JourneySlotBlockProps {
  quotationId: string;
  venues: { id: string; name: string }[];
  defaultVenueId: string | null;
  defaultDateISO: string | null;
  defaultPlannerSlot: string | null;
  blocked: { bookingId: string; at: string | null } | null;
  invoiceId: string | null;
  advancePaid: boolean;
  reducedAdvancePaid: boolean;
  mayUseReducedAdvance: boolean;
  /** Outside venue typed on the quote: no slot of ours to block. */
  outsideVenueName?: string | null;
}

/** Shape PendingProofs takes (invoices/[invoiceId]/_components/pending-proofs.tsx). */
export interface JourneyProof {
  id: string;
  amount: number;
  method: string;
  status: string;
  notes: string | null;
  receiptUrl: string | null;
  receiptUploadedAt: string | null;
}

export interface JourneyInstallment {
  id: string;
  label: string;
  amount: number;
  dueDate: string;
  status: string;
  paidAt: string | null;
  order: number;
}

/** One billed invoice (not DRAFT, not CANCELLED) behind the live quote / booking. */
export interface JourneyInvoice {
  id: string;
  invoiceNumber: string;
  status: string;
  totalAmount: number;
  paidAmount: number;
  balanceDue: number;
  /** SENT / PARTIALLY_PAID / OVERDUE: money can still be collected. */
  collectible: boolean;
  installments: JourneyInstallment[];
  /** PENDING payments carrying a receipt (customer-uploaded proofs). */
  pendingProofs: JourneyProof[];
}

export interface JourneyInvoiceSummary {
  /** Sum of billed invoices' totals (0 when nothing is billed). */
  invoiced: number;
  paid: number;
  balanceDue: number;
  invoiceCount: number;
  /** The live quote's grand total: the fallback "total" while nothing is invoiced. */
  quoteTotal: number | null;
}

export interface JourneyBookingView {
  id: string;
  bookingNumber: string;
  status: string;
  confirmedAt: string | null;
  eventStartAt: string | null;
  venueId: string;
}

export interface JourneyPayment {
  /** Show SlotBlockCard: frozen live quote + bookings:create / block-reduced-advance + in scope. */
  slotBlock: JourneySlotBlockProps | null;
  invoices: JourneyInvoice[];
  /** payments:create or payments:link (PaymentLinkDialog). */
  canCreatePaymentLink: boolean;
  /** payments:create (RecordPaymentDialog). Finance/Admin only. */
  canRecordPayment: boolean;
  /** payments:update (PendingProofs canDecide). */
  canDecideProofs: boolean;
}

/** Props for the reused HandoverCard, plus the lead page's extras. */
export interface JourneyHandover {
  bookingId: string;
  handover: HandoverMeeting | null;
  guestConfirmationDueAt: string | null;
  guestConfirmedAt: string | null;
  eventStartAt: string | null;
  /** !bookings:update: hide Schedule / Complete / Reschedule. */
  readOnly: boolean;
  /** EventOperation.opsProvisionedAt is set ("Ops workspace ready"). */
  opsReady: boolean;
  /** PENDING handover past slaDueAt. */
  overdue: boolean;
}

export interface JourneyAccess {
  canEditLead: boolean;
  canAssignLead: boolean;
  canReadQuotes: boolean;
  /** leads:update + quotes:read: may save Steps 3-4. */
  canSaveChoices: boolean;
  canCreateQuote: boolean;
  /** quotes:approve (the rule approveSalesQuotation enforces). */
  canApproveQuote: boolean;
  /** The live quote was submitted by this viewer (only SUPER_ADMIN may approve their own). */
  selfApprovalBlocked: boolean;
  canReadBookings: boolean;
  canUpdateBookings: boolean;
  canReadInvoices: boolean;
}

export interface JourneyFlags {
  /** CRM: the live quote is at another venue. */
  quoteOutOfScope: boolean;
  /** CRM: the live booking is at another venue. */
  bookingOutOfScope: boolean;
  /** A LeadPlan row exists for this lead. */
  hasPlan: boolean;
  /** The live quote is DRAFT with a rejectedReason (returned by an approver). */
  quoteReturned: boolean;
  /** PENDING handover past its 24h SLA. */
  handoverOverdue: boolean;
}

/** Display details for the plan's catering package (Step 4), looked up live. */
export interface JourneyCateringPackage {
  id: string;
  name: string;
  vendorName: string | null;
  customerPrice: number;
  priceUnit: string;
  /** False when the package is no longer active / its vendor is archived. */
  available: boolean;
}

export interface LeadJourneyData {
  journey: LeadJourney;
  access: JourneyAccess;
  flags: JourneyFlags;
  /** The saved Step 3-4 choices; null when none saved or the viewer lacks quotes:read. */
  plan: LeadPlanDTO | null;
  cateringPackage: JourneyCateringPackage | null;
  /** Every quotation on the lead, newest first (empty without quotes:read). */
  quotes: JourneyQuoteRow[];
  liveQuote: JourneyLiveQuote | null;
  /** null when there is none, or the viewer lacks bookings:read, or it is at another venue. */
  booking: JourneyBookingView | null;
  /** null without invoices:read or when out of scope. */
  invoiceSummary: JourneyInvoiceSummary | null;
  /** null without quotes:read or when the live quote is out of scope. */
  payment: JourneyPayment | null;
  /** null unless the booking is CONFIRMED / IN_PROGRESS / COMPLETED and visible. */
  handover: JourneyHandover | null;
}

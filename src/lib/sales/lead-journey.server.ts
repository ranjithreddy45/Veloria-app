import "server-only";

// ============================================================
// loadLeadJourney: everything the lead page's 8 steps need, in one place.
// ------------------------------------------------------------
// Called by the lead page AFTER getLead() succeeded (so leads:read and
// canViewLeadAsync already passed and the lead is not deleted). READ ONLY:
// viewing the page never writes anything.
//
//   Q1 live quote   pickLiveQuote over getLead's salesQuotations
//   Q2 plan         LeadPlan + vendors (new tables)
//   Q3 bookings     by the quotes' bookingIds OR the lead's deal (a cancelled
//                   booking nulls SalesQuotation.bookingId, so the deal path
//                   is the only way back to it)
//   Q4 invoices     only with invoices:read and in venue scope
//
// Permissions follow the screens each step borrows from: quotes:read for
// Steps 3-6, bookings:read for 7-8 details, invoices:read for money, and the
// CRM venue scope (quotes / bookings / invoices stay limited to their venues;
// leads are open). Done/not-done is always computed from the real data; the
// details are withheld (null + flags) when the viewer may not see them.
//
// Not "use server": a plain server module (import "server-only").
// ============================================================

import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { venueScopeFor, venueInScope, quotationInScope, invoiceScopeWhere } from "@/lib/crm-venue/scope";
import { summarizeInvoices } from "@/app/api/guest/receipt/guest-money";
import { isCollectibleInvoice } from "@/lib/finance/issued-invoices";
import { bookingAdvanceMet, reducedAdvanceMet, FROZEN_QUOTE_STATUSES } from "@/lib/sales/quotation-calc";
import {
  BOOKING_CONFIRMED_STATUSES,
  computeLeadJourney,
  pickLiveBooking,
  pickLiveQuote,
  toLeadPlanDTO,
  stepVendors,
} from "@/lib/sales/lead-journey";
import type { HandoverMeeting } from "@/app/(dashboard)/bookings/[bookingId]/_components/handover-card";
import type {
  JourneyCateringPackage,
  JourneyHandover,
  JourneyInvoice,
  JourneyInvoiceSummary,
  JourneyLiveQuote,
  JourneyPayment,
  JourneyQuoteRow,
  JourneySlotBlockProps,
  LeadJourneyData,
} from "@/lib/sales/lead-journey.types";

export type { LeadJourneyData } from "@/lib/sales/lead-journey.types";

type DateLike = string | Date | null | undefined;
type MoneyLike = number | string | { toString(): string } | null | undefined;

/** The fields loadLeadJourney reads from getLead()'s (serialized) lead. */
export interface JourneyLeadSource {
  id: string;
  assignedToId: string | null;
  eventType: string | null;
  eventDate: DateLike;
  guestCount: number | null;
  slot: string | null;
  preferredVenueId: string | null;
  contact: { phone?: string | null; email?: string | null } | null;
  salesQuotations: {
    id: string;
    quoteNumber: string;
    version: number;
    status: string;
    grandTotal: MoneyLike;
    createdAt: DateLike;
    supersededById: string | null;
    approvedAt: DateLike;
    submittedAt: DateLike;
    submittedById: string | null;
    rejectedReason: string | null;
    invoiceId: string | null;
    bookingId: string | null;
    slotBlockedAt: DateLike;
    venueId: string | null;
    /** Outside venue typed on the quote (only when venueId is null). */
    customVenueName?: string | null;
    eventDate: DateLike;
    timeSlot: string | null;
    quoteGroupId: string | null;
    tierLabel: string | null;
  }[];
}

export interface JourneyViewer {
  id?: string | null;
  role?: string | null;
}

const iso = (d: DateLike): string | null => (d ? new Date(d).toISOString() : null);
const money = (v: MoneyLike): number => {
  if (v === null || v === undefined) return 0;
  const n = typeof v === "number" ? v : Number(String(v));
  return Number.isFinite(n) ? n : 0;
};
const realInvoiceId = (id: string | null | undefined): string | null => (id && id !== "__pending__" ? id : null);
const decided = (s: string | null | undefined) => s === "SELECTED" || s === "NOT_NEEDED";
/** A PENDING handover meeting past its 24h SLA. Read only. */
const isHandoverOverdue = (hm: { status: string; slaDueAt: DateLike } | null | undefined): boolean =>
  !!hm && hm.status === "PENDING" && !!hm.slaDueAt && new Date(hm.slaDueAt).getTime() < Date.now();

export async function loadLeadJourney(lead: JourneyLeadSource, user: JourneyViewer): Promise<LeadJourneyData> {
  const role = String(user?.role ?? "");
  const userId = String(user?.id ?? "");
  const isAdmin = role === "SUPER_ADMIN" || role === "ADMIN";
  const can = (p: string) => hasPermission(role, p);

  const canReadQuotes = can("quotes:read");
  const canReadBookings = can("bookings:read");
  const canReadInvoices = can("invoices:read");
  const canUpdateBookings = can("bookings:update");
  const canBlockSlot = isAdmin || can("bookings:create") || can("bookings:block-reduced-advance");

  const scope = await venueScopeFor({ id: userId, role });

  // ---- Q1: the live quote ----
  const quotes = lead.salesQuotations ?? [];
  const live = pickLiveQuote(quotes);
  // Exact check for the live quote (quotationInScope); the list uses the pure
  // venue rule (a venue-less quote on a lead the viewer can open is in scope).
  const liveInScope = live ? await quotationInScope(scope, live.id) : true;
  const rowInScope = (q: { id: string; venueId: string | null }) =>
    live && q.id === live.id ? liveInScope : !scope.scoped || !q.venueId || venueInScope(scope, q.venueId);

  // ---- Q2 + Q3: plan and bookings ----
  const quoteBookingIds = [...new Set(quotes.map((q) => q.bookingId).filter((x): x is string => !!x))];
  const [planRow, bookings] = await Promise.all([
    prisma.leadPlan.findUnique({
      where: { leadId: lead.id },
      include: { vendors: { orderBy: [{ category: "asc" }, { name: "asc" }] } },
    }),
    prisma.booking.findMany({
      where: {
        OR: [
          ...(quoteBookingIds.length ? [{ id: { in: quoteBookingIds } }] : []),
          { deal: { is: { leadId: lead.id } } },
        ],
      },
      select: {
        id: true,
        bookingNumber: true,
        status: true,
        confirmedAt: true,
        guestConfirmationDueAt: true,
        guestConfirmedAt: true,
        eventStartAt: true,
        venueId: true,
        handoverMeeting: {
          select: {
            id: true,
            bookingId: true,
            scheduledAt: true,
            mode: true,
            meetingUrl: true,
            location: true,
            agenda: true,
            status: true,
            slaDueAt: true,
            completedAt: true,
          },
        },
        operation: { select: { status: true, opsProvisionedAt: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const liveBooking = pickLiveBooking(bookings);
  const bookingInScope = liveBooking ? venueInScope(scope, liveBooking.venueId) : true;
  const bookingVisible = !!liveBooking && canReadBookings && bookingInScope;
  const confirmed = !!liveBooking && BOOKING_CONFIRMED_STATUSES.has(liveBooking.status);

  // Old leads: what the live quote's stored inputs already cover (Steps 3-4).
  // Only read when the plan hasn't decided both steps.
  let liveInputs: unknown = null;
  if (live && !(decided(planRow?.vendorsStatus) && decided(planRow?.menuStatus))) {
    const row = await prisma.salesQuotation.findUnique({ where: { id: live.id }, select: { inputsJson: true } });
    liveInputs = row?.inputsJson ?? null;
  }

  const journey = computeLeadJourney({
    lead: {
      phone: lead.contact?.phone ?? null,
      email: lead.contact?.email ?? null,
      assignedToId: lead.assignedToId,
      eventType: lead.eventType,
      eventDate: lead.eventDate ?? null,
      guestCount: lead.guestCount,
      slot: lead.slot,
    },
    plan: planRow
      ? {
          vendorsStatus: planRow.vendorsStatus,
          menuStatus: planRow.menuStatus,
          vendorCount: stepVendors(planRow.vendors, "vendors").length,
          foodPackageId: planRow.foodPackageId,
          hallRate: planRow.hallRate,
          hallHours: planRow.hallHours,
          foodVendorCount:
            stepVendors(planRow.vendors, "food").length ||
            (planRow.cateringPackageId ? 1 : 0),
        }
      : null,
    liveQuote: live
      ? {
          id: live.id,
          quoteNumber: live.quoteNumber,
          status: live.status,
          createdAt: live.createdAt ?? new Date(0),
          supersededById: live.supersededById,
          approvedAt: live.approvedAt ?? null,
          rejectedReason: live.rejectedReason,
          invoiceId: live.invoiceId,
          bookingId: live.bookingId,
          quoteGroupId: live.quoteGroupId,
          tierLabel: live.tierLabel,
          inputsJson: liveInputs,
        }
      : null,
    booking: liveBooking
      ? {
          id: liveBooking.id,
          status: liveBooking.status,
          handoverStatus: liveBooking.handoverMeeting?.status ?? null,
          handoverOverdue: isHandoverOverdue(liveBooking.handoverMeeting),
        }
      : null,
    access: { quotes: canReadQuotes, bookings: canReadBookings, quoteInScope: liveInScope, bookingInScope },
  });

  // ---- Plan details (quotes:read) ----
  const plan = planRow && canReadQuotes ? toLeadPlanDTO(planRow) : null;
  let cateringPackage: JourneyCateringPackage | null = null;
  if (plan?.cateringPackageId) {
    const pkg = await prisma.vendorPackage.findUnique({
      where: { id: plan.cateringPackageId },
      select: {
        id: true,
        name: true,
        price: true,
        customerPrice: true,
        priceUnit: true,
        status: true,
        vendor: { select: { name: true, isArchived: true } },
      },
    });
    if (pkg) {
      cateringPackage = {
        id: pkg.id,
        name: pkg.name,
        vendorName: pkg.vendor?.name ?? null,
        customerPrice: money(pkg.customerPrice ?? pkg.price),
        priceUnit: String(pkg.priceUnit),
        available: pkg.status === "ACTIVE" && !pkg.vendor?.isArchived,
      };
    }
  }

  // ---- Quote list + live quote (quotes:read) ----
  const quoteRows: JourneyQuoteRow[] = canReadQuotes
    ? quotes.map((q) => {
        const inScope = rowInScope(q);
        return {
          id: q.id,
          quoteNumber: q.quoteNumber,
          version: q.version,
          status: q.status,
          grandTotal: inScope ? money(q.grandTotal) : null,
          createdAt: iso(q.createdAt) ?? "",
          isLive: !!live && q.id === live.id,
          superseded: !!q.supersededById,
          isTierSibling: !!live && !!live.quoteGroupId && q.id !== live.id && !q.supersededById && q.quoteGroupId === live.quoteGroupId,
          tierLabel: q.tierLabel,
          inScope,
        };
      })
    : [];

  const liveQuote: JourneyLiveQuote | null =
    live && canReadQuotes
      ? {
          id: live.id,
          quoteNumber: live.quoteNumber,
          version: live.version,
          status: live.status,
          grandTotal: liveInScope ? money(live.grandTotal) : null,
          createdAt: iso(live.createdAt) ?? "",
          submittedAt: iso(live.submittedAt),
          submittedById: live.submittedById,
          approvedAt: iso(live.approvedAt),
          rejectedReason: live.rejectedReason,
          invoiceId: realInvoiceId(live.invoiceId),
          bookingId: live.bookingId,
          slotBlockedAt: iso(live.slotBlockedAt),
          venueId: live.venueId,
          eventDate: iso(live.eventDate),
          timeSlot: live.timeSlot,
          quoteGroupId: live.quoteGroupId,
          tierLabel: live.tierLabel,
          inScope: liveInScope,
        }
      : null;

  // ---- Q4: invoices (invoices:read, in scope) ----
  let invoices: JourneyInvoice[] = [];
  let invoiceSummary: JourneyInvoiceSummary | null = null;
  const liveInvoiceId = live && liveInScope ? realInvoiceId(live.invoiceId) : null;
  const invoiceOr = [
    ...(liveInvoiceId ? [{ id: liveInvoiceId }] : []),
    ...(live && liveInScope ? [{ salesQuotationId: live.id }] : []),
    ...(liveBooking && bookingInScope ? [{ bookingId: liveBooking.id }] : []),
  ];
  if (canReadInvoices && invoiceOr.length) {
    const scopeWhere = await invoiceScopeWhere(scope);
    const rows = await prisma.invoice.findMany({
      where: { AND: [{ OR: invoiceOr }, { status: { notIn: ["DRAFT", "CANCELLED"] } }, scopeWhere] },
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        totalAmount: true,
        paidAmount: true,
        balanceDue: true,
        installments: {
          select: { id: true, label: true, amount: true, dueDate: true, status: true, paidAt: true, order: true },
          orderBy: { order: "asc" },
        },
        payments: {
          where: { status: "PENDING", receiptUrl: { not: null } },
          select: { id: true, amount: true, method: true, status: true, notes: true, receiptUrl: true, receiptUploadedAt: true },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "asc" },
    });
    invoices = rows.map((r) => ({
      id: r.id,
      invoiceNumber: r.invoiceNumber,
      status: r.status,
      totalAmount: money(r.totalAmount),
      paidAmount: money(r.paidAmount),
      balanceDue: money(r.balanceDue),
      collectible: isCollectibleInvoice(r.status),
      installments: r.installments.map((i) => ({
        id: i.id,
        label: i.label,
        amount: money(i.amount),
        dueDate: iso(i.dueDate) ?? "",
        status: i.status,
        paidAt: iso(i.paidAt),
        order: i.order,
      })),
      pendingProofs: r.payments.map((p) => ({
        id: p.id,
        amount: money(p.amount),
        method: String(p.method),
        status: String(p.status),
        notes: p.notes,
        receiptUrl: p.receiptUrl,
        receiptUploadedAt: iso(p.receiptUploadedAt),
      })),
    }));
    const s = summarizeInvoices(rows);
    invoiceSummary = {
      invoiced: s.invoiced,
      paid: s.paid,
      balanceDue: s.balanceDue,
      invoiceCount: s.invoiceCount,
      quoteTotal: live && liveInScope ? money(live.grandTotal) : null,
    };
  }

  // ---- Step 7: payment (slot card exactly as quotations/[id]/page.tsx) ----
  let payment: JourneyPayment | null = null;
  if (canReadQuotes && (!live || liveInScope)) {
    let slotBlock: JourneySlotBlockProps | null = null;
    if (live && FROZEN_QUOTE_STATUSES.has(live.status) && canBlockSlot) {
      let advancePaid = false;
      let reducedAdvancePaid = false;
      let invoiceCancelled = false;
      const qInv = realInvoiceId(live.invoiceId);
      const [inv, venues] = await Promise.all([
        qInv
          ? prisma.invoice.findUnique({ where: { id: qInv }, select: { paidAmount: true, totalAmount: true, status: true } })
          : Promise.resolve(null),
        prisma.venue.findMany({
          where: { isActive: true, ...(scope.scoped ? { id: { in: scope.venueIds } } : {}) },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
      ]);
      if (qInv) {
        invoiceCancelled = !inv || inv.status === "CANCELLED";
        if (inv && !invoiceCancelled) {
          advancePaid = bookingAdvanceMet(Number(inv.paidAmount), Number(inv.totalAmount));
          reducedAdvancePaid = reducedAdvanceMet(Number(inv.paidAmount), Number(inv.totalAmount));
        }
      }
      slotBlock = {
        quotationId: live.id,
        venues,
        defaultVenueId: live.venueId ?? null,
        defaultDateISO: iso(live.eventDate),
        defaultPlannerSlot: live.timeSlot ?? null,
        blocked: live.bookingId ? { bookingId: live.bookingId, at: iso(live.slotBlockedAt) } : null,
        invoiceId: invoiceCancelled ? null : realInvoiceId(live.invoiceId),
        advancePaid,
        reducedAdvancePaid,
        mayUseReducedAdvance: can("bookings:block-reduced-advance"),
        outsideVenueName: !live.venueId ? live.customVenueName?.trim() || null : null,
      };
    }
    payment = {
      slotBlock,
      invoices,
      canCreatePaymentLink: can("payments:create") || can("payments:link"),
      canRecordPayment: can("payments:create"),
      canDecideProofs: can("payments:update"),
    };
  }

  // ---- Step 8: handover (bookings:read, in scope, confirmed) ----
  let handover: JourneyHandover | null = null;
  const hm = liveBooking?.handoverMeeting ?? null;
  const handoverOverdue = isHandoverOverdue(hm);
  if (liveBooking && bookingVisible && confirmed) {
    handover = {
      bookingId: liveBooking.id,
      handover: hm
        ? ({
            id: hm.id,
            bookingId: hm.bookingId,
            scheduledAt: iso(hm.scheduledAt),
            mode: hm.mode,
            meetingUrl: hm.meetingUrl,
            location: hm.location,
            agenda: hm.agenda,
            status: hm.status,
            slaDueAt: iso(hm.slaDueAt),
            completedAt: iso(hm.completedAt),
          } as HandoverMeeting)
        : null,
      guestConfirmationDueAt: iso(liveBooking.guestConfirmationDueAt),
      guestConfirmedAt: iso(liveBooking.guestConfirmedAt),
      eventStartAt: iso(liveBooking.eventStartAt),
      readOnly: !canUpdateBookings,
      opsReady: !!liveBooking.operation?.opsProvisionedAt,
      overdue: handoverOverdue,
    };
  }

  return {
    journey,
    access: {
      canEditLead: can("leads:update"),
      canAssignLead: can("leads:assign"),
      canReadQuotes,
      canSaveChoices: can("leads:update") && canReadQuotes,
      canCreateQuote: can("quotes:create"),
      canApproveQuote: can("quotes:approve"),
      selfApprovalBlocked: !!live && !!userId && live.submittedById === userId && role !== "SUPER_ADMIN",
      canReadBookings,
      canUpdateBookings,
      canReadInvoices,
    },
    flags: {
      quoteOutOfScope: !!live && !liveInScope,
      bookingOutOfScope: !!liveBooking && !bookingInScope,
      hasPlan: !!planRow,
      quoteReturned: !!live && live.status === "DRAFT" && !!live.rejectedReason?.trim(),
      handoverOverdue,
    },
    plan,
    cateringPackage,
    quotes: quoteRows,
    liveQuote,
    booking: bookingVisible && liveBooking
      ? {
          id: liveBooking.id,
          bookingNumber: liveBooking.bookingNumber,
          status: liveBooking.status,
          confirmedAt: iso(liveBooking.confirmedAt),
          eventStartAt: iso(liveBooking.eventStartAt),
          venueId: liveBooking.venueId,
        }
      : null,
    invoiceSummary,
    payment,
    handover,
  };
}

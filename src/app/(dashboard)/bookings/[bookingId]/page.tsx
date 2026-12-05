import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import { BookingTerms } from "@/components/legal/booking-terms";
import { format, formatDistanceToNow, isPast } from "date-fns";
import {
  PencilIcon,
  CalendarIcon,
  MapPinIcon,
  UsersIcon,
  ClockIcon,
  UserIcon,
  MailIcon,
  PhoneIcon,
  IndianRupeeIcon,
  ExternalLinkIcon,
  FileTextIcon,
  ListChecksIcon,
  PlayCircleIcon,
  LayoutDashboardIcon,
  ClipboardListIcon,
  CalendarClockIcon,
  CalendarCheckIcon,
} from "lucide-react";

import { getBooking } from "@/actions/booking.actions";
import { bookingBalance, isCollectibleInvoice, isIssuedInvoice } from "@/lib/finance/issued-invoices";
import { invoicePresentation } from "@/lib/finance/invoice-presentation";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/layout/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import {
  BOOKING_STATUS_COLORS,
  TIME_SLOT_LABELS,
  INVOICE_STATUS_COLORS,
  TASK_PRIORITY_COLORS,
} from "@/lib/constants";
import { CommunicationTimeline } from "@/components/shared/communication-timeline";
import { BookingActions } from "./_components/booking-actions";
import { BookingOpsLinks } from "./_components/booking-ops-links";
import { BookingReadinessCard } from "./_components/booking-readiness-card";
import { ServiceConfirmationCard } from "./_components/service-confirmation-card";
import { getBookingServices } from "@/actions/booking-services.actions";
import { EventPipelineTracker, type PipelineStage } from "./_components/event-pipeline-tracker";
import { SignaturePanel } from "./_components/signature-panel";
import { VendorWorkOrdersCard } from "./_components/vendor-work-orders-card";
import { getWorkOrders } from "@/actions/work-order.actions";
import { getVendors } from "@/actions/vendor.actions";
import { getHandoverMeeting } from "@/actions/handover.actions";
import { HandoverCard, type HandoverMeeting } from "./_components/handover-card";
import { BookingPhotos } from "./_components/booking-photos";
import { GuestFeedbackCard } from "./_components/guest-feedback-card";
import { getGalleryItems } from "@/actions/gallery.actions";
import { getBookingSplitTargets } from "@/actions/payment-split.actions";
import { SplitPaymentsPanel } from "@/components/payments/split-payments-panel";
import { ConciergePanel } from "@/components/customer-app/concierge-panel";
import { CollaboratorsPanel } from "@/components/customer-app/collaborators-panel";
import { ConsentPanel } from "@/components/customer-app/consent-panel";
import { getBookingCollaboratorsForTeam } from "@/actions/guest-collaborators.actions";
import { hasPermission } from "@/lib/permissions";
import { formatINR, cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Booking Details" };

// ============================================================
// Presentation helpers — visual only, no data/behaviour changes.
// ============================================================

/** SCREAMING_SNAKE → Title Case (WEDDING_RECEPTION → Wedding Reception). */
function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** A labelled band so the page reads as distinct sections, not one long column. */
function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="space-y-0.5">
        <h2 className="text-copy font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </h2>
        {description && (
          <p className="text-body text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

/** One cell of the summary fact strip under the page header. */
function Fact({
  label,
  value,
  sub,
  numeric,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
  numeric?: boolean;
}) {
  return (
    <div className="bg-card p-4">
      <p className="text-meta font-medium uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "mt-1 truncate text-copy font-semibold tracking-[-0.01em] text-foreground",
          numeric && "numeric"
        )}
      >
        {value}
      </p>
      {sub && (
        <p className="mt-0.5 truncate text-detail text-muted-foreground">{sub}</p>
      )}
    </div>
  );
}

// ============================================================
// Booking Detail Page
// ============================================================

interface BookingDetailPageProps {
  params: Promise<{ bookingId: string }>;
}

export default async function BookingDetailPage({
  params,
}: BookingDetailPageProps) {
  const { bookingId } = await params;
  const [result, session] = await Promise.all([getBooking(bookingId), auth()]);
  const isSuperAdmin =
    (session?.user as { role?: string } | undefined)?.role === "SUPER_ADMIN";

  if (!result.success || !result.data) {
    notFound();
  }

  const booking = result.data;

  const holdExpired =
    booking.holdExpiresAt && isPast(new Date(booking.holdExpiresAt));

  // Event-ops handoff: once a booking is confirmed, ops staff can spin up the
  // day-of documents straight from here. Look up any that already exist so we
  // offer "View" instead of creating duplicates.
  const opsReady = ["CONFIRMED", "IN_PROGRESS", "COMPLETED"].includes(
    booking.status
  );
  const [existingBeo, existingKitchen, existingContract] = opsReady
    ? await Promise.all([
        prisma.beo.findFirst({
          where: { bookingId: booking.id },
          select: { id: true, status: true },
          orderBy: { createdAt: "desc" },
        }),
        prisma.kitchenPlan.findFirst({
          where: { bookingId: booking.id },
          select: { id: true },
          orderBy: { createdAt: "desc" },
        }),
        prisma.contract.findFirst({
          where: { bookingId: booking.id },
          select: { id: true },
          orderBy: { createdAt: "desc" },
        }),
      ])
    : [null, null, null];

  // CR-002: derive the 6-stage event lifecycle from existing data (no new
  // source of truth). Stages 4–6 light up as CR-006/007 modules ship.
  const operation = await prisma.eventOperation.findUnique({
    where: { bookingId: booking.id },
    select: { status: true, vendorAssignments: { select: { status: true } } },
  });

  // CR-004: Service confirmation (Stage 2) — selections + 24h SLA.
  const servicesResult = await getBookingServices(booking.id);
  const servicesData = servicesResult.success ? servicesResult.data : null;

  // CR-005: Vendor work orders (Stage 3) + active-vendor list for the picker.
  // Also: event/readiness photos + any existing guest-feedback review.
  const [workOrdersResult, vendorsResult, handoverMeeting, galleryResult, existingReview] =
    await Promise.all([
      getWorkOrders(booking.id),
      getVendors({ status: "ACTIVE", limit: 200 }),
      getHandoverMeeting(booking.id),
      getGalleryItems({ bookingId: booking.id, limit: 200 }),
      prisma.review.findFirst({
        where: { bookingId: booking.id },
        select: { id: true, rating: true, title: true, content: true },
      }),
    ]);
  const galleryItems = galleryResult.success ? galleryResult.data.data : [];
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  const canEditBooking =
    booking.status !== "CANCELLED" &&
    booking.status !== "COMPLETED" &&
    hasPermission(role, "bookings:update");
  const canUploadPhotos = hasPermission(role, "gallery:create");
  const canModerate = hasPermission(role, "reviews:moderate");
  // Split payments: open invoices on this booking + their split links (staff
  // with payments:read see the list; payments:create can mint/cancel links).
  const canReadPayments = hasPermission(role, "payments:read");
  const canSplitPayments = hasPermission(role, "payments:create");
  // Family members and planners the customer invited from the app (null without access).
  const collaborators = await getBookingCollaboratorsForTeam(booking.id);
  const splitTargets = canReadPayments ? await getBookingSplitTargets(booking.id) : [];
  const workOrders = workOrdersResult.success ? workOrdersResult.data : [];
  const vendorOptions = vendorsResult.success
    ? vendorsResult.data.data.map((v) => ({ id: v.id, name: v.name }))
    : [];
  const isConfirmed = ["CONFIRMED", "IN_PROGRESS", "COMPLETED"].includes(booking.status);
  const beoStatus = existingBeo?.status ?? null;
  const va = operation?.vendorAssignments ?? [];
  const vendorsConfirmed = va.length > 0 && va.every((v) => v.status === "CONFIRMED");
  const pipelineStages: PipelineStage[] = [
    {
      name: "Booking confirmed",
      status: isConfirmed ? "COMPLETED" : ["HOLD", "TENTATIVE"].includes(booking.status) ? "IN_PROGRESS" : "PENDING",
      who: "Sales",
      detail: "Payment / contract confirmed and the slot is locked.",
    },
    {
      name: "Services confirmed",
      status: beoStatus === "LOCKED" ? "COMPLETED" : beoStatus === "PUBLISHED" ? "IN_PROGRESS" : "PENDING",
      who: "Event coordinator",
      detail: "Menu, décor and all services finalised on the function sheet (BEO).",
    },
    {
      name: "Vendor notification",
      status: vendorsConfirmed ? "COMPLETED" : va.length > 0 ? "IN_PROGRESS" : "PENDING",
      who: "Operations",
      detail: va.length
        ? `${va.filter((v) => v.status === "CONFIRMED").length}/${va.length} vendors confirmed.`
        : "Vendors not yet assigned / notified.",
    },
    { name: "Property readiness", status: "PENDING", who: "Property manager", detail: "T-2 day property checklist (rolling out)." },
    { name: "Vendor readiness", status: "PENDING", who: "Operations", detail: "Day-before vendor confirmation (rolling out)." },
    { name: "Guest event readiness", status: "PENDING", who: "Event coordinator", detail: "Guest pre-event brief sent (rolling out)." },
  ];

  return (
    <div className="space-y-6">
      {/* Header — event identity, status and the primary actions */}
      <PageHeader
        icon={CalendarCheckIcon}
        accent="blue"
        title={booking.eventName}
        eyebrow={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Booking</span>
            <span className="h-3 w-px bg-border" />
            <span className="numeric text-foreground/80">
              {booking.bookingNumber}
            </span>
            <span className="h-3 w-px bg-border" />
            <span className="text-foreground/80">
              {titleCase(booking.eventType)}
            </span>
          </div>
        }
        description={`${format(new Date(booking.date), "EEEE, d MMMM yyyy")} · ${
          TIME_SLOT_LABELS[booking.timeSlot] || booking.timeSlot
        } · ${booking.venue.name}`}
      >
        <StatusBadge status={booking.status} colorMap={BOOKING_STATUS_COLORS} />
        {/* updateBooking refuses cancelled and completed bookings, and needs bookings:update. */}
        {canEditBooking && (
          <Button variant="outline" asChild>
            <Link href={`/bookings/${booking.id}/edit`}>
              <PencilIcon className="mr-2 size-4" />
              Edit
            </Link>
          </Button>
        )}
        <BookingActions
          bookingId={booking.id}
          currentStatus={booking.status}
          canOverride={isSuperAdmin}
          holdExpiresAt={booking.holdExpiresAt ? new Date(booking.holdExpiresAt).toISOString() : null}
        />
      </PageHeader>

      {/* Summary fact strip — the five things ops always need at a glance */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border bg-border/60 shadow-card sm:grid-cols-3 lg:grid-cols-5">
        <Fact
          label="Date"
          numeric
          value={format(new Date(booking.date), "d MMM yyyy")}
          sub={format(new Date(booking.date), "EEEE")}
        />
        <Fact
          label="Time slot"
          value={TIME_SLOT_LABELS[booking.timeSlot] || booking.timeSlot}
        />
        <Fact
          label="Venue"
          value={booking.venue.name}
          sub={booking.hallBooked ?? undefined}
        />
        <Fact label="Guests" numeric value={booking.guestCount} sub="expected" />
        <Fact
          label="Total value"
          numeric
          value={formatINR(booking.totalAmount)}
          sub="contracted"
        />
      </div>

      {/* Hold Warning */}
      {booking.status === "HOLD" && booking.holdExpiresAt && (
        <div
          className={cn(
            "flex items-center gap-3 rounded-2xl border p-4 shadow-card",
            holdExpired
              ? "border-destructive/20 bg-destructive/10"
              : "border-warning/20 bg-warning/10"
          )}
        >
          <ClockIcon
            className={cn(
              "size-5 shrink-0",
              holdExpired ? "text-destructive" : "text-warning"
            )}
          />
          <div>
            <p
              className={cn(
                "text-sm font-semibold",
                holdExpired ? "text-destructive" : "text-warning"
              )}
            >
              {holdExpired ? "Hold has expired" : "Booking is on hold"}
            </p>
            <p
              className={cn(
                "text-body",
                holdExpired ? "text-destructive" : "text-warning"
              )}
            >
              {holdExpired
                ? `Expired ${formatDistanceToNow(new Date(booking.holdExpiresAt), { addSuffix: true })}`
                : `Expires ${formatDistanceToNow(new Date(booking.holdExpiresAt), { addSuffix: true })}`}
            </p>
          </div>
        </div>
      )}

      {/* CR-002: 6-stage event lifecycle pipeline + health % */}
      <Section
        title="Event lifecycle"
        description="Where this event stands across the six hand-off stages, from confirmation to guest readiness."
      >
        <EventPipelineTracker stages={pipelineStages} />
      </Section>

      <Section
        title="Money & readiness"
        description="Collection progress against invoices, plus the pre-event checklist."
      >
        <div className="space-y-4">
      {/* CR-003: Stage 1 payment summary (Total invoiced / Collected / Pending) */}
      {booking.invoices.some((i) => isIssuedInvoice(i.status)) &&
        (() => {
          // Finance's shared rules: invoiced counts billed invoices (not drafts or cancelled ones),
          // pending counts only invoices still owed, and collected is what was actually paid
          // (a refund reduces paidAmount). The customer app uses the same rules.
          const issuedInvoices = booking.invoices.filter((i) => isIssuedInvoice(i.status));
          const totalInvoiced = issuedInvoices.reduce((s, i) => s + Number(i.totalAmount), 0);
          const pending = bookingBalance(
            issuedInvoices.map((i) => ({ status: i.status, balanceDue: Number(i.balanceDue) }))
          ).balanceDue;
          const collected = issuedInvoices.reduce((s, i) => s + Number(i.paidAmount), 0);
          const pct = totalInvoiced > 0 ? Math.round((collected / totalInvoiced) * 100) : 0;
          const dueDates = issuedInvoices
            .filter((i) => isCollectibleInvoice(i.status) && Number(i.balanceDue) > 0 && i.dueDate)
            .map((i) => new Date(i.dueDate as unknown as string).getTime())
            .sort((a, b) => a - b);
          const nextDue = dueDates.length ? new Date(dueDates[0]) : null;
          return (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <IndianRupeeIcon className="size-4 text-success" /> Payment summary
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  <div>
                    <p className="text-meta font-medium uppercase tracking-[0.08em] text-muted-foreground">Total invoiced</p>
                    <p className="numeric mt-1 text-lg font-semibold">{formatINR(totalInvoiced)}</p>
                  </div>
                  <div>
                    <p className="text-meta font-medium uppercase tracking-[0.08em] text-muted-foreground">Collected</p>
                    <p className="numeric mt-1 text-lg font-semibold text-success">{formatINR(collected)}</p>
                  </div>
                  <div>
                    <p className="text-meta font-medium uppercase tracking-[0.08em] text-muted-foreground">Pending</p>
                    <p className={cn("numeric mt-1 text-lg font-semibold", pending > 0 ? "text-warning" : "text-muted-foreground")}>{formatINR(pending)}</p>
                  </div>
                </div>
                <div className="mt-3">
                  <div className="flex items-center justify-between text-detail text-muted-foreground">
                    <span className="tabular-nums">{pct}% collected</span>
                    {nextDue && pending > 0 && <span>Next due {format(nextDue, "d MMM yyyy")}</span>}
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        pending <= 0
                          ? "bg-success"
                          : "bg-primary"
                      )}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {/* Goal-gradient framing: show the small remaining gap */}
                  {pending <= 0 ? (
                    <p className="mt-1.5 text-detail font-medium text-success">Fully paid 🎉</p>
                  ) : pct >= 80 ? (
                    <p className="mt-1.5 text-detail font-medium text-warning">
                      Almost there —{" "}
                      <span className="tabular-nums text-success">
                        {"₹" + Math.round(pending).toLocaleString("en-IN")}
                      </span>{" "}
                      to go
                    </p>
                  ) : (
                    <p className="mt-1.5 text-detail text-muted-foreground">
                      <span className="font-semibold tabular-nums text-foreground">
                        {"₹" + Math.round(pending).toLocaleString("en-IN")}
                      </span>{" "}
                      away from fully paid
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })()}

      {/* ============================================================
          Split payments — several payers, one amount due. One panel per open
          invoice; the outstanding figure is invoice.balanceDue, already net of
          paid splits (they record normal Payments).
          ============================================================ */}
      {splitTargets.length > 0 && (
        <div className="space-y-3">
          {splitTargets.map((t) => (
            <SplitPaymentsPanel
              key={t.invoiceId}
              target={t}
              canCreate={canSplitPayments}
              requesterName={`${booking.contact.firstName} (via Veloria Grand)`}
              variant="staff"
              className="shadow-card"
            />
          ))}
        </div>
      )}

      {/* Readiness checklist (poka-yoke) — informational, never blocking */}
      <BookingReadinessCard
        beoStatus={existingBeo?.status ?? null}
        hasInvoices={booking.invoices.length > 0}
        hasBalanceDue={booking.invoices.some(
          (inv) => isCollectibleInvoice(inv.status) && Number(inv.balanceDue) > 0
        )}
        guestCount={booking.guestCount}
        eventDate={booking.date}
      />
        </div>
      </Section>

      <Section
        title="Services, vendors & hand-off"
        description="What the client has signed off, who is delivering it, and the Sales → Ops handover."
      >
        <div className="space-y-4">
      {/* CR-004: Service confirmation (Stage 2) — décor, photo/video, add-ons + 24h SLA */}
      {servicesData && (
        <ServiceConfirmationCard bookingId={booking.id} data={servicesData} />
      )}

      {/* CR-005: Vendor notification & work orders (Stage 3) */}
      <VendorWorkOrdersCard
        bookingId={booking.id}
        workOrders={workOrders}
        vendors={vendorOptions}
      />

      {/* Sales → Ops handover meeting (24h SLA) + guest confirmation (48h TAT) */}
      <HandoverCard
        bookingId={booking.id}
        handover={(handoverMeeting as HandoverMeeting | null) ?? null}
        guestConfirmationDueAt={
          booking.guestConfirmationDueAt
            ? new Date(booking.guestConfirmationDueAt).toISOString()
            : null
        }
        guestConfirmedAt={
          booking.guestConfirmedAt
            ? new Date(booking.guestConfirmedAt).toISOString()
            : null
        }
        eventStartAt={
          booking.eventStartAt
            ? new Date(booking.eventStartAt).toISOString()
            : null
        }
      />

        </div>
      </Section>

      <Section
        title="Record & feedback"
        description="Photos captured before, during and after the event, plus the client's verdict."
      >
        <div className="space-y-4">
      {/* Event / readiness photos (pre / post / during) */}
      <BookingPhotos
        bookingId={booking.id}
        items={galleryItems}
        canUploadPhotos={canUploadPhotos}
      />

      {/* Staff-entered guest feedback + rating */}
      <GuestFeedbackCard
        bookingId={booking.id}
        review={existingReview}
        canModerate={canModerate}
      />
        </div>
      </Section>

      {/* Quick Access Links */}
      <Section
        title="Workspaces"
        description="Jump into the day-of tooling and downstream documents for this event."
      >
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link href={`/bookings/${booking.id}/execution`}>
            <PlayCircleIcon className="mr-1.5 size-4" />
            Execution Plan
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href={`/bookings/${booking.id}/control`}>
            <LayoutDashboardIcon className="mr-1.5 size-4" />
            Live Control
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href={`/bookings/${booking.id}/operations`}>
            <ClipboardListIcon className="mr-1.5 size-4" />
            Operations
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href={`/bookings/${booking.id}/day-of`}>
            <CalendarClockIcon className="mr-1.5 size-4" />
            Day Of Timeline
          </Link>
        </Button>
        {opsReady && (
          <BookingOpsLinks
            bookingId={booking.id}
            covers={booking.guestCount}
            beoId={existingBeo?.id ?? null}
            kitchenPlanId={existingKitchen?.id ?? null}
            contractId={existingContract?.id ?? null}
          />
        )}
      </div>
      </Section>

      {/* Tabs */}
      <Tabs defaultValue="details">
        {/* TabsList is `inline-flex w-fit` with nowrap triggers — four of them
            measure ~420px and pushed the whole page sideways at 375px. Full
            width + a contained scroll keeps the overflow inside the strip. */}
        <TabsList className="w-full justify-start overflow-x-auto [scrollbar-width:none] sm:w-fit [&::-webkit-scrollbar]:hidden">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="invoices">
            Invoices ({booking.invoices.length})
          </TabsTrigger>
          <TabsTrigger value="tasks">
            Tasks ({booking.tasks.length})
          </TabsTrigger>
          <TabsTrigger value="communications">
            Communications
          </TabsTrigger>
          <TabsTrigger value="customer-app">Customer app</TabsTrigger>
        </TabsList>

        {/* Details Tab */}
        <TabsContent value="details" className="mt-6 space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            {/* Event Details Card */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Event Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-3">
                  <CalendarIcon className="text-muted-foreground size-4 shrink-0" />
                  <div>
                    <p className="text-muted-foreground text-xs">Date</p>
                    <p className="text-sm font-medium">
                      {format(new Date(booking.date), "EEEE, dd MMMM yyyy")}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <ClockIcon className="text-muted-foreground size-4 shrink-0" />
                  <div>
                    <p className="text-muted-foreground text-xs">Time Slot</p>
                    <p className="text-sm font-medium">
                      {TIME_SLOT_LABELS[booking.timeSlot] || booking.timeSlot}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <UsersIcon className="text-muted-foreground size-4 shrink-0" />
                  <div>
                    <p className="text-muted-foreground text-xs">Guest Count</p>
                    <p className="text-sm font-medium"><span className="numeric">{booking.guestCount}</span> guests</p>
                  </div>
                </div>
                {(booking.startTime || booking.endTime) && (
                  <div className="flex items-center gap-3">
                    <ClockIcon className="text-muted-foreground size-4 shrink-0" />
                    <div>
                      <p className="text-muted-foreground text-xs">Event Window</p>
                      <p className="text-sm font-medium">
                        {booking.startTime
                          ? format(new Date(booking.startTime), "dd MMM, h:mm a")
                          : "—"}
                        {" – "}
                        {booking.endTime
                          ? format(new Date(booking.endTime), "h:mm a")
                          : "—"}
                      </p>
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-3">
                  <IndianRupeeIcon className="text-muted-foreground size-4 shrink-0" />
                  <div>
                    <p className="text-muted-foreground text-xs">Total Amount</p>
                    <p className="numeric text-sm font-semibold">
                      {formatINR(booking.totalAmount)}
                    </p>
                  </div>
                </div>

                {/* Commercials breakdown (mirrors Zoho Bookings) */}
                {(booking.perPlatePrice != null ||
                  booking.hallRental != null ||
                  booking.decorCharges != null ||
                  booking.otherServices != null) && (
                  <>
                    <Separator />
                    <div>
                      <p className="text-muted-foreground text-xs mb-2">
                        Commercials
                      </p>
                      <dl className="space-y-1.5 text-sm">
                        {booking.perPlatePrice != null && (
                          <div className="flex items-center justify-between">
                            <dt className="text-muted-foreground">
                              Per Plate Price
                            </dt>
                            <dd className="numeric font-medium">
                              {formatINR(booking.perPlatePrice)}
                            </dd>
                          </div>
                        )}
                        {booking.hallRental != null && (
                          <div className="flex items-center justify-between">
                            <dt className="text-muted-foreground">Hall Rental</dt>
                            <dd className="numeric font-medium">
                              {formatINR(booking.hallRental)}
                            </dd>
                          </div>
                        )}
                        {booking.decorCharges != null && (
                          <div className="flex items-center justify-between">
                            <dt className="text-muted-foreground">
                              Decor Charges
                            </dt>
                            <dd className="numeric font-medium">
                              {formatINR(booking.decorCharges)}
                            </dd>
                          </div>
                        )}
                        {booking.otherServices != null && (
                          <div className="flex items-center justify-between">
                            <dt className="text-muted-foreground">
                              Other Services
                            </dt>
                            <dd className="numeric font-medium">
                              {formatINR(booking.otherServices)}
                            </dd>
                          </div>
                        )}
                      </dl>
                    </div>
                  </>
                )}
                {booking.specialRequests && (
                  <>
                    <Separator />
                    <div>
                      <p className="text-muted-foreground text-xs mb-1">
                        Special Requests
                      </p>
                      <p className="text-sm whitespace-pre-wrap">
                        {booking.specialRequests}
                      </p>
                    </div>
                  </>
                )}
                {booking.internalNotes && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">
                      Internal Notes
                    </p>
                    <p className="text-sm whitespace-pre-wrap text-muted-foreground">
                      {booking.internalNotes}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Venue Card */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Venue</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-3">
                  <MapPinIcon className="text-muted-foreground size-4 shrink-0" />
                  <div>
                    <p className="text-muted-foreground text-xs">Venue Name</p>
                    <p className="text-sm font-medium">{booking.venue.name}</p>
                  </div>
                </div>
                {booking.hallBooked && (
                  <div className="flex items-center gap-3">
                    <MapPinIcon className="text-muted-foreground size-4 shrink-0 opacity-0" />
                    <div>
                      <p className="text-muted-foreground text-xs">Hall Booked</p>
                      <p className="text-sm font-medium">{booking.hallBooked}</p>
                    </div>
                  </div>
                )}
                {booking.venue.description && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-1">
                      Description
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {booking.venue.description}
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-muted-foreground text-xs mb-1">Capacity</p>
                  <p className="text-sm">{booking.venue.capacity} guests</p>
                </div>
                {booking.venue.amenities.length > 0 && (
                  <div>
                    <p className="text-muted-foreground text-xs mb-2">Amenities</p>
                    <div className="flex flex-wrap gap-1">
                      {booking.venue.amenities.map((amenity: string) => (
                        <Badge key={amenity} variant="secondary" className="text-xs">
                          {amenity}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(booking.venue.name)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-indigo-600 hover:text-indigo-800 hover:underline"
                >
                  <ExternalLinkIcon className="size-3.5" />
                  View on Google Maps
                </a>
              </CardContent>
            </Card>

            {/* Client Card */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center justify-between">
                  <span>Client</span>
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/contacts/${booking.contact.id}`}>
                      View Contact
                      <ExternalLinkIcon className="ml-1.5 size-3" />
                    </Link>
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-3">
                  <UserIcon className="text-muted-foreground size-4 shrink-0" />
                  <div>
                    <p className="text-muted-foreground text-xs">Name</p>
                    <p className="text-sm font-medium">
                      {booking.contact.firstName} {booking.contact.lastName}
                    </p>
                  </div>
                </div>
                {booking.contact.email && (
                  <div className="flex items-center gap-3">
                    <MailIcon className="text-muted-foreground size-4 shrink-0" />
                    {/* min-w-0 + break-all: an address is one unbreakable token
                        and would otherwise widen the card past the viewport. */}
                    <div className="min-w-0">
                      <p className="text-muted-foreground text-xs">Email</p>
                      <p className="break-all text-sm">{booking.contact.email}</p>
                    </div>
                  </div>
                )}
                {booking.contact.phone && (
                  <div className="flex items-center gap-3">
                    <PhoneIcon className="text-muted-foreground size-4 shrink-0" />
                    <div>
                      <p className="text-muted-foreground text-xs">Phone</p>
                      <p className="text-sm">{booking.contact.phone}</p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Booking Info Card */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Booking Info</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-muted-foreground text-xs">Booking Number</p>
                  <p className="text-sm font-mono font-medium">
                    {booking.bookingNumber}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Created By</p>
                  <p className="text-sm">{booking.createdBy.name || booking.createdBy.email}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Created At</p>
                  <p className="text-sm">
                    {format(new Date(booking.createdAt), "dd MMM yyyy, hh:mm a")}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Last Updated</p>
                  <p className="text-sm">
                    {format(new Date(booking.updatedAt), "dd MMM yyyy, hh:mm a")}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          <SignaturePanel
            bookingId={booking.id}
            canRequest={
              booking.status === "CONFIRMED" || booking.status === "IN_PROGRESS"
            }
          />
        </TabsContent>

        {/* Customer app Tab: the conversation, co-hosts and accepted terms from the customer app */}
        <TabsContent value="customer-app" className="mt-6 space-y-6">
          <ConciergePanel bookingId={booking.id} />
          {collaborators && <CollaboratorsPanel data={collaborators} />}
          <ConsentPanel bookingId={booking.id} />
        </TabsContent>

        {/* Invoices Tab */}
        <TabsContent value="invoices" className="mt-6">
          <Card>
            {/* "Generate Proforma Invoice" is ~215px wide; forced onto the
                title's row at 375px it overflowed the card. Stack below `sm`. */}
            <CardHeader className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base">
                <span className="flex items-center gap-2">
                  <FileTextIcon className="size-4" />
                  Invoices
                </span>
              </CardTitle>
              <Button size="sm" asChild className="w-full sm:w-auto">
                <Link href={`/invoices/new?bookingId=${booking.id}`}>
                  <FileTextIcon className="mr-2 size-4" />
                  Generate Proforma Invoice
                </Link>
              </Button>
            </CardHeader>
            <CardContent>
              {booking.invoices.length === 0 ? (
                <EmptyState
                  icon={<FileTextIcon className="size-6" />}
                  title="No invoices yet"
                  description="Nothing has been billed against this booking. Generate a proforma invoice to start the collection trail."
                  action={
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/invoices/new?bookingId=${booking.id}`}>
                        <FileTextIcon className="mr-2 size-4" />
                        Generate Proforma Invoice
                      </Link>
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-3">
                  {booking.invoices.map((invoice) => (
                      <Link
                        key={invoice.id}
                        href={`/invoices/${invoice.id}`}
                        // flex-wrap: the money + status group is ~210px and left
                        // the invoice number ~55px at 375px. It now drops to its
                        // own line instead of squeezing the amount.
                        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border p-3.5 transition-shadow hover:bg-muted/40 hover:shadow-card-hover"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="numeric text-sm font-semibold">{invoice.invoiceNumber}</p>
                          <div className="mt-1 text-body text-muted-foreground">
                            Issued{" "}
                            <span className="numeric">
                              {format(new Date(invoice.issueDate), "dd MMM yyyy")}
                            </span>{" "}
                            · Due{" "}
                            <span className="numeric">
                              {format(new Date(invoice.dueDate), "dd MMM yyyy")}
                            </span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <div className="text-right">
                            <p className="numeric text-sm font-semibold">
                              {formatINR(invoice.totalAmount)}
                            </p>
                            {/* Due only on an invoice still owed (finance's owed rule,
                                src/lib/finance/invoice-presentation.ts): a fully refunded
                                invoice's balanceDue is back to its total, but nothing is due. */}
                            {(() => {
                              const { owed } = invoicePresentation({
                                status: invoice.status,
                                balanceDue: Number(invoice.balanceDue),
                              });
                              return owed > 0 ? (
                                <p className="numeric text-destructive text-detail">
                                  Due {formatINR(owed)}
                                </p>
                              ) : null;
                            })()}
                          </div>
                          <StatusBadge
                            status={invoice.status}
                            colorMap={INVOICE_STATUS_COLORS}
                          />
                        </div>
                      </Link>
                    )
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tasks Tab */}
        <TabsContent value="tasks" className="mt-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">
                <span className="flex items-center gap-2">
                  <ListChecksIcon className="size-4" />
                  Tasks
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {booking.tasks.length === 0 ? (
                <EmptyState
                  icon={<ListChecksIcon className="size-6" />}
                  title="No tasks on this booking"
                  description="Nothing has been assigned yet. Tasks created against this event will appear here with owner, due date and priority."
                />
              ) : (
                <div className="space-y-3">
                  {booking.tasks.map(
                    (task: {
                      id: string;
                      title: string;
                      status: string;
                      priority: string;
                      dueDate: Date | string | null;
                      assignee: { id: string; name: string | null } | null;
                    }) => (
                      <div
                        key={task.id}
                        // Same wrap treatment as the invoice rows — two status
                        // pills plus the task title do not fit one 375px line.
                        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border p-3.5 transition-shadow hover:shadow-card-hover"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium">{task.title}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body text-muted-foreground">
                            {task.dueDate && (
                              <span>
                                Due{" "}
                                <span className="numeric">
                                  {format(new Date(task.dueDate), "dd MMM yyyy")}
                                </span>
                              </span>
                            )}
                            {task.dueDate && task.assignee && (
                              <span aria-hidden className="h-3 w-px bg-border" />
                            )}
                            {task.assignee && <span>{task.assignee.name}</span>}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <StatusBadge
                            status={task.priority}
                            colorMap={TASK_PRIORITY_COLORS}
                          />
                          <StatusBadge
                            status={task.status}
                            colorMap={{
                              TODO: "bg-muted text-muted-foreground border-border",
                              IN_PROGRESS:
                                "bg-blue-100 text-blue-800 border-blue-200",
                              IN_REVIEW:
                                "bg-amber-100 text-amber-800 border-amber-200",
                              DONE: "bg-green-100 text-green-800 border-green-200",
                            }}
                          />
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        {/* Communications Tab */}
        <TabsContent value="communications" className="mt-6">
          <CommunicationTimeline
            contactId={booking.contact.id}
            bookingId={booking.id}
          />
        </TabsContent>
      </Tabs>

      {/* Terms & Conditions — same canonical terms shown on the confirmation */}
      <BookingTerms className="mt-6" />
    </div>
  );
}

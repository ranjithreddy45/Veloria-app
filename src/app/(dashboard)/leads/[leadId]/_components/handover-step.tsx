// ============================================================
// Step 8 (Handover to Events Team): the confirmed booking's Sales -> Ops
// handover meeting, through the existing HandoverCard (readOnly for viewers
// without bookings:update). Done when the meeting is COMPLETED.
// ------------------------------------------------------------
// No hooks: renders on the server. Who gets notified is unchanged (it is
// whatever HandoverCard / handover.actions already do).
// ============================================================

import Link from "next/link";
import { CheckCircle2, ExternalLink, Hourglass } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HandoverCard } from "@/app/(dashboard)/bookings/[bookingId]/_components/handover-card";
import type { LeadJourneyData } from "@/lib/sales/lead-journey.types";
import { StepNotice } from "./lead-step-section";

export interface HandoverStepProps {
  /** loadLeadJourney().handover: set only for a CONFIRMED / IN_PROGRESS / COMPLETED booking the viewer may see. */
  handover: LeadJourneyData["handover"];
  /** loadLeadJourney().booking (any non-cancelled status). */
  booking: LeadJourneyData["booking"];
  /** access.canReadBookings. */
  canReadBookings: boolean;
  /** flags.bookingOutOfScope. */
  bookingOutOfScope: boolean;
}

export function HandoverStep({ handover, booking, canReadBookings, bookingOutOfScope }: HandoverStepProps) {
  if (!canReadBookings) {
    return (
      <StepNotice title="No access">
        The handover is visible to roles that can read bookings.
      </StepNotice>
    );
  }
  if (bookingOutOfScope) {
    return (
      <StepNotice title="Handled at another venue">
        This lead&apos;s booking belongs to a venue outside your scope.
      </StepNotice>
    );
  }
  if (!handover) {
    return (
      <StepNotice title="Not yet possible">
        {booking
          ? `Booking ${booking.bookingNumber} is ${booking.status.replace(/_/g, " ").toLowerCase()}. The handover opens once the advance is in and the booking is confirmed (Step 7).`
          : "The handover opens once the booking is confirmed (Step 7)."}
      </StepNotice>
    );
  }

  return (
    <div className="space-y-3">
      {handover.overdue && (
        <StepNotice tone="warning" title="Handover is past its 24h deadline">
          {handover.readOnly ? null : "Schedule or complete the Sales to Ops handover meeting below."}
        </StepNotice>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {handover.opsReady ? (
          <Badge variant="outline" className="gap-1 border-success/20 bg-success/10 font-medium text-success">
            <CheckCircle2 /> Ops workspace ready
          </Badge>
        ) : (
          <Badge variant="outline" className="gap-1 border-amber-200 bg-amber-100 font-medium text-amber-800">
            <Hourglass /> Ops workspace pending
          </Badge>
        )}
        {handover.readOnly && (
          <span className="text-meta text-muted-foreground">View only for your role.</span>
        )}
        <Button size="sm" variant="ghost" asChild className="ml-auto">
          <Link href={`/bookings/${handover.bookingId}`}>
            {booking ? `Booking ${booking.bookingNumber}` : "Open booking"} <ExternalLink className="ml-1 size-3.5" />
          </Link>
        </Button>
      </div>
      <HandoverCard
        bookingId={handover.bookingId}
        handover={handover.handover}
        guestConfirmationDueAt={handover.guestConfirmationDueAt}
        guestConfirmedAt={handover.guestConfirmedAt}
        eventStartAt={handover.eventStartAt}
        readOnly={handover.readOnly}
      />
    </div>
  );
}

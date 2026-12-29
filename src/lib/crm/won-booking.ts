import type { Prisma, PrismaClient } from "@prisma/client";
import { leadHasClickId } from "@/lib/marketing/click-id";
import type { UnpaidAnswer } from "@/lib/sales-ops/rules";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * The booking a rep records when marking a lead Won. Won requires a booking
 * value (lead-status-rules), so every Won the user makes by hand carries it
 * and it is written in the same transaction as the status. (Until Dec 2026 the
 * Won dialog set the status first and the value second — the status change
 * refused for want of the value it was about to send, so no lead could be
 * marked Won by hand; the pipeline drag had the same dead end.)
 */
export interface WonBookingInput {
  bookingValue: number;
  guestCount?: number;
  /** Why there is no payment yet, when none is recorded (sales accountability). */
  unpaid?: UnpaidAnswer;
  /** The day the customer confirmed (YYYY-MM-DD), when it was not today. */
  closedOn?: string;
}

/** Decimal(12,2) ceiling — anything at or above this cannot be stored. */
export const MAX_BOOKING_VALUE = 10_000_000_000;

/** Why this booking can't be saved, or null if it can. */
export function wonBookingError(b: WonBookingInput): string | null {
  if (!Number.isFinite(b.bookingValue) || b.bookingValue <= 0) {
    return "Enter a booking value greater than 0.";
  }
  if (b.bookingValue >= MAX_BOOKING_VALUE) {
    return "That booking value is too large. Check the amount.";
  }
  if (
    b.guestCount !== undefined &&
    (!Number.isInteger(b.guestCount) || b.guestCount < 1 || b.guestCount > 100_000)
  ) {
    return "Guest count must be a whole number of at least 1.";
  }
  return null;
}

/**
 * The lead fields a Won booking writes — the same ones setLeadBooking writes:
 * the booking is proof the lead was real, and the upload columns arm the
 * Google Ads booking conversion. bookedAt is the conversion time Google sees,
 * so a re-Won keeps the first one.
 */
export async function wonBookingLeadData(
  db: Db,
  leadId: string,
  existingBookedAt: Date | null,
  b: WonBookingInput
): Promise<Prisma.LeadUncheckedUpdateInput> {
  const clickId = await leadHasClickId(db, leadId);
  return {
    bookingValue: b.bookingValue,
    bookedAt: existingBookedAt ?? new Date(),
    ...(b.guestCount !== undefined ? { guestCount: b.guestCount } : {}),
    leadQuality: "QUALIFIED",
    qlUploadStatus: clickId ? "READY" : "SKIPPED_NO_CLICK_ID",
    bookingUploadStatus: clickId ? "READY" : "SKIPPED_NO_CLICK_ID",
  };
}

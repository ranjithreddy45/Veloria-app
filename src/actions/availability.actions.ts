"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import type { TimeSlot } from "@prisma/client";
import { findLapsedHoldIds } from "@/lib/holds/release-lapsed-holds";
import { venueScopeFor, type VenueScope } from "@/lib/crm-venue/scope";

type Result<T> = { success: true; data: T } | { success: false; error: string };

const SLOTS: TimeSlot[] = ["MORNING", "AFTERNOON", "EVENING", "FULL_DAY"];

export interface SlotCell {
  status: "FREE" | "HOLD" | "TENTATIVE" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "BLACKOUT";
  label: string | null; // booking number / event / blackout reason
  bookingId: string | null;
  /**
   * true on a FREE cell that a lapsed hold used to block (window passed, no
   * payment). The slot is free — exactly as customers see it — and the hold is
   * listed (label + bookingId) until the release job cancels it.
   */
  lapsedHold?: boolean;
}
export interface VenueRow {
  venueId: string;
  venueName: string;
  capacity: number;
  slots: Record<string, SlotCell>;
}

function localDate(iso: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(iso);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** The caller's CRM venue scope when they may read availability, else null. */
async function requireRead(): Promise<VenueScope | null> {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!session?.user || !(role === "SUPER_ADMIN" || role === "ADMIN" || hasPermission(role ?? "", "bookings:read"))) {
    return null;
  }
  return venueScopeFor(session.user);
}

// CRM venue scope: a CRM sees availability (and the booking names on it) only
// for its own venues. Unscoped roles get the original, company-wide filters.
function venueWhere(scope: VenueScope) {
  return scope.scoped ? { venueId: { in: scope.venueIds } } : {};
}

// ------------------------------------------------------------
// Day grid: every active venue × 4 slots for one date.
// ------------------------------------------------------------
export async function getAvailabilityGrid(dateISO: string): Promise<Result<VenueRow[]>> {
  const scope = await requireRead();
  if (!scope) return { success: false, error: "Unauthorized" };
  const date = localDate(dateISO);
  if (Number.isNaN(date.getTime())) return { success: false, error: "Invalid date." };

  // `Booking.date`/`BlackoutDate.date` are `@db.Date`, which Prisma reads back as
  // UTC-midnight regardless of how the row was written. An exact-equality filter
  // (`where: { date }`) against a *local*-midnight Date is therefore brittle across
  // timezones and would miss real bookings — which is exactly why this grid showed
  // booked slots as "Available" while the month heatmap (a range scan bucketed by
  // UTC day) and the New Booking form's conflict check both saw them correctly.
  // Scan the full UTC day and bucket by `getUTCDate()`, identical to the heatmap,
  // so the grid derives occupancy from the same bookings the form blocks on.
  const dayStart = new Date(dateISO + "T00:00:00.000Z");
  const dayEnd = new Date(dateISO + "T23:59:59.999Z");
  const targetUTCDay = dayStart.getUTCDate();

  const [venues, allBookings, allBlackouts] = await Promise.all([
    prisma.venue.findMany({
      where: { isActive: true, ...(scope.scoped ? { id: { in: scope.venueIds } } : {}) },
      select: { id: true, name: true, capacity: true },
      orderBy: { name: "asc" },
    }),
    prisma.booking.findMany({
      // Match the form's conflict semantics: any non-CANCELLED booking occupies a slot.
      where: { date: { gte: dayStart, lte: dayEnd }, status: { not: "CANCELLED" }, ...venueWhere(scope) },
      select: { id: true, venueId: true, date: true, timeSlot: true, status: true, bookingNumber: true, eventName: true, holdExpiresAt: true },
    }),
    prisma.blackoutDate.findMany({ where: { date: { gte: dayStart, lte: dayEnd }, ...venueWhere(scope) }, select: { venueId: true, date: true, timeSlot: true, reason: true } }),
  ]);

  const dayBookings = allBookings.filter((b) => new Date(b.date).getUTCDate() === targetUTCDay);
  const blackouts = allBlackouts.filter((b) => new Date(b.date).getUTCDate() === targetUTCDay);

  // Lapsed holds (window passed, no payment against the booking) no longer
  // occupy a slot. Same decision as the customer's availability and the
  // release job (src/lib/holds/lapsed-hold.ts), so a slot free for a customer
  // is free here too. The hold stays listed on the cell it used to block until
  // the frequent-lane release job cancels it.
  const lapsedIds = await findLapsedHoldIds(dayBookings);
  const bookings = dayBookings.filter((b) => !lapsedIds.has(b.id));
  const lapsedHolds = dayBookings.filter((b) => lapsedIds.has(b.id));

  const rows: VenueRow[] = venues.map((v) => {
    const vb = bookings.filter((b) => b.venueId === v.id);
    const vx = blackouts.filter((b) => b.venueId === v.id);
    const vl = lapsedHolds.filter((b) => b.venueId === v.id);
    const fullDayBooking = vb.find((b) => b.timeSlot === "FULL_DAY");
    const fullDayBlackout = vx.find((b) => b.timeSlot === null); // null timeSlot = whole-day blackout
    const anyPartialBooking = vb.some((b) => b.timeSlot !== "FULL_DAY");
    const anyPartialBlackout = vx.some((b) => b.timeSlot !== null);

    // A FREE cell, naming the lapsed hold that used to block it (if any).
    const freeCell = (slot: TimeSlot): SlotCell => {
      const lapsed = slot === "FULL_DAY" ? vl[0] : vl.find((b) => b.timeSlot === slot || b.timeSlot === "FULL_DAY");
      return lapsed
        ? { status: "FREE", label: `Lapsed hold · ${lapsed.bookingNumber} (unpaid, slot free)`, bookingId: lapsed.id, lapsedHold: true }
        : { status: "FREE", label: null, bookingId: null };
    };

    const slots: Record<string, SlotCell> = {};
    for (const slot of SLOTS) {
      if (slot === "FULL_DAY") {
        // Only a whole-day blackout blacks out the FULL_DAY cell. A partial-slot
        // blackout (or booking) just means the day can no longer be sold as one
        // full-day block — surface that as "partially blocked", not a blackout.
        if (fullDayBlackout) {
          slots[slot] = { status: "BLACKOUT", label: fullDayBlackout.reason || "Blackout", bookingId: null };
        } else if (fullDayBooking) {
          slots[slot] = { status: fullDayBooking.status as SlotCell["status"], label: `${fullDayBooking.bookingNumber} · ${fullDayBooking.eventName}`, bookingId: fullDayBooking.id };
        } else if (anyPartialBooking || anyPartialBlackout) {
          slots[slot] = { status: "HOLD", label: anyPartialBlackout && !anyPartialBooking ? "Partially blocked" : "Partially booked", bookingId: null };
        } else {
          slots[slot] = freeCell(slot);
        }
        continue;
      }
      // Partial slot: a whole-day blackout or a blackout for this specific slot wins.
      const bx = fullDayBlackout || vx.find((b) => b.timeSlot === slot);
      if (bx) {
        slots[slot] = { status: "BLACKOUT", label: bx.reason || "Blackout", bookingId: null };
        continue;
      }
      // Partial slot: a FULL_DAY booking blocks it; else its own booking.
      if (fullDayBooking) {
        slots[slot] = { status: fullDayBooking.status as SlotCell["status"], label: `${fullDayBooking.bookingNumber} (full day)`, bookingId: fullDayBooking.id };
        continue;
      }
      const b = vb.find((x) => x.timeSlot === slot);
      slots[slot] = b
        ? { status: b.status as SlotCell["status"], label: `${b.bookingNumber} · ${b.eventName}`, bookingId: b.id }
        : freeCell(slot);
    }
    return { venueId: v.id, venueName: v.name, capacity: v.capacity, slots };
  });

  return { success: true, data: rows };
}

// ------------------------------------------------------------
// Month strip: per-venue daily occupancy count (0–3) for a heatmap.
// ------------------------------------------------------------
export interface MonthDay { day: number; booked: number; blackout: boolean }
export interface VenueMonth { venueId: string; venueName: string; days: MonthDay[] }

export async function getAvailabilityMonth(year: number, month: number): Promise<Result<{ days: number; rows: VenueMonth[] }>> {
  const scope = await requireRead();
  if (!scope) return { success: false, error: "Unauthorized" };
  // Validate month/year before any Date math: the Date constructor silently rolls
  // over out-of-range months (month=13 → next Jan, month=0 → prev Dec), which would
  // quietly query the wrong period instead of erroring. Reject anything that isn't a
  // sane integer month (1–12) and a reasonable integer year.
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    year < 1970 ||
    year > 9999
  ) {
    return { success: false, error: "Invalid month or year" };
  }
  // Scan in UTC to match how `@db.Date` reads back (UTC-midnight) and how each day
  // is bucketed below (getUTCDate). Using a local-tz range here would drop or
  // double-count the boundary days (1st/last) under a non-UTC server.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month - 1, daysInMonth, 23, 59, 59, 999));

  const [venues, occupied, blackouts] = await Promise.all([
    prisma.venue.findMany({ where: { isActive: true, ...(scope.scoped ? { id: { in: scope.venueIds } } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.booking.findMany({ where: { date: { gte: start, lte: end }, status: { not: "CANCELLED" }, ...venueWhere(scope) }, select: { id: true, venueId: true, date: true, timeSlot: true, status: true, holdExpiresAt: true } }),
    prisma.blackoutDate.findMany({ where: { date: { gte: start, lte: end }, ...venueWhere(scope) }, select: { venueId: true, date: true, timeSlot: true } }),
  ]);
  // Lapsed holds don't count towards occupancy — the same decision as the day
  // grid above and the customer's month view.
  const lapsedIds = await findLapsedHoldIds(occupied);
  const bookings = occupied.filter((b) => !lapsedIds.has(b.id));

  const rows: VenueMonth[] = venues.map((v) => {
    const days: MonthDay[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      // @db.Date values read back as UTC-midnight, so bucket by the UTC day to
      // match the day grid (which filters on a local-midnight Date) in every TZ.
      const dayBookings = bookings.filter((b) => b.venueId === v.id && new Date(b.date).getUTCDate() === d);
      const hasFull = dayBookings.some((b) => b.timeSlot === "FULL_DAY");
      const dayBlackouts = blackouts.filter((b) => b.venueId === v.id && new Date(b.date).getUTCDate() === d);
      // Only a whole-day blackout (timeSlot === null) blacks out the day, matching
      // the day grid. Partial-slot blackouts fold into the occupancy count instead.
      const blackout = dayBlackouts.some((b) => b.timeSlot === null);
      const partialBlackouts = dayBlackouts.filter((b) => b.timeSlot !== null).length;
      const booked = hasFull ? 3 : dayBookings.filter((b) => b.timeSlot !== "FULL_DAY").length + partialBlackouts;
      days.push({ day: d, booked: Math.min(3, booked), blackout });
    }
    return { venueId: v.id, venueName: v.name, days };
  });

  return { success: true, data: { days: daysInMonth, rows } };
}

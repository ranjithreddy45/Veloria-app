import type { Metadata } from "next";

import {
  getBookingsForCalendar,
  getLeadsForCalendar,
  getBlackoutDates,
  getVenues,
} from "@/actions/booking.actions";
import { BookingCalendar } from "../_components/booking-calendar";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { istMonthOf } from "@/lib/crm/ist-month";

export const metadata: Metadata = { title: "Booking calendar" };

// ============================================================
// Calendar View Page
// ------------------------------------------------------------
// The page loads one month (bookings, leads, blackout dates) and the halls,
// and works out what this person may do. Everything on screen, the heading
// row included, is drawn by <BookingCalendar> (the owner's design: the title
// is "Booking Calendar" in Title Case, with no gold full stop, so it is not a
// <PageHeader>). The page's help (PAGE_HELP "bookings-calendar") opens from
// "Help & shortcuts" at the foot of the page.
// ============================================================

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[]; venue?: string | string[] }>;
}) {
  const sp = await searchParams;
  const session = await auth();
  const role = (session?.user?.role as string) ?? "";
  const canCreateBooking = hasPermission(role, "bookings:create");
  // The blackout dates page lets in exactly these two (see bookings/blackouts/page.tsx),
  // so the links to it are shown to the same people.
  const canManageBlackouts = hasPermission(role, "bookings:blackout") || hasPermission(role, "settings:venues");
  // ?date=yyyy-mm-dd opens that day (the dashboard's events and hall grid link
  // here); ?venue= picks the hall. Anything that isn't a real day is ignored.
  const rawDay = (Array.isArray(sp.date) ? sp.date[0] : sp.date)?.trim() ?? "";
  const day = DAY_RE.test(rawDay) && new Date(`${rawDay}T00:00:00Z`).toISOString().slice(0, 10) === rawDay ? rawDay : null;
  const venueParam = (Array.isArray(sp.venue) ? sp.venue[0] : sp.venue)?.trim().slice(0, 64) || null;
  // India's month: the server clock is UTC, which is still "last month" for
  // the first 5½ hours of the 1st.
  const { month, year } = day ? { month: Number(day.slice(5, 7)), year: Number(day.slice(0, 4)) } : istMonthOf();

  const [bookingsResult, leadsResult, blackoutsResult, venuesResult] = await Promise.all([
    getBookingsForCalendar(month, year),
    getLeadsForCalendar(month, year),
    getBlackoutDates({ month, year }),
    getVenues(),
  ]);

  const bookings = bookingsResult.success ? bookingsResult.data : [];
  const leads = leadsResult.success ? leadsResult.data : [];
  // False only when this person's role may not read leads (not on a failed load).
  const leadsAvailable = leadsResult.success || !("forbidden" in leadsResult && leadsResult.forbidden);
  const blackouts = blackoutsResult.success ? blackoutsResult.data : [];
  const venues = (venuesResult.success ? venuesResult.data : []).map(
    (v: { id: string; name: string }) => ({ id: v.id, name: v.name })
  );

  return (
    <BookingCalendar
      initialBookings={bookings}
      initialLeads={leads}
      leadsAvailable={leadsAvailable}
      initialBlackouts={blackouts}
      venues={venues}
      initialMonth={month}
      initialYear={year}
      initialCancelled={bookingsResult.success ? (bookingsResult.cancelled ?? 0) : 0}
      initialCancelledPaid={bookingsResult.success ? (bookingsResult.cancelledPaid ?? 0) : 0}
      initialLapsedHolds={bookingsResult.success ? (bookingsResult.lapsedHolds ?? []) : []}
      initialDay={day}
      initialVenueId={venueParam && venues.some((v) => v.id === venueParam) ? venueParam : null}
      canCreateBooking={canCreateBooking}
      canManageBlackouts={canManageBlackouts}
    />
  );
}

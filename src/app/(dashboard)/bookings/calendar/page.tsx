import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, ListIcon, BanIcon, CalendarDaysIcon } from "lucide-react";

import {
  getBookingsForCalendar,
  getLeadsForCalendar,
  getBlackoutDates,
  getVenues,
} from "@/actions/booking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { Button } from "@/components/ui/button";
import { BookingCalendar } from "../_components/booking-calendar";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { istMonthOf } from "@/lib/crm/ist-month";

export const metadata: Metadata = { title: "Booking Calendar" };

// ============================================================
// Calendar View Page
// ============================================================

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string | string[]; venue?: string | string[] }>;
}) {
  const sp = await searchParams;
  const session = await auth();
  const canCreateBooking = hasPermission((session?.user?.role as string) ?? "", "bookings:create");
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
    <div className="space-y-6">
      <PageHeader
        aura
        icon={CalendarDaysIcon}
        accent="blue"
        eyebrow={
          // The month's counts sit in the calendar's own legend, where they
          // follow the month on screen (this header is rendered once).
          "Bookings · Operations"
        }
        title="Booking Calendar"
        help={<PageHelp id="bookings-calendar" />}
        description={
          leadsAvailable
            ? "Booked events, won events still waiting for a slot, and open enquiries on one month grid. Click any day to see its slots and book straight from there."
            : "Booked events on one month grid. Click any day to see its slots and book straight from there."
        }
      >
        <Button variant="outline" asChild>
          <Link href="/bookings">
            <ListIcon className="mr-2 size-4" />
            List View
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/bookings/blackouts">
            <BanIcon className="mr-2 size-4" />
            Blackout Dates
          </Link>
        </Button>
        {canCreateBooking && (
          <Button asChild>
            <Link href="/bookings/new">
              <PlusIcon className="mr-2 size-4" />
              New Booking
            </Link>
          </Button>
        )}
      </PageHeader>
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
      />
    </div>
  );
}

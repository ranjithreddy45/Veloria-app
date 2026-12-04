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

export const metadata: Metadata = { title: "Booking Calendar" };

// ============================================================
// Calendar View Page
// ============================================================

export default async function CalendarPage() {
  const session = await auth();
  const canCreateBooking = hasPermission((session?.user?.role as string) ?? "", "bookings:create");
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();

  const [bookingsResult, leadsResult, blackoutsResult, venuesResult] = await Promise.all([
    getBookingsForCalendar(month, year),
    getLeadsForCalendar(month, year),
    getBlackoutDates({ month, year }),
    getVenues(),
  ]);

  const bookings = bookingsResult.success ? bookingsResult.data : [];
  const leads = leadsResult.success ? leadsResult.data : [];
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
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Bookings · Operations</span>
            <span className="h-3 w-px bg-border" />
            <span className="text-foreground/80">
              <span className="font-semibold tabular-nums">{bookings.length}</span> booking{bookings.length === 1 ? "" : "s"} this month
            </span>
          </div>
        }
        title="Booking Calendar"
        help={<PageHelp id="bookings-calendar" />}
        description="Confirmed events and open enquiries on one month grid. Click any day to see its slots and book straight from there."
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
        initialBlackouts={blackouts}
        venues={venues}
        initialMonth={month}
        initialYear={year}
        initialCancelled={bookingsResult.success ? (bookingsResult.cancelled ?? 0) : 0}
        initialCancelledPaid={bookingsResult.success ? (bookingsResult.cancelledPaid ?? 0) : 0}
        initialLapsedHolds={bookingsResult.success ? (bookingsResult.lapsedHolds ?? []) : []}
      />
    </div>
  );
}

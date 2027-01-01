import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, CalendarCheckIcon, CalendarDaysIcon } from "lucide-react";

import { auth } from "@/../auth";
import { getBookings, getBookingStats } from "@/actions/booking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { QuickActions, type QuickActionSpec } from "@/components/ui/quick-actions";
import { HelpHint } from "@/components/layout/help-hint";
import { visibleActions } from "@/lib/permission-claims";
import { hasPermission } from "@/lib/permissions";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_LINK } from "@/lib/ui/workspace-look";
import { BookingsViews } from "./_components/bookings-views";

export const metadata: Metadata = { title: "Bookings" };

// ============================================================
// Bookings List Page
// ============================================================

const BOOKING_STATUSES = new Set([
  "HOLD",
  "TENTATIVE",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
]);

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  // `?status=` — validated against the enum before it reaches Prisma, so an
  // unknown value is ignored rather than throwing a generic "failed to fetch".
  //
  // The calendar links here with status=CANCELLED when it finds cancelled
  // bookings it had to hide (especially paid ones). Without this the link
  // silently landed on the unfiltered list, which is its own small lie.
  const sp = await searchParams;
  const raw = Array.isArray(sp.status) ? sp.status[0] : sp.status;
  const status = raw && BOOKING_STATUSES.has(raw) ? (raw as never) : undefined;

  // Ceiling lets the client table page through rows without the default-50
  // cutoff, while keeping the payload far lighter than 1000.
  const [result, statsResult, session] = await Promise.all([
    getBookings({ limit: 500, status }),
    getBookingStats(),
    auth(),
  ]);

  const bookings = result.success ? result.data.data : [];

  // ---- Headline metrics: DB-wide aggregates, not the 500-row slice ----
  // Summing the loaded rows would understate every KPI once the table grows
  // past the page ceiling, so the tiles read from getBookingStats instead.
  const stats = statsResult.success
    ? statsResult.data
    : {
        total: bookings.length,
        confirmedCount: 0,
        pendingCount: 0,
        thisMonthCount: 0,
        confirmedRevenue: 0,
        holdsValue: 0,
      };

  const totalCount = stats.total;
  const confirmedCount = stats.confirmedCount;
  const pendingCount = stats.pendingCount;
  const thisMonthCount = stats.thisMonthCount;
  const confirmedRevenue = stats.confirmedRevenue;
  const holdsValue = stats.holdsValue;

  const fmtCurrency = (n: number) => {
    if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`;
    if (n >= 100000) return `₹${(n / 100000).toFixed(1)} L`;
    if (n >= 1000) return `₹${(n / 1000).toFixed(0)} K`;
    return `₹${n.toLocaleString("en-IN")}`;
  };

  const hasData = totalCount > 0;

  // The page's one action: its create, gated on the permission createBooking
  // enforces. Calendar, quotations and invoices are reached from the sidebar.
  // The hint stays plain: /bookings/new makes a booking without the advance
  // check that blocking a slot from a quotation applies.
  // createBooking checks the static role matrix (bookings:create, or
  // bookings:block-reduced-advance), so that exact check is required too
  // (`when`): a permission granted only through an override would otherwise
  // show a pill whose form fails on save.
  const role = session?.user?.role ?? "";
  const actions = visibleActions<QuickActionSpec>(session, [
    {
      href: "/bookings/new",
      label: "New booking",
      hint: "Add a booking",
      permission: "bookings:create",
      when:
        hasPermission(role, "bookings:create") ||
        hasPermission(role, "bookings:block-reduced-advance"),
      primary: true,
    },
  ]);
  // The empty state offers "New booking" under exactly the same decision as
  // the pill, so a role that cannot create bookings is never shown a create
  // button the pill would hide from it.
  const canCreateBookings = actions.length > 0;

  // The design's two quiet buttons beside the title. Each is shown only to a
  // person whose own menu can open that page (the same route check the menu
  // and middleware use), so nobody is sent to a "not allowed" page.
  const shortcuts = visibleActions(session, [
    { href: "/bookings/calendar", label: "Calendar" },
    { href: "/availability", label: "Check slots" },
  ]);

  const STATUS_WORDS: Record<string, string> = {
    HOLD: "on hold",
    TENTATIVE: "tentative",
    CONFIRMED: "confirmed",
    COMPLETED: "completed",
    CANCELLED: "cancelled",
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="All Bookings"
        description="Find an event, check its date, slot and value, and open it to follow up."
        help={
          <HelpHint title="What is a Booking?">
            <p>
              A <strong>Booking</strong> is a <em>confirmed event</em> — a venue,
              date, and time slot reserved for a client, with the guest count and
              full commercials (per-plate, hall rental, decor, other services).
            </p>
            <p>
              Bookings usually come from a won <strong>Deal</strong>, and they
              power everything downstream: invoices, tasks, vendors, and
              operations. Each booking holds a slot so the venue can&rsquo;t be
              double-booked.
            </p>
            <p className="text-foreground/70">
              Flow: Contact → Lead → Deal → <strong>Booking</strong>.
            </p>
          </HelpHint>
        }
        actions={
          <QuickActions
            leading={shortcuts.map((s) => (
              <Button key={s.href} variant="outline" asChild>
                <Link href={s.href}>
                  {s.href === "/bookings/calendar" && <CalendarDaysIcon className="size-4" />}
                  {s.label}
                </Link>
              </Button>
            ))}
            actions={actions}
          />
        }
      />

      {hasData && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          <StatTile
            label="Confirmed"
            value={confirmedCount}
            sub={`of ${totalCount} bookings`}
            href="/bookings?status=CONFIRMED"
          />
          <StatTile label="This month" value={thisMonthCount} sub="events scheduled" />
          <StatTile
            label="Confirmed revenue"
            value={fmtCurrency(confirmedRevenue)}
            sub="Contracted, confirmed bookings"
          />
          <StatTile
            label="Pipeline / holds"
            value={fmtCurrency(holdsValue)}
            sub={`${pendingCount} on hold or tentative`}
          />
        </div>
      )}

      {status && (
        <p className="text-[13px] text-muted-foreground">
          Showing only {STATUS_WORDS[raw ?? ""] ?? "matching"} bookings.{" "}
          <Link href="/bookings" className={LOOK_LINK}>
            Show all bookings
          </Link>
        </p>
      )}

      <div>
        {bookings.length === 0 ? (
          <div className={LOOK_CARD}>
            <EmptyState
              icon={<CalendarCheckIcon className="size-6" />}
              title={status ? `No ${STATUS_WORDS[raw ?? ""] ?? ""} bookings` : "No bookings yet"}
              description={
                status
                  ? "Nothing has this status right now. Show all bookings to see the rest."
                  : canCreateBookings
                    ? "A booking is a venue, date and slot reserved for a client. Add your first booking, or mark a lead as won, to start filling the calendar."
                    : "A booking is a venue, date and slot reserved for a client. Bookings appear here once they are made."
              }
              action={
                canCreateBookings ? (
                  <Link href="/bookings/new" className={LOOK_BUTTON_MAIN}>
                    <PlusIcon className="size-4" />
                    New booking
                  </Link>
                ) : undefined
              }
            />
          </div>
        ) : (
          <BookingsViews data={bookings} />
        )}
      </div>
    </div>
  );
}

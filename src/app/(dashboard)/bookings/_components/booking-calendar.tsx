"use client";

import { istDayKey } from "@/lib/crm/ist-month";
import { shortHallName, type LeadHall } from "@/lib/crm/lead-hall";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameDay,
  isSameMonth,
  addMonths,
  subMonths,
  getDay,
} from "date-fns";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useRememberedState } from "@/hooks/use-remembered-state";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  getBookingsForCalendar,
  getBlackoutDates,
  getLeadsForCalendar,
} from "@/actions/booking.actions";
import { DayDetailPanel } from "./day-detail-panel";

// ============================================================
// Types
// ============================================================

interface CalendarBooking {
  id: string;
  bookingNumber: string;
  eventName: string;
  eventType: string;
  status: string;
  date: Date | string;
  timeSlot: string;
  guestCount: number;
  venue: { id: string; name: string };
}

interface CalendarLead {
  id: string;
  title: string;
  status: string;
  eventType: string | null;
  eventDate: Date | string | null;
  slot: string | null;
  guestCount: number | null;
  contact: { firstName: string | null; lastName: string | null; company: string | null } | null;
  preferredVenue: { id: string; name: string } | null;
  /** A WON lead with no live booking: sold, but its slot was never blocked. */
  wonNoBooking?: boolean;
  /** Which hall the lead is about (its own field, else its quote or site visit). */
  hall?: LeadHall | null;
  /** WON at a hall that is not ours: there is no slot of ours to block. */
  wonOutside?: boolean;
}

interface BlackoutDateEntry {
  id: string;
  date: Date | string;
  timeSlot: string | null;
  reason: string | null;
  venue: { id: string; name: string };
}

interface VenueOption {
  id: string;
  name: string;
}

interface BookingCalendarProps {
  initialBookings: CalendarBooking[];
  initialLeads: CalendarLead[];
  /** False when the viewer's role cannot read leads (the lead feed was refused). */
  leadsAvailable?: boolean;
  initialBlackouts: BlackoutDateEntry[];
  venues: VenueOption[];
  initialMonth: number;
  initialYear: number;
  /** Cancelled bookings in the initial month — hidden from the grid, counted here. */
  initialCancelled: number;
  /** Of those, how many have money against them. */
  initialCancelledPaid: number;
  /**
   * Lapsed holds in the initial month (window passed, no money against them).
   * Not in initialBookings, because they no longer occupy their slot; the day
   * panel names each on the slot it used to block.
   */
  initialLapsedHolds?: CalendarBooking[];
  /** yyyy-mm-dd from the address (?date=): open on that day's month with the day selected. */
  initialDay?: string | null;
  /** A hall id from the address (?venue=): start on that hall. */
  initialVenueId?: string | null;
}

type ViewMode = "all" | "bookings" | "leads";

// ============================================================
// Status Colors for Calendar Pills
// ============================================================

const STATUS_PILL_COLORS: Record<string, string> = {
  HOLD: "bg-amber-100 text-amber-800 border-amber-200",
  TENTATIVE: "bg-purple-100 text-purple-800 border-purple-200",
  CONFIRMED: "bg-green-100 text-green-800 border-green-200",
  IN_PROGRESS: "bg-blue-100 text-blue-800 border-blue-200",
  COMPLETED: "bg-muted text-muted-foreground border-border",
  CANCELLED: "bg-red-50 text-red-400 border-red-100 line-through",
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function leadName(l: CalendarLead): string {
  const n = [l.contact?.firstName, l.contact?.lastName].filter(Boolean).join(" ").trim();
  return n || l.contact?.company || l.title || "Enquiry";
}

// ============================================================
// BookingCalendar Component
// ============================================================

export function BookingCalendar({
  initialBookings,
  initialLeads,
  leadsAvailable: leadsAvailableInitially = true,
  initialBlackouts,
  venues,
  initialMonth,
  initialYear,
  initialCancelled,
  initialCancelledPaid,
  initialLapsedHolds,
  initialDay = null,
  initialVenueId = null,
}: BookingCalendarProps) {
  const router = useRouter();
  // The month on screen is a period, so it is kept for the day only, saved
  // as "yyyy-MM" (the same month on any clock).
  const [currentDate, setCurrentDate] = useRememberedState<Date>(
    "booking-calendar:month",
    new Date(initialYear, initialMonth - 1, 1),
    {
      keep: "today",
      toStored: (d) => format(d, "yyyy-MM"),
      fromStored: (raw) => {
        const m = typeof raw === "string" ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw) : null;
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : undefined;
      },
    }
  );
  const [bookings, setBookings] = React.useState<CalendarBooking[]>(initialBookings);
  const [allLeads, setLeads] = React.useState<CalendarLead[]>(initialLeads);
  // False when this person's role may not read leads: then the calendar must
  // not print "0 won, 0 leads" as if it had counted.
  const [leadsAvailable, setLeadsAvailable] = React.useState(leadsAvailableInitially);
  const [blackouts, setBlackouts] = React.useState<BlackoutDateEntry[]>(initialBlackouts);
  const [selectedDay, setSelectedDay] = React.useState<Date | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [view, setView] = useRememberedState<ViewMode>("booking-calendar:view", "all", {
    accept: (v) => v === "all" || v === "bookings" || v === "leads",
  });
  const [venueId, setVenueId] = useRememberedState<string>("booking-calendar:venue", "", {
    accept: (v) => v === "" || venues.some((venue) => venue.id === v),
  });
  // The month and venue the data on screen was loaded for. It starts as what
  // the server sent: this month, every venue.
  const loadedFor = React.useRef(`${initialYear}-${initialMonth}|`);

  // A day or hall in the address wins over what was remembered: the person
  // clicked a link to see exactly that (the dashboard's events and hall grid).
  React.useEffect(() => {
    if (initialDay) {
      const [y, m, d] = initialDay.split("-").map(Number);
      setCurrentDate(new Date(y!, m! - 1, 1));
      setSelectedDay(new Date(y!, m! - 1, d!));
      // The link counted every hall and both bookings and won events, so a
      // remembered hall or "Bookings only" must not narrow what it opens.
      setVenueId(initialVenueId ?? "");
      setView("all");
    } else if (initialVenueId) setVenueId(initialVenueId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the address the page opened with
  }, [initialDay, initialVenueId]);
  // The grid hides cancelled bookings on purpose; these make that visible so a
  // sparse month reads as "12 were cancelled" rather than "the calendar is broken".
  const [cancelled, setCancelled] = React.useState(initialCancelled);
  const [cancelledPaid, setCancelledPaid] = React.useState(initialCancelledPaid);
  // Lapsed holds no longer occupy their slot, so they are not in `bookings`;
  // the day panel names each on the slot it used to block.
  const [lapsedHolds, setLapsedHolds] = React.useState<CalendarBooking[]>(initialLapsedHolds ?? []);

  const showBookings = view !== "leads";
  const showLeads = view !== "bookings";

  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const daysInMonth = eachDayOfInterval({ start: monthStart, end: monthEnd });

  const startDayOfWeek = getDay(monthStart);
  const paddingDays = Array.from({ length: startDayOfWeek }, (_, i) => {
    const d = new Date(monthStart);
    d.setDate(d.getDate() - (startDayOfWeek - i));
    return d;
  });
  const endDayOfWeek = getDay(monthEnd);
  const trailingDays = Array.from({ length: 6 - endDayOfWeek }, (_, i) => {
    const d = new Date(monthEnd);
    d.setDate(d.getDate() + (i + 1));
    return d;
  });
  const allDays = [...paddingDays, ...daysInMonth, ...trailingDays];

  // Load all three datasets for a given month + venue scope.
  const loadData = React.useCallback(async (date: Date, venue: string) => {
    setIsLoading(true);
    const month = date.getMonth() + 1;
    const year = date.getFullYear();
    loadedFor.current = `${year}-${month}|${venue}`;
    const v = venue || undefined;
    try {
      const [bRes, lRes, blRes] = await Promise.all([
        getBookingsForCalendar(month, year, v),
        getLeadsForCalendar(month, year),
        getBlackoutDates({ month, year }),
      ]);
      if (bRes.success) {
        setBookings(bRes.data as CalendarBooking[]);
        setLapsedHolds((bRes.lapsedHolds ?? []) as CalendarBooking[]);
        setCancelled(bRes.cancelled ?? 0);
        setCancelledPaid(bRes.cancelledPaid ?? 0);
      }
      if (lRes.success) {
        setLeads(lRes.data as CalendarLead[]);
        setLeadsAvailable(true);
      } else if ("forbidden" in lRes && lRes.forbidden) {
        // Only a role refusal means "not shown for your role"; on any other
        // failure the leads already on screen stay.
        setLeadsAvailable(false);
      }
      if (blRes.success) setBlackouts(blRes.data as BlackoutDateEntry[]);
    } catch {
      // keep existing data on error
    } finally {
      setIsLoading(false);
    }
  }, []);

  function navigateMonth(direction: "prev" | "next") {
    const newDate = direction === "prev" ? subMonths(currentDate, 1) : addMonths(currentDate, 1);
    setCurrentDate(newDate);
    void loadData(newDate, venueId);
  }

  function goToday() {
    const today = new Date();
    const first = new Date(today.getFullYear(), today.getMonth(), 1);
    setCurrentDate(first);
    void loadData(first, venueId);
  }

  function onVenueChange(v: string) {
    setVenueId(v);
    void loadData(currentDate, v);
  }

  // A remembered month or venue comes back without going through the three
  // handlers above, so load for it here the way they do. They load first, so
  // this never fetches a second time after a click.
  React.useEffect(() => {
    const shown = `${currentDate.getFullYear()}-${currentDate.getMonth() + 1}|${venueId}`;
    if (shown !== loadedFor.current) void loadData(currentDate, venueId);
  }, [currentDate, venueId, loadData]);

  // Day matching by key, the same on the server and in the browser. A booking
  // or blackout date is a calendar date saved as UTC midnight; a lead's event
  // date is an instant saved at India midnight. Reading either off the device
  // clock drew leads a day early on the server pass, then redrew them.
  const cellKey = (day: Date) => format(day, "yyyy-MM-dd");
  const todayKey = istDayKey(new Date()); // India's today, on the server pass too
  const dateOnlyKey = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
  function getBookingsForDay(day: Date): CalendarBooking[] {
    const k = cellKey(day);
    return bookings.filter((b) => dateOnlyKey(b.date) === k);
  }
  // Open enquiries and won-but-not-blocked events are different things to the
  // reader: the first is a maybe, the second is sold.
  // The hall filter, on the hall the lead is ABOUT. A sold event with no hall
  // recorded could be at any hall, so it stays visible in every hall's view;
  // an open enquiry with no hall is left out, and counted so the legend can
  // say so.
  const leads = React.useMemo(
    () => allLeads.filter((l) => !venueId || l.hall?.id === venueId || (l.wonNoBooking && !l.hall)),
    [allLeads, venueId]
  );
  const isWon = (l: CalendarLead) => !!l.wonNoBooking || !!l.wonOutside;
  const openLeads = React.useMemo(() => leads.filter((l) => !isWon(l)), [leads]);
  // Sold events with no booking: ours to block, plus those at an outside venue.
  const wonLeads = React.useMemo(() => leads.filter(isWon), [leads]);
  const onDay = (list: CalendarLead[], day: Date) => {
    const k = cellKey(day);
    return list.filter((l) => l.eventDate && istDayKey(l.eventDate) === k);
  };
  function getLeadsForDay(day: Date): CalendarLead[] {
    return onDay(openLeads, day);
  }
  function getWonForDay(day: Date): CalendarLead[] {
    return onDay(wonLeads, day);
  }
  // Counted for the month on screen (the page header can't: it is rendered
  // once, for the month the page opened on).
  const monthKey = format(currentDate, "yyyy-MM");
  const monthBookings = bookings.filter((b) => dateOnlyKey(b.date).startsWith(monthKey)).length;
  const inMonth = (l: CalendarLead) => !!l.eventDate && istDayKey(l.eventDate).startsWith(monthKey);
  const monthWon = wonLeads.filter((l) => inMonth(l) && l.wonNoBooking).length;
  const monthOutside = wonLeads.filter((l) => inMonth(l) && l.wonOutside).length;
  // The warning is about dates that can still be held: today onward.
  const upcomingWon = wonLeads.filter(
    (l) => inMonth(l) && l.wonNoBooking && istDayKey(l.eventDate as Date | string) >= todayKey
  ).length;
  const monthLeads = openLeads.filter(inMonth).length;
  const monthLeadsNoHall = openLeads.filter((l) => inMonth(l) && !l.hall).length;
  // Open enquiries this month that a hall filter leaves out for having no hall.
  const hiddenNoHall = venueId
    ? allLeads.filter((l) => !isWon(l) && inMonth(l) && !l.hall).length
    : 0;
  // The hall goes on the pill itself, on its own line (one line cut it off
  // after "Hos…"), so the grid answers "which hall?" without a click.
  const pillBody = (mark: string, l: CalendarLead) => (
    <>
      <span className="block truncate">
        {mark} {leadName(l)}
      </span>
      {l.hall && <span className="block truncate font-normal opacity-80">{shortHallName(l.hall.name)}</span>}
    </>
  );
  const hallTip = (l: CalendarLead) => (l.hall ? l.hall.name : "hall not chosen yet");
  function getBlackoutsForDay(day: Date): BlackoutDateEntry[] {
    const k = cellKey(day);
    return blackouts.filter((b) => dateOnlyKey(b.date) === k);
  }

  function handleDayClick(day: Date) {
    if (isSameMonth(day, currentDate)) setSelectedDay(day);
  }

  const venueLabel = venueId ? venues.find((v) => v.id === venueId)?.name : "All venues";

  return (
    <div className="space-y-4">
      {/* Toolbar: month nav + view toggle + venue filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 surface-glass rounded-2xl p-3">
        <div className="flex items-center gap-2 sm:gap-3">
          <Button variant="outline" size="icon" onClick={() => navigateMonth("prev")} disabled={isLoading}>
            <ChevronLeftIcon className="size-4" />
          </Button>
          <h2 className="min-w-[140px] text-center text-lede font-semibold tracking-[-0.01em] tabular-nums sm:min-w-[180px]">
            {format(currentDate, "MMMM yyyy")}
          </h2>
          <Button variant="outline" size="icon" onClick={() => navigateMonth("next")} disabled={isLoading}>
            <ChevronRightIcon className="size-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={goToday} disabled={isLoading}>
            Today
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View toggle */}
          <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-body">
            {([
              { k: "all", label: "Both" },
              { k: "bookings", label: "Bookings" },
              { k: "leads", label: "Leads" },
            ] as const).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => setView(opt.k)}
                className={cn(
                  "rounded-md px-3 py-1 font-medium transition-colors",
                  view === opt.k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Venue filter */}
          <select
            value={venueId}
            onChange={(e) => onVenueChange(e.target.value)}
            disabled={isLoading}
            className="h-9 rounded-lg border border-border bg-card px-3 text-body font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Filter by venue"
          >
            <option value="">All venues</option>
            {venues.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </div>
      </div>

      {/*
        Account for what the grid is not showing.

        Cancelled bookings are correctly hidden — they hold no slot. But hiding
        them without a word is how a month containing fifteen bookings renders
        three and reads as a broken calendar. The paid ones get their own, louder
        line: a cancelled booking with money against it is an event a customer
        has paid for that the system has forgotten, and it should never sit
        quietly behind a filter.
      */}
      {cancelledPaid > 0 && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-body">
          <span className="font-semibold text-destructive">
            {cancelledPaid} cancelled booking{cancelledPaid === 1 ? " has" : "s have"} money paid against{" "}
            {cancelledPaid === 1 ? "it" : "them"} this month.
          </span>{" "}
          <span className="text-foreground/80">
            Someone paid for an event that is no longer on the calendar. Open{" "}
            <Link href="/bookings?status=CANCELLED" className="font-medium underline">
              cancelled bookings
            </Link>{" "}
            to check {cancelledPaid === 1 ? "it" : "them"}.
          </span>
        </div>
      )}
      {cancelled > cancelledPaid && (
        <div className="rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-body text-muted-foreground">
          {cancelled - cancelledPaid} cancelled booking
          {cancelled - cancelledPaid === 1 ? " is" : "s are"} hidden this month.{" "}
          <Link href="/bookings?status=CANCELLED" className="font-medium underline">
            View cancelled
          </Link>
        </div>
      )}

      {/*
        Sold, but not on the booking list. Marking a lead Won does not block a
        slot, so these events have no booking; they are drawn on the grid and
        named here so nobody reads a sold date as free.
      */}
      {showBookings && upcomingWon > 0 && (
        <div className="rounded-lg border border-amber-300/70 bg-amber-50 px-4 py-2.5 text-body text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <span className="font-semibold">
            {upcomingWon} upcoming won event{upcomingWon === 1 ? " has" : "s have"} no slot blocked this month.
          </span>{" "}
          {upcomingWon === 1 ? "It is" : "They are"} shown with a dashed green outline. Open the lead and block the
          slot so the date is held.
        </div>
      )}

      {/* Legend, with this month's counts */}
      <div className="flex flex-wrap items-center gap-4 px-1 text-body text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-3 rounded border border-green-200 bg-green-100" /> Booked (slot blocked)
          <span className="numeric font-semibold text-foreground">{monthBookings}</span>
        </span>
        {leadsAvailable ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-3 rounded border border-dashed border-emerald-500 bg-emerald-50" /> Won, slot not blocked
              <span className="numeric font-semibold text-foreground">{monthWon}</span>
            </span>
            {monthOutside > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-3 rounded border border-dashed border-slate-400 bg-slate-50" /> Won, outside venue
                <span className="numeric font-semibold text-foreground">{monthOutside}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-3 rounded border border-dashed border-sky-300 bg-sky-50" /> Lead (enquiry, not booked)
              <span className="numeric font-semibold text-foreground">{monthLeads}</span>
              {monthLeadsNoHall > 0 && (
                <span>
                  (<span className="numeric">{monthLeadsNoHall}</span> with no hall chosen)
                </span>
              )}
              {hiddenNoHall > 0 && (
                <span>
                  · <span className="numeric">{hiddenNoHall}</span> more with no hall chosen, not shown for one hall
                </span>
              )}
            </span>
          </>
        ) : (
          <span>Leads and won events are not shown for your role.</span>
        )}
        {venueId && <span className="font-medium text-foreground/70">· Showing: {venueLabel}</span>}
      </div>

      {/* Calendar Grid */}
      <div
        className={cn(
          "overflow-hidden surface-glass rounded-[22px]",
          isLoading && "pointer-events-none opacity-60"
        )}
      >
        <div className="grid grid-cols-7 border-b bg-muted/30">
          {DAY_NAMES.map((day) => (
            <div
              key={day}
              // px-2 + 0.08em tracking makes "WED" ~46px inside a ~49px cell on
              // a 375px phone — one character of drift from clipping.
              className="px-0.5 py-2 text-center text-meta font-medium uppercase tracking-normal text-muted-foreground sm:px-2 sm:py-2.5 sm:text-meta sm:tracking-[0.08em]"
            >
              {day}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7">
          {allDays.map((day, i) => {
            const dayBookings = showBookings ? getBookingsForDay(day) : [];
            const dayLeads = showLeads ? getLeadsForDay(day) : [];
            // Sold events belong with the bookings, not with the maybes.
            const dayWon = showBookings ? getWonForDay(day) : [];
            const dayBlackouts = getBlackoutsForDay(day);
            const isCurrentMonth = isSameMonth(day, currentDate);
            const isTodayDate = cellKey(day) === todayKey;
            const isSelected = selectedDay ? isSameDay(day, selectedDay) : false;
            const hasBlackouts = dayBlackouts.length > 0;

            // Combine pills (bookings first, then leads), cap at 3.
            const pills: React.ReactNode[] = [];
            for (const b of dayBookings) {
              pills.push(
                <div
                  key={`b-${b.id}`}
                  className={cn(
                    "truncate rounded-md border px-1.5 py-[3px] text-meta font-medium leading-tight",
                    STATUS_PILL_COLORS[b.status] || "bg-muted text-muted-foreground"
                  )}
                  title={`Booking: ${b.eventName} (${b.venue.name})`}
                >
                  {b.eventName}
                </div>
              );
            }
            for (const l of dayWon) {
              pills.push(
                <div
                  key={`w-${l.id}`}
                  className={cn(
                    "rounded-md border border-dashed px-1.5 py-[3px] text-meta font-medium leading-tight",
                    l.wonOutside
                      ? "border-slate-400 bg-slate-50 text-slate-700"
                      : "border-emerald-500 bg-emerald-50 text-emerald-800"
                  )}
                  title={`${l.wonOutside ? "Won, at an outside venue" : "Won, slot not blocked"}: ${leadName(l)} (${hallTip(l)})`}
                >
                  {pillBody("✓", l)}
                </div>
              );
            }
            for (const l of dayLeads) {
              pills.push(
                <div
                  key={`l-${l.id}`}
                  className="rounded-md border border-dashed border-sky-300 bg-sky-50 px-1.5 py-[3px] text-meta font-medium leading-tight text-sky-700"
                  title={`Lead: ${leadName(l)} (${hallTip(l)})`}
                >
                  {pillBody("◦", l)}
                </div>
              );
            }
            const hiddenCount = pills.length - 3;

            return (
              <div
                key={i}
                className={cn(
                  // A 7-column month grid gives each cell ~49px on a 375px
                  // phone, so a 124px-tall cell is mostly empty and the event
                  // pills truncate to 2-3 useless characters. Below `sm` the
                  // cell shrinks and shows dots instead (see below); the full
                  // desktop cell is unchanged from `sm` up.
                  "relative min-h-[68px] cursor-pointer border-b border-r p-1 transition-colors sm:min-h-[124px] sm:p-2",
                  !isCurrentMonth && "bg-muted/30",
                  isCurrentMonth && "hover:bg-accent/40",
                  isSelected && "bg-indigo-50 ring-1 ring-inset ring-indigo-200",
                  hasBlackouts && isCurrentMonth && "bg-red-50/40",
                  (i + 1) % 7 === 0 && "border-r-0"
                )}
                onClick={() => handleDayClick(day)}
              >
                <div className="mb-1 flex items-center justify-between sm:mb-1.5">
                  <span
                    className={cn(
                      "inline-flex size-6 items-center justify-center text-detail tabular-nums sm:size-7 sm:text-body",
                      !isCurrentMonth && "text-muted-foreground/40",
                      isCurrentMonth && "font-medium text-foreground",
                      isTodayDate &&
                        "rounded-full bg-indigo-600 font-semibold text-white"
                    )}
                  >
                    {format(day, "d")}
                  </span>
                  {/* How many enquiries have come for this date. Counted from
                      the whole day, not from the three pills that fit. */}
                  {isCurrentMonth && dayLeads.length > 0 && (
                    <span
                      className="hidden rounded-full bg-sky-100 px-1.5 py-px text-meta font-semibold text-sky-700 sm:inline"
                      title={`${dayLeads.length} enquir${dayLeads.length === 1 ? "y" : "ies"} for this date`}
                    >
                      <span className="numeric">{dayLeads.length}</span> lead{dayLeads.length === 1 ? "" : "s"}
                    </span>
                  )}
                  {hasBlackouts && isCurrentMonth && (
                    <>
                      {/* "Blocked" doesn't fit a 49px cell — a dot stands in. */}
                      <span
                        className="size-1.5 rounded-full bg-destructive sm:hidden"
                        aria-label="Blocked"
                      />
                      <span className="hidden text-meta font-semibold uppercase tracking-wide text-red-500 sm:inline">
                        Blocked
                      </span>
                    </>
                  )}
                </div>

                {isCurrentMonth && (
                  <>
                    {/* Mobile: dot density — tap the day to read the detail
                        panel below, which already lists every event in full. */}
                    <div className="flex flex-wrap items-center gap-0.5 sm:hidden">
                      {dayBookings.slice(0, 4).map((b) => (
                        <span
                          key={`d-b-${b.id}`}
                          className="size-1.5 rounded-full bg-success"
                        />
                      ))}
                      {/* sky matches the "Lead (enquiry)" legend swatch above —
                          there is no semantic token for the lead hue. */}
                      {dayWon.slice(0, 4 - Math.min(4, dayBookings.length)).map((l) => (
                        <span
                          key={`d-w-${l.id}`}
                          className={cn(
                            "size-1.5 rounded-full border",
                            l.wonOutside ? "border-slate-500 bg-slate-200" : "border-emerald-600 bg-emerald-200"
                          )}
                        />
                      ))}
                      {dayLeads.slice(0, Math.max(0, 4 - dayBookings.length - dayWon.length)).map((l) => (
                        <span
                          key={`d-l-${l.id}`}
                          className="size-1.5 rounded-full bg-sky-400"
                        />
                      ))}
                      {pills.length > 4 && (
                        <span className="text-meta font-medium leading-none text-muted-foreground">
                          +{pills.length - 4}
                        </span>
                      )}
                    </div>
                    <div className="hidden space-y-1 sm:block">
                      {pills.slice(0, 3)}
                      {hiddenCount > 0 && (
                        <div className="pl-1 text-meta font-medium text-muted-foreground">
                          +{hiddenCount} more
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Day Detail Panel */}
      <DayDetailPanel
        selectedDay={selectedDay}
        bookings={selectedDay ? getBookingsForDay(selectedDay) : []}
        leads={selectedDay ? getLeadsForDay(selectedDay) : []}
        wonLeads={selectedDay ? getWonForDay(selectedDay) : []}
        blackouts={selectedDay ? getBlackoutsForDay(selectedDay) : []}
        lapsedHolds={selectedDay ? lapsedHolds.filter((b) => dateOnlyKey(b.date) === cellKey(selectedDay)) : []}
        onClose={() => setSelectedDay(null)}
        onBookSlot={(timeSlot) => {
          if (selectedDay) {
            const dateStr = format(selectedDay, "yyyy-MM-dd");
            router.push(`/bookings/new?date=${dateStr}&timeSlot=${timeSlot}`);
          }
        }}
      />
    </div>
  );
}

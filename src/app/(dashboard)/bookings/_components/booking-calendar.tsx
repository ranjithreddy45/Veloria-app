"use client";

import * as React from "react";
import { addMonths, format } from "date-fns";

import { getBookingsForCalendar, getBlackoutDates, getLeadsForCalendar } from "@/actions/booking.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { dayKeyToDate, istDayKey, shiftDayKey } from "@/lib/crm/ist-month";
import { countByHall } from "@/lib/crm/lead-hall";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
import { defaultDayKey, monthGrid, monthOfKey } from "./calendar-days";
import { buildEvents, countEvents, dateOnlyKey, daySlots, groupByDay } from "./calendar-events";
import { CalendarHeading } from "./calendar-heading";
import { CalendarHelp } from "./calendar-help";
import { CalendarLegend, CalendarToolbar } from "./calendar-toolbar";
import {
  CALENDAR_LAYOUTS,
  EVENT_KINDS,
  type BlackoutDateEntry,
  type CalendarBooking,
  type CalendarLayout,
  type CalendarLead,
  type EventKind,
  type VenueOption,
} from "./calendar-types";
import { DayCard } from "./day-card";
import { ListView } from "./list-view";
import { MonthGrid } from "./month-grid";
import { NeedsAttentionCard } from "./needs-attention-card";
import { WeekView } from "./week-view";

// ============================================================
// The booking calendar (the owner's design, 1 Jan 2027).
// ------------------------------------------------------------
// This file holds the state and the data; the drawing is in its parts:
//
//   CalendarHeading     title, hall filter, Filters, "New booking" split button
//   CalendarToolbar     previous / next, month picker, Today, Month | Week | List
//   CalendarLegend      the month's counts
//   MonthGrid           the month, chips on a wide card and dots on a phone
//   WeekView, ListView  the same loaded month as a week or a dated list
//   DayCard             the picked day: its schedule and its slots
//   NeedsAttentionCard  won deals with no slot, paid cancellations
//   CalendarHelp        "Help & shortcuts"
//
// The data is what it always was: one month of bookings, leads and blackout
// dates from the same three server actions, loaded again when the month or
// the hall changes. Week, List and Filters only re-draw what is loaded.
//
// Days are day keys ("YYYY-MM-DD") throughout. A booking or blackout date is
// a calendar date saved as UTC midnight; a lead's event date is an instant
// saved at India midnight; today is India's today, on the server pass too.
// ============================================================

interface BookingCalendarProps {
  initialBookings: CalendarBooking[];
  initialLeads: CalendarLead[];
  /** False when the viewer's role cannot read leads (the lead feed was refused). */
  leadsAvailable?: boolean;
  initialBlackouts: BlackoutDateEntry[];
  venues: VenueOption[];
  initialMonth: number;
  initialYear: number;
  /** Cancelled bookings in the initial month: hidden from the grid, counted here. */
  initialCancelled: number;
  /** Of those, how many have money against them. */
  initialCancelledPaid: number;
  /**
   * Lapsed holds in the initial month (window passed, no money against them).
   * Not in initialBookings, because they no longer occupy their slot; the day
   * card names each on the slot it used to block.
   */
  initialLapsedHolds?: CalendarBooking[];
  /** yyyy-mm-dd from the address (?date=): open on that day's month with the day picked. */
  initialDay?: string | null;
  /** A hall id from the address (?venue=): start on that hall. */
  initialVenueId?: string | null;
  /** The viewer holds bookings:create: "New booking", "+" on the day card, Book on a free slot. */
  canCreateBooking: boolean;
  /** The viewer may open the blackout dates page (bookings:blackout or settings:venues). */
  canManageBlackouts: boolean;
}

/** The kinds someone without lead access can see at all. */
const KINDS_WITHOUT_LEADS: readonly EventKind[] = ["confirmed", "blocked"];

const isWon = (lead: CalendarLead) => !!lead.wonNoBooking || !!lead.wonOutside;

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
  canCreateBooking,
  canManageBlackouts,
}: BookingCalendarProps) {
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
  // not print "0 needs slot, 0 enquiries" as if it had counted.
  const [leadsAvailable, setLeadsAvailable] = React.useState(leadsAvailableInitially);
  const [blackouts, setBlackouts] = React.useState<BlackoutDateEntry[]>(initialBlackouts);
  // The day the day card shows. Null = nobody picked one: today, or the 1st
  // of a month that is not this month.
  const [selectedKey, setSelectedKey] = React.useState<string | null>(initialDay);
  const [isLoading, setIsLoading] = React.useState(false);
  const [layout, setLayout] = useRememberedState<CalendarLayout>("booking-calendar:layout", "month", {
    accept: (v) => CALENDAR_LAYOUTS.includes(v),
  });
  // The kinds switched off in Filters. Nothing is off to begin with.
  const [hidden, setHidden] = useRememberedState<EventKind[]>("booking-calendar:hidden", [], {
    accept: (v) => Array.isArray(v) && v.every((kind) => EVENT_KINDS.includes(kind)),
  });
  const [venueId, setVenueId] = useRememberedState<string>("booking-calendar:venue", "", {
    accept: (v) => v === "" || venues.some((venue) => venue.id === v),
  });
  // The month and venue the data on screen was loaded for. It starts as what
  // the server sent: this month, every venue.
  const loadedFor = React.useRef(`${initialYear}-${initialMonth}|`);
  const cardRef = React.useRef<HTMLElement>(null);
  const railRef = React.useRef<HTMLDivElement>(null);

  // A day or hall in the address wins over what was remembered: the person
  // clicked a link to see exactly that (the dashboard's events and hall grid).
  React.useEffect(() => {
    if (initialDay) {
      const { year, month } = monthOfKey(initialDay);
      setCurrentDate(new Date(year, month - 1, 1));
      setSelectedKey(initialDay);
      // The link counted every hall and both bookings and won events, so a
      // remembered hall or a switched-off kind must not narrow what it opens.
      setVenueId(initialVenueId ?? "");
      setHidden([]);
      // The old page opened the day's panel over the calendar. Here the day
      // card does that job, so it must be in view: the Month layout puts it
      // straight under the grid (a remembered List would push it a month of
      // rows down), and where it sits under the calendar (a phone) the page
      // moves to it. Beside the calendar (a laptop) nothing moves.
      setLayout("month");
      // Two frames: the first lets the Month layout be drawn, so the measure is of what is on screen.
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          const rail = railRef.current;
          const card = cardRef.current;
          if (rail && card && rail.getBoundingClientRect().top >= card.getBoundingClientRect().bottom) {
            rail.scrollIntoView({ block: "start" });
          }
        });
      });
      return () => cancelAnimationFrame(frame);
    }
    if (initialVenueId) setVenueId(initialVenueId);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the address the page opened with
  }, [initialDay, initialVenueId]);

  // The grid hides cancelled bookings on purpose; these make that visible so a
  // sparse month reads as "12 were cancelled" rather than "the calendar is broken".
  const [cancelled, setCancelled] = React.useState(initialCancelled);
  const [cancelledPaid, setCancelledPaid] = React.useState(initialCancelledPaid);
  // Lapsed holds no longer occupy their slot, so they are not in `bookings`;
  // the day card names each on the slot it used to block.
  const [lapsedHolds, setLapsedHolds] = React.useState<CalendarBooking[]>(initialLapsedHolds ?? []);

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

  // A remembered month or venue comes back without going through the handlers
  // below, so load for it here the way they do. They load first, so this
  // never fetches a second time after a click.
  React.useEffect(() => {
    const shown = `${currentDate.getFullYear()}-${currentDate.getMonth() + 1}|${venueId}`;
    if (shown !== loadedFor.current) void loadData(currentDate, venueId);
  }, [currentDate, venueId, loadData]);

  // ---- The month, today and the picked day, as keys ---------------------------------
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth() + 1;
  const monthKey = format(currentDate, "yyyy-MM");
  const monthLabel = format(currentDate, "MMMM yyyy");
  const todayKey = istDayKey(new Date()); // India's today, on the server pass too
  const dayKey = selectedKey?.startsWith(monthKey) ? selectedKey : defaultDayKey(monthKey, todayKey);
  const weeks = React.useMemo(() => monthGrid(year, month), [year, month]);

  // ---- Moving about -------------------------------------------------------------------
  function showMonth(y: number, m: number, pick: string | null) {
    const first = new Date(y, m - 1, 1);
    setCurrentDate(first);
    setSelectedKey(pick);
    void loadData(first, venueId);
  }

  /** Pick a day. A day of another month opens that month with the day picked. */
  function selectDay(key: string) {
    if (key.startsWith(monthKey)) {
      setSelectedKey(key);
      return;
    }
    // One month loads at a time; a second request would race the first.
    if (isLoading) return;
    const target = monthOfKey(key);
    showMonth(target.year, target.month, key);
  }

  /** Previous / next: a week in the Week view, a month otherwise. */
  function step(direction: -1 | 1) {
    if (layout === "week") {
      selectDay(shiftDayKey(dayKey, 7 * direction));
      return;
    }
    const next = addMonths(currentDate, direction);
    showMonth(next.getFullYear(), next.getMonth() + 1, null);
  }

  function goToday() {
    const today = monthOfKey(todayKey);
    showMonth(today.year, today.month, todayKey);
  }

  function onVenueChange(v: string) {
    setVenueId(v);
    void loadData(currentDate, v);
  }

  function toggleKind(kind: EventKind, show: boolean) {
    setHidden((now) => (show ? now.filter((k) => k !== kind) : now.includes(kind) ? now : [...now, kind]));
  }

  /** "Needs attention" → the month as a list, with only the won deals that still need a slot. */
  function showWonWithoutSlot() {
    setLayout("list");
    setHidden(EVENT_KINDS.filter((kind) => kind !== "needsSlot"));
    // Bring the top of the list into view when it is not (on a phone this card
    // is under the calendar). "nearest" showed the END of a long list instead.
    const card = cardRef.current;
    if (card) {
      const top = card.getBoundingClientRect().top;
      if (top < 72 || top > window.innerHeight * 0.6) card.scrollIntoView({ block: "start" });
    }
  }

  // ---- What is on the calendar --------------------------------------------------------
  // The hall filter, on the hall the lead is ABOUT. A sold event with no hall
  // recorded could be at any hall, so it stays visible in every hall's view;
  // an open enquiry with no hall is left out, and counted so the legend can
  // say so.
  const leads = React.useMemo(
    () =>
      leadsAvailable
        ? allLeads.filter((l) => !venueId || l.hall?.id === venueId || (l.wonNoBooking && !l.hall))
        : [],
    [allLeads, venueId, leadsAvailable]
  );
  // Bookings come back for the chosen hall; blackout dates come back for every
  // hall, so one hall's view keeps only its own.
  const hallBlackouts = React.useMemo(
    () => (venueId ? blackouts.filter((b) => b.venue.id === venueId) : blackouts),
    [blackouts, venueId]
  );
  // Counted for the month on screen (while a new month loads, the old month's
  // rows are still in state; they are not this month's).
  const events = React.useMemo(
    () =>
      buildEvents({
        bookings,
        leads,
        blackouts: hallBlackouts,
        blackoutHref: canManageBlackouts ? "/bookings/blackouts" : null,
      }).filter((e) => e.dayKey.startsWith(monthKey)),
    [bookings, leads, hallBlackouts, canManageBlackouts, monthKey]
  );
  const counts = React.useMemo(() => countEvents(events), [events]);
  const kinds = leadsAvailable ? EVENT_KINDS : KINDS_WITHOUT_LEADS;
  const hiddenNow = React.useMemo(() => hidden.filter((kind) => kinds.includes(kind)), [hidden, kinds]);
  // Filters narrows the grid, the week and the list. The day card lists the whole day.
  const eventsByDay = React.useMemo(
    () => groupByDay(events.filter((e) => !hiddenNow.includes(e.kind))),
    [events, hiddenNow]
  );

  // The warning is about dates that can still be held: today onward.
  const upcomingWon = events.filter((e) => e.variant === "wonNoSlot" && e.dayKey >= todayKey).length;
  const enquiriesNoHall = events.filter((e) => e.variant === "enquiry" && !e.hall).length;
  // Open enquiries this month that a hall filter leaves out for having no hall.
  const enquiriesLeftOut =
    venueId && leadsAvailable
      ? allLeads.filter((l) => !isWon(l) && !l.hall && !!l.eventDate && istDayKey(l.eventDate).startsWith(monthKey)).length
      : 0;

  // ---- The picked day -------------------------------------------------------------------
  const dayEvents = events.filter((e) => e.dayKey === dayKey);
  const daySlotState = daySlots({
    bookings: bookings.filter((b) => dateOnlyKey(b.date) === dayKey),
    blackouts: hallBlackouts.filter((b) => dateOnlyKey(b.date) === dayKey),
    lapsedHolds: lapsedHolds.filter((b) => dateOnlyKey(b.date) === dayKey),
  });
  const dayLapsedHolds = lapsedHolds.filter((b) => dateOnlyKey(b.date) === dayKey);
  const dayEnquiriesByHall = countByHall(
    leads.filter((l) => !isWon(l) && !!l.eventDate && istDayKey(l.eventDate) === dayKey)
  );

  return (
    <div className="@container/page space-y-4 @min-[700px]/page:space-y-6">
      <CalendarHeading
        venues={venues}
        venueId={venueId}
        onVenueChange={onVenueChange}
        loading={isLoading}
        kinds={kinds}
        hidden={hiddenNow}
        onToggleKind={toggleKind}
        onShowAll={() => setHidden([])}
        canCreate={canCreateBooking}
        canManageBlackouts={canManageBlackouts}
        dayKey={dayKey}
        dayLabel={format(dayKeyToDate(dayKey), "d MMMM")}
      />

      <div className="grid items-start gap-4 @min-[700px]/page:gap-5 @min-[1060px]/page:grid-cols-[minmax(0,1fr)_322px] @min-[1060px]/page:gap-6">
        {/* One card: the month and its views, the legend, then the days */}
        <section
          ref={cardRef}
          aria-label="Calendar"
          className={`${LOOK_CARD} @container/cal min-w-0 scroll-mt-24 overflow-hidden`}
        >
          <CalendarToolbar
            monthLabel={monthLabel}
            year={year}
            month={month}
            layout={layout}
            onLayout={setLayout}
            onStep={step}
            onPickMonth={(y, m) => showMonth(y, m, null)}
            onToday={goToday}
            loading={isLoading}
          />
          <CalendarLegend
            counts={counts}
            leadsAvailable={leadsAvailable}
            hidden={hiddenNow}
            enquiriesNoHall={enquiriesNoHall}
            enquiriesLeftOut={enquiriesLeftOut}
            blackoutLink={canManageBlackouts}
            onShowAll={() => setHidden([])}
          />
          {layout === "month" && (
            <MonthGrid
              label={monthLabel}
              weeks={weeks}
              eventsByDay={eventsByDay}
              todayKey={todayKey}
              selectedKey={dayKey}
              onSelect={selectDay}
              loading={isLoading}
            />
          )}
          {layout === "week" && (
            <WeekView
              selectedKey={dayKey}
              monthKey={monthKey}
              eventsByDay={eventsByDay}
              todayKey={todayKey}
              onSelect={selectDay}
              loading={isLoading}
            />
          )}
          {layout === "list" && (
            <ListView
              label={monthLabel}
              monthKey={monthKey}
              eventsByDay={eventsByDay}
              todayKey={todayKey}
              selectedKey={dayKey}
              onSelect={selectDay}
              loading={isLoading}
              filtered={hiddenNow.length > 0}
            />
          )}
        </section>

        {/* The right rail on a laptop; under the calendar on a phone */}
        <div
          ref={railRef}
          className="grid min-w-0 scroll-mt-20 items-start gap-4 @min-[700px]/page:grid-cols-2 @min-[700px]/page:gap-5 @min-[1060px]/page:grid-cols-1"
        >
          <DayCard
            dayKey={dayKey}
            todayKey={todayKey}
            events={dayEvents}
            slots={daySlotState}
            lapsedHolds={dayLapsedHolds}
            enquiriesByHall={dayEnquiriesByHall}
            canBook={canCreateBooking}
            onStepDay={(direction) => selectDay(shiftDayKey(dayKey, direction))}
            loading={isLoading}
          />
          <NeedsAttentionCard
            wonWithoutSlot={leadsAvailable ? upcomingWon : null}
            onShowWonWithoutSlot={showWonWithoutSlot}
            paidCancellations={cancelledPaid}
            otherCancelled={Math.max(0, cancelled - cancelledPaid)}
          />
        </div>
      </div>

      <footer className="flex justify-end">
        <CalendarHelp leadsAvailable={leadsAvailable} />
      </footer>
    </div>
  );
}

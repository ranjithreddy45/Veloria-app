"use client";

import * as React from "react";
import Link from "next/link";
import { format } from "date-fns";
import {
  AlertTriangleIcon,
  CalendarCheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MapPinIcon,
  PlusIcon,
  UsersRoundIcon,
} from "lucide-react";

import { dayKeyToDate } from "@/lib/crm/ist-month";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import type { DaySlots } from "./calendar-events";
import { COUNT_CHIP, FOCUS, RAIL_TITLE, TONE } from "./calendar-look";
import type { CalendarBooking, CalendarEvent } from "./calendar-types";
import { EventPill } from "./event-row";

// ============================================================
// The day card: the right rail on a laptop, under the grid on a phone.
// ------------------------------------------------------------
// It always shows one day (the one picked on the grid; today to begin with):
//   - a banner with the weekday and the date, and previous / next day;
//   - "Day schedule": every booking, won deal, enquiry and blocked date on
//     that day, each opening its record. The "+" starts a booking on the day.
//   - "Find available slots": what is booked, blocked and still free in each
//     slot of the day, with a Book button on the free ones.
// The Filters button does not narrow this card: it lists the whole day.
// ============================================================

interface DayCardProps {
  /** The day shown, "YYYY-MM-DD". */
  dayKey: string;
  todayKey: string;
  /** Everything on the day, in calendar order. */
  events: readonly CalendarEvent[];
  /** The day's slots: booked, blocked or free. */
  slots: DaySlots;
  /** Lapsed holds on the day: unpaid, window passed, so their slot is free again. */
  lapsedHolds: readonly CalendarBooking[];
  /** The day's open enquiries counted per hall, biggest first. */
  enquiriesByHall: readonly { name: string | null; count: number }[];
  /** bookings:create. */
  canBook: boolean;
  onStepDay: (direction: -1 | 1) => void;
  loading: boolean;
}

const BANNER_ARROW = `inline-grid size-10 place-items-center rounded-[9px] bg-white/85 text-[#6a1a3e] shadow-[0_1px_3px_#5a1a3829] transition-colors hover:bg-white disabled:pointer-events-none disabled:opacity-60 dark:bg-black/40 dark:text-[#fbe3ec] dark:hover:bg-black/55 @min-[700px]/page:size-7 ${FOCUS}`;

export function DayCard({
  dayKey,
  todayKey,
  events,
  slots,
  lapsedHolds,
  enquiriesByHall,
  canBook,
  onStepDay,
  loading,
}: DayCardProps) {
  const [slotsOpen, setSlotsOpen] = React.useState(false);
  const slotsId = React.useId();
  const date = dayKeyToDate(dayKey);
  const isToday = dayKey === todayKey;
  const has = (variant: CalendarEvent["variant"]) => events.some((e) => e.variant === variant);

  return (
    <section aria-label={`Day schedule for ${format(date, "EEEE d MMMM yyyy")}`} className={`${LOOK_CARD} min-w-0 overflow-hidden`}>
      {/*
        The banner: the palace picture under a rose tint. Decoration only.
        Three layers, bottom to top: the picture in grey, multiplied into the
        pale rose ground; a rose layer in the "color" blend, which gives every
        grey its hue (multiply alone leaves a grey photograph: the ground is
        too pale to tint it); then a fade from the left so the date is read on
        clean rose. In the dark the plum ground tints the picture by itself.
      */}
      <div className="relative isolate min-h-[80px] overflow-hidden bg-[#f9e8ee] px-3.5 pb-4 pt-4 dark:bg-[#3b1e2d] @min-[700px]/page:min-h-[112px] @min-[700px]/page:px-[22px] @min-[700px]/page:pb-5 @min-[700px]/page:pt-[26px]">
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-[url(/dashboard/mission-palace.webp)] bg-cover bg-[position:86%_58%] opacity-45 mix-blend-multiply grayscale dark:opacity-40 dark:mix-blend-soft-light"
        />
        <div aria-hidden className="absolute inset-0 -z-10 bg-[#b83a6e] opacity-40 mix-blend-color dark:hidden" />
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,#f9e8ee_0%,#f9e8eee6_34%,#f9e8ee59_68%,#f9e8ee1f_100%)] dark:bg-[linear-gradient(90deg,#3b1e2d_0%,#3b1e2de6_34%,#3b1e2d59_68%,#3b1e2d1f_100%)]"
        />
        <h2 className="min-w-0 pr-[104px] @min-[700px]/page:pr-0">
          <span className="block text-[11.5px] font-bold uppercase leading-none tracking-[0.11em] text-primary">
            {format(date, "EEEE")}
            {isToday && <span className="sr-only">, today</span>}
          </span>
          <span className="mt-1.5 block whitespace-nowrap text-[27px] font-[560] leading-none tracking-[-0.035em] text-[#6a1a3e] [font-family:var(--brand-serif)] [font-optical-sizing:auto] dark:text-[#fbe3ec] @min-[700px]/page:mt-2.5 @min-[700px]/page:text-[31px]">
            {format(date, "d MMMM")}
            <span className="sr-only"> {format(date, "yyyy")}</span>
          </span>
        </h2>
        <div className="absolute right-3 top-3 flex gap-1.5 @min-[700px]/page:right-4 @min-[700px]/page:top-4 @min-[700px]/page:gap-2">
          <button type="button" aria-label="Previous day" className={BANNER_ARROW} onClick={() => onStepDay(-1)} disabled={loading}>
            <ChevronLeftIcon className="size-4" aria-hidden />
          </button>
          <button type="button" aria-label="Next day" className={BANNER_ARROW} onClick={() => onStepDay(1)} disabled={loading}>
            <ChevronRightIcon className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <div
        aria-busy={loading}
        className={cn("px-3.5 pb-4 pt-4 @min-[700px]/page:px-[22px] @min-[700px]/page:pb-[18px] @min-[700px]/page:pt-5", loading && "opacity-60")}
      >
        <div className="flex items-center gap-2.5">
          <h3 className={RAIL_TITLE}>Day schedule</h3>
          <span className={COUNT_CHIP} aria-label={`${events.length} on this day`}>
            {events.length}
          </span>
          {canBook && (
            <Link
              href={`/bookings/new?date=${dayKey}`}
              aria-label={`New booking on ${format(date, "d MMMM")}`}
              title={`New booking on ${format(date, "d MMMM")}`}
              className={cn(
                "ml-auto inline-grid size-10 shrink-0 place-items-center rounded-[9px] border border-border bg-card text-primary shadow-[0_1px_2px_#34202808] transition-colors hover:border-primary hover:bg-primary/5 @min-[700px]/page:size-7",
                FOCUS
              )}
            >
              <PlusIcon className="size-[17px]" aria-hidden />
            </Link>
          )}
        </div>

        {events.length === 0 ? (
          <p className="py-6 text-[13.5px] leading-relaxed text-muted-foreground">
            Nothing on this day yet.{canBook ? " Use + to start a booking." : ""}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {events.map((event) => (
              <ScheduleEntry key={event.id} event={event} />
            ))}
          </ul>
        )}

        {/* What the amber and slate entries mean, said once. */}
        {(has("wonNoSlot") || has("wonOutside")) && (
          <div className="mt-1 space-y-1 border-t border-border pt-3 text-[12.5px] leading-relaxed text-muted-foreground">
            {has("wonNoSlot") && (
              <p>
                <span className="font-semibold text-[#855506] dark:text-amber-200">Needs slot:</span> sold, but no slot
                is blocked, so the date still shows as available. Open the lead to block the slot.
              </p>
            )}
            {has("wonOutside") && (
              <p>
                <span className="font-semibold text-slate-700 dark:text-slate-200">Outside venue:</span> sold at a hall
                that is not ours, so there is no slot of ours to block.
              </p>
            )}
          </div>
        )}

        {/* The same enquiries, counted per hall. */}
        {enquiriesByHall.length > 0 && (
          <div className="mt-3 border-t border-border pt-3">
            <p className="text-[12px] font-semibold text-muted-foreground">Enquiries by hall</p>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
              Not booked yet. These people have asked about this date.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {enquiriesByHall.map((h) => (
                <span
                  key={h.name ?? "none"}
                  title={h.name ?? undefined}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium",
                    h.name ? TONE.enquiry.pill : TONE.wonNoSlot.pill
                  )}
                >
                  <span className="min-w-0 truncate">{h.name ?? "Hall not chosen"}</span>
                  <span className="shrink-0 font-bold tabular-nums">{h.count}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Holds that ran out unpaid: their slot is free again until the release job cancels them. */}
        {lapsedHolds.length > 0 && (
          <div className="mt-3 border-t border-border pt-3">
            <p className="text-[12px] font-semibold text-muted-foreground">Lapsed holds (unpaid, slot free)</p>
            <ul className="mt-1">
              {lapsedHolds.map((b) => (
                <li key={b.id}>
                  <Link
                    href={`/bookings/${b.id}`}
                    className={cn(
                      "group flex min-h-10 items-center gap-2 rounded-md text-[13px] text-foreground hover:text-primary",
                      FOCUS
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {b.eventName} · <span className="tabular-nums text-muted-foreground">{b.bookingNumber}</span>
                    </span>
                    <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        <button
          type="button"
          aria-expanded={slotsOpen}
          aria-controls={slotsId}
          onClick={() => setSlotsOpen(!slotsOpen)}
          className={cn(
            "mt-2.5 inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-[10px] border border-primary/25 bg-primary/[0.035] text-[13.5px] font-bold text-primary transition-colors hover:border-primary/50 hover:bg-primary/[0.07] dark:border-primary/35 dark:bg-primary/10",
            FOCUS
          )}
        >
          <CalendarCheckIcon className="size-[17px]" aria-hidden />
          Find available slots
        </button>

        <div id={slotsId} hidden={!slotsOpen}>
          {slotsOpen && <DaySlotsPanel dayKey={dayKey} slots={slots} canBook={canBook} />}
        </div>
      </div>
    </section>
  );
}

// ---- One entry of the day schedule ---------------------------------------------------

function ScheduleEntry({ event }: { event: CalendarEvent }) {
  const isLead = event.variant === "enquiry" || event.variant === "wonNoSlot" || event.variant === "wonOutside";
  const body = (
    <>
      <span className={cn("w-[3px] shrink-0 self-stretch rounded-full", TONE[event.variant].dot)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 text-[12.5px] leading-snug">
          <span className="font-semibold text-foreground">{event.slotLabel ?? "Time not set"}</span>
          {event.slotHours && (
            <>
              <span className="h-3 w-px bg-border" aria-hidden />
              <span className="text-muted-foreground">{event.slotHours}</span>
            </>
          )}
        </span>
        <span className="mt-1 block text-[16px] font-bold leading-snug tracking-[-0.012em] text-foreground transition-colors [overflow-wrap:anywhere] group-hover:text-primary">
          {event.title}
        </span>
        {event.hall ? (
          <span className="mt-1 flex items-center gap-1.5 text-[13.5px] leading-snug text-muted-foreground" title={event.hallFull ?? undefined}>
            <MapPinIcon className="size-[15px] shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              {event.hall}
              {event.hallNote && <span className="opacity-80"> ({event.hallNote})</span>}
            </span>
          </span>
        ) : (
          isLead && (
            <span className="mt-1 flex items-center gap-1.5 text-[13.5px] font-medium leading-snug text-amber-700 dark:text-amber-300">
              <MapPinIcon className="size-[15px] shrink-0" aria-hidden />
              Hall not chosen
            </span>
          )
        )}
        <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
          <EventPill event={event} />
          {event.guests !== null && (
            <span className="inline-flex items-center gap-1.5">
              <UsersRoundIcon className="size-[15px]" aria-hidden />
              <span className="tabular-nums">{event.guests.toLocaleString("en-IN")}</span>
              <span className="sr-only">guests</span>
            </span>
          )}
          {event.stage && <span>{event.stage}</span>}
          {isLead && event.eventType && <span>{event.eventType}</span>}
          {event.reference && <span className="tabular-nums">{event.reference}</span>}
        </span>
      </span>
      {event.href && (
        <ChevronRightIcon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
          aria-hidden
        />
      )}
    </>
  );
  const box = "group flex gap-3 rounded-lg py-3.5";
  return (
    <li>
      {event.href ? (
        <Link href={event.href} className={cn(box, FOCUS)}>
          {body}
        </Link>
      ) : (
        <div className={box}>{body}</div>
      )}
    </li>
  );
}

// ---- The day's slots ---------------------------------------------------------------------

const SLOT_STATE = {
  free: "bg-[#e3f4ec] text-[#17684b] dark:bg-emerald-400/15 dark:text-emerald-200",
  booked: "bg-muted text-muted-foreground",
  blocked: "bg-rose-100 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200",
} as const;

function DaySlotsPanel({ dayKey, slots, canBook }: { dayKey: string; slots: DaySlots; canBook: boolean }) {
  const { fullDayBooking, fullDayBlackout } = slots;
  return (
    <div className="mt-3 space-y-2.5">
      <p className="text-[12.5px] leading-relaxed text-muted-foreground">
        What is booked, blocked and still free on this date.
      </p>

      {fullDayBlackout && (
        <div className="flex items-start gap-2.5 rounded-[10px] border border-rose-200 bg-rose-50 p-3 dark:border-rose-400/30 dark:bg-rose-400/10">
          <AlertTriangleIcon className="mt-0.5 size-[18px] shrink-0 text-rose-600 dark:text-rose-300" aria-hidden />
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-rose-900 dark:text-rose-100">Blocked for the whole day</p>
            <p className="mt-0.5 text-[12.5px] leading-snug text-rose-800 dark:text-rose-200">
              {fullDayBlackout.venue.name}
              {fullDayBlackout.reason && ` · ${fullDayBlackout.reason}`}
            </p>
          </div>
        </div>
      )}

      {fullDayBooking ? (
        // A full-day booking takes every slot, so there is nothing to list under it.
        <Link
          href={`/bookings/${fullDayBooking.id}`}
          className={cn("group flex items-center gap-3 rounded-[10px] border border-border p-3 transition-colors hover:border-primary/40", FOCUS)}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[12px] font-semibold text-muted-foreground">Full day booking: every slot is taken</span>
            <span className="mt-0.5 block truncate text-[13.5px] font-semibold text-foreground">{fullDayBooking.eventName}</span>
            <span className="block truncate text-[12.5px] text-muted-foreground">
              {fullDayBooking.venue.name} · <span className="tabular-nums">{fullDayBooking.guestCount.toLocaleString("en-IN")}</span>{" "}
              guests
            </span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
        </Link>
      ) : (
        <ul className="space-y-2">
          {slots.slots.map((slot) => {
            const state = slot.available ? "free" : slot.blackout ? "blocked" : "booked";
            return (
              <li
                key={slot.key}
                className={cn(
                  "rounded-[10px] border p-3",
                  state === "free"
                    ? "border-[#bfe5d3] bg-[#f3fbf7] dark:border-emerald-400/30 dark:bg-emerald-400/[0.07]"
                    : state === "blocked"
                      ? "border-rose-200 bg-rose-50/60 dark:border-rose-400/30 dark:bg-rose-400/[0.07]"
                      : "border-border"
                )}
              >
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 text-[13.5px] font-semibold text-foreground">
                    {slot.label}
                    {slot.time && <span className="ml-2 text-[12.5px] font-normal text-muted-foreground">{slot.time}</span>}
                  </p>
                  <span className={cn("inline-flex h-[22px] shrink-0 items-center rounded-[6px] px-2 text-[12px] font-bold", SLOT_STATE[state])}>
                    {state === "free" ? "Available" : state === "blocked" ? "Blocked" : "Booked"}
                  </span>
                </div>

                {slot.booking && (
                  <Link
                    href={`/bookings/${slot.booking.id}`}
                    className={cn("group mt-1 flex min-h-10 items-center gap-2 rounded-md", FOCUS)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium text-foreground group-hover:text-primary">
                        {slot.booking.eventName}
                      </span>
                      <span className="block truncate text-[12px] text-muted-foreground">
                        {slot.booking.venue.name} · <span className="tabular-nums">{slot.booking.bookingNumber}</span>
                      </span>
                    </span>
                    <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
                  </Link>
                )}

                {slot.blackout && (
                  <p className="mt-1 text-[12.5px] leading-snug text-rose-800 dark:text-rose-200">
                    {slot.blackout.venue.name}
                    {slot.blackout.reason && ` · ${slot.blackout.reason}`}
                  </p>
                )}

                {slot.lapsedHold && (
                  <Link
                    href={`/bookings/${slot.lapsedHold.id}`}
                    className={cn(
                      "mt-1 flex min-h-10 items-center rounded-md text-[12.5px] text-amber-800 underline-offset-4 hover:underline dark:text-amber-200",
                      FOCUS
                    )}
                  >
                    Lapsed hold · <span className="mx-1 tabular-nums">{slot.lapsedHold.bookingNumber}</span> (unpaid, slot free)
                  </Link>
                )}

                {slot.available && canBook && (
                  <Link
                    href={`/bookings/new?date=${dayKey}&timeSlot=${slot.key}`}
                    className={cn(
                      "mt-2 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] border border-border bg-card text-[13px] font-semibold text-foreground shadow-[0_1px_2px_#34202808] transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary",
                      FOCUS
                    )}
                  >
                    <PlusIcon className="size-4" aria-hidden />
                    Book {slot.label.toLowerCase()}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Link
        href="/availability"
        className={cn(
          "inline-flex min-h-10 items-center gap-1.5 rounded-md text-[13px] font-semibold text-primary underline-offset-4 hover:underline",
          FOCUS
        )}
      >
        See every hall on the Slot availability page
        <ChevronRightIcon className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

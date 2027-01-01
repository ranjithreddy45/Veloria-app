"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { ChevronRightIcon, LockIcon } from "lucide-react";

import { dayKeyToDate } from "@/lib/crm/ist-month";
import { cn } from "@/lib/utils";
import { FOCUS, TONE } from "./calendar-look";
import type { CalendarEvent } from "./calendar-types";

// ============================================================
// The pieces the Week and List views share: a status pill, one event as a
// row, and one day with its rows.
// ============================================================

/** The small tinted pill that says what an event is: "Confirmed", "Needs slot", "Enquiry", "Blocked". */
export function EventPill({ event, className }: { event: CalendarEvent; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[12px] font-bold",
        TONE[event.variant].pill,
        className
      )}
    >
      {event.kind === "blocked" ? (
        <LockIcon className="size-3" aria-hidden />
      ) : (
        <span className="size-1.5 rounded-full bg-current" aria-hidden />
      )}
      {event.pill}
    </span>
  );
}

/** "Afternoon · 11 am – 3 pm · Hosa Road · 415 guests", with whatever of it is known. */
function metaLine(event: CalendarEvent): string {
  return [
    event.slotLabel ?? (event.variant === "blackout" ? null : "Time not set"),
    event.slotHours,
    event.hall ?? (event.variant === "blackout" ? null : "Hall not chosen"),
    event.guests !== null ? `${event.guests.toLocaleString("en-IN")} guests` : null,
    event.stage,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** One event as a row: colour bar, name, a quiet line of details, its pill. Opens the record when there is one. */
export function EventRow({ event }: { event: CalendarEvent }) {
  const body = (
    <>
      <span className={cn("w-[3px] shrink-0 self-stretch rounded-full", TONE[event.variant].dot)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold leading-snug text-foreground">{event.title}</span>
        <span className="block truncate text-[12px] leading-snug text-muted-foreground">{metaLine(event)}</span>
      </span>
      <EventPill event={event} />
      {event.href && (
        <ChevronRightIcon
          className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
          aria-hidden
        />
      )}
    </>
  );
  const box = "group flex min-h-11 items-center gap-3 rounded-lg py-2 pr-1";
  return (
    <li title={event.tip}>
      {event.href ? (
        <Link href={event.href} className={cn(box, "transition-colors hover:bg-muted/50", FOCUS)}>
          {body}
        </Link>
      ) : (
        <div className={box}>{body}</div>
      )}
    </li>
  );
}

interface AgendaDayProps {
  dayKey: string;
  events: readonly CalendarEvent[];
  isToday: boolean;
  /** The day the day card is showing. */
  selected: boolean;
  onSelect: (dayKey: string) => void;
  /** Shown in place of rows: "Nothing on this day." or a way to the month the day is in. */
  empty?: ReactNode;
}

/** One day of the Week or List view: the date on the left (it picks the day), its events on the right. */
export function AgendaDay({ dayKey, events, isToday, selected, onSelect, empty }: AgendaDayProps) {
  const date = dayKeyToDate(dayKey);
  return (
    <div
      role="group"
      aria-label={format(date, "EEEE d MMMM")}
      className={cn(
        "grid grid-cols-[52px_minmax(0,1fr)] gap-x-2.5 border-b border-border px-3.5 py-2.5 last:border-b-0 @min-[600px]/cal:grid-cols-[76px_minmax(0,1fr)] @min-[600px]/cal:gap-x-4 @min-[600px]/cal:px-[22px] @min-[600px]/cal:py-3",
        selected && "bg-primary/[0.035]"
      )}
    >
      <button
        type="button"
        onClick={() => onSelect(dayKey)}
        aria-pressed={selected}
        aria-current={isToday ? "date" : undefined}
        aria-label={`${format(date, "EEEE d MMMM")}${isToday ? ", today" : ""}. Show this day`}
        className={cn(
          "flex min-h-11 flex-col items-start justify-center gap-1 self-start rounded-lg text-left transition-colors hover:text-primary",
          FOCUS
        )}
      >
        <span
          className={`text-[11px] font-semibold uppercase tracking-[0.08em] ${isToday ? "text-primary" : "text-muted-foreground"}`}
        >
          {format(date, "EEE")}
        </span>
        <span
          className={cn(
            "inline-grid size-7 place-items-center rounded-full text-[15px] font-semibold tabular-nums",
            isToday
              ? "bg-primary text-primary-foreground"
              : selected
                ? "text-primary ring-[1.5px] ring-inset ring-primary/60"
                : "-ml-1.5 text-foreground"
          )}
        >
          {format(date, "d")}
        </span>
      </button>
      {events.length > 0 ? (
        <ul className="min-w-0 divide-y divide-border/70">
          {events.map((event) => (
            <EventRow key={event.id} event={event} />
          ))}
        </ul>
      ) : (
        <div className="flex min-h-11 min-w-0 items-center text-[13px] text-muted-foreground">{empty}</div>
      )}
    </div>
  );
}

"use client";

import * as React from "react";
import { format } from "date-fns";
import { LockIcon } from "lucide-react";

import { dayKeyToDate, shiftDayKey } from "@/lib/crm/ist-month";
import { cn } from "@/lib/utils";
import { daySummary } from "./calendar-events";
import { shiftMonthKey, weekOf, type GridDay } from "./calendar-days";
import { TONE } from "./calendar-look";
import type { CalendarEvent } from "./calendar-types";

// ============================================================
// The month grid, Sunday to Saturday.
// ------------------------------------------------------------
// A wide card shows up to two chips and "+N more" in each day; a narrow one
// (a phone) shows up to four dots under the number. Every day is one button:
// picking it shows that day in the day card. A grey day of the month before
// or after opens that month.
//
// Keyboard: one day is in the tab order (the picked one). The arrow keys move
// by a day or a week, Home and End go to the ends of the week, Page Up and
// Page Down move a month. Enter or Space picks the day in focus.
// ============================================================

const WEEKDAYS = [
  { short: "Sun", long: "Sunday" },
  { short: "Mon", long: "Monday" },
  { short: "Tue", long: "Tuesday" },
  { short: "Wed", long: "Wednesday" },
  { short: "Thu", long: "Thursday" },
  { short: "Fri", long: "Friday" },
  { short: "Sat", long: "Saturday" },
] as const;

/** How many chips a day shows before "+N more". */
const CHIPS = 2;
/** How many dots a day shows on a phone. */
const DOTS = 4;

interface MonthGridProps {
  /** "December 2026", for screen readers. */
  label: string;
  weeks: GridDay[][];
  /** The events to draw, by day key (already narrowed by the Filters button). */
  eventsByDay: ReadonlyMap<string, CalendarEvent[]>;
  todayKey: string;
  /** The day the day card is showing. */
  selectedKey: string;
  onSelect: (dayKey: string) => void;
  loading: boolean;
}

export function MonthGrid({ label, weeks, eventsByDay, todayKey, selectedKey, onSelect, loading }: MonthGridProps) {
  const gridRef = React.useRef<HTMLDivElement>(null);
  // Set when a key moved the picked day, so focus follows it once it is drawn
  // (it may be in another month, which has to load first).
  const focusPicked = React.useRef(false);

  React.useEffect(() => {
    if (!focusPicked.current) return;
    const cell = gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${selectedKey}"]`);
    if (cell) {
      cell.focus();
      focusPicked.current = false;
    }
  }, [selectedKey, weeks]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset.day;
    if (!from || e.altKey || e.ctrlKey || e.metaKey) return;
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let to: string | null = null;
    if (e.key in steps) to = shiftDayKey(from, steps[e.key]!);
    else if (e.key === "Home") to = weekOf(from)[0]!;
    else if (e.key === "End") to = weekOf(from)[6]!;
    else if (e.key === "PageUp") to = shiftMonthKey(from, -1);
    else if (e.key === "PageDown") to = shiftMonthKey(from, 1);
    if (!to) return;
    e.preventDefault();
    focusPicked.current = true;
    onSelect(to);
  }

  return (
    <div
      ref={gridRef}
      role="grid"
      aria-label={label}
      aria-busy={loading}
      onKeyDown={onKeyDown}
      className={cn("border-t border-border", loading && "pointer-events-none opacity-60")}
    >
      <div role="row" className="grid grid-cols-7 border-b border-border bg-muted/40">
        {WEEKDAYS.map((day) => (
          <div
            key={day.short}
            role="columnheader"
            aria-label={day.long}
            className="px-0.5 py-2 text-center text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground @min-[600px]/cal:py-2.5 @min-[600px]/cal:text-[11.5px]"
          >
            {day.short}
          </div>
        ))}
      </div>

      {weeks.map((week, w) => (
        <div key={week[0]!.key} role="row" className="grid grid-cols-7">
          {week.map((day, d) => {
            const events = day.inMonth ? (eventsByDay.get(day.key) ?? []) : [];
            const isToday = day.key === todayKey;
            const isSelected = day.key === selectedKey;
            const date = dayKeyToDate(day.key);
            const summary = daySummary(events);
            const more = events.length - CHIPS;
            return (
              <div
                key={day.key}
                role="gridcell"
                aria-selected={isSelected}
                className={cn(
                  "flex min-w-0 border-border",
                  d < 6 && "border-r",
                  w < weeks.length - 1 && "border-b",
                  !day.inMonth && "bg-muted/55"
                )}
              >
                <button
                  type="button"
                  data-day={day.key}
                  tabIndex={isSelected ? 0 : -1}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${format(date, "EEEE d MMMM")}${isToday ? ", today" : ""}${
                    day.inMonth ? (summary ? `, ${summary}` : ", nothing booked") : `, opens ${format(date, "MMMM")}`
                  }`}
                  onClick={() => onSelect(day.key)}
                  className={cn(
                    "relative flex min-h-[50px] min-w-0 flex-1 flex-col items-center gap-[5px] px-0.5 pb-1.5 pt-[7px] text-left outline-none transition-colors focus-visible:z-10 focus-visible:bg-primary/10 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring @min-[600px]/cal:min-h-[112px] @min-[600px]/cal:items-stretch @min-[600px]/cal:gap-1 @min-[600px]/cal:px-[7px] @min-[600px]/cal:pb-1.5 @min-[600px]/cal:pt-2",
                    day.inMonth ? "hover:bg-primary/[0.04]" : "hover:bg-muted",
                    isSelected && !isToday && "rounded-[7px] bg-primary/[0.05] ring-[1.5px] ring-inset ring-primary/45",
                    isToday && "rounded-[7px] bg-primary/[0.045] ring-2 ring-inset ring-primary"
                  )}
                >
                  <span className="flex h-6 items-center gap-1.5 @min-[600px]/cal:pl-[5px]">
                    <span
                      className={cn(
                        "inline-grid h-6 min-w-6 place-items-center rounded-full text-[15px] tabular-nums leading-none",
                        isToday
                          ? "bg-primary px-1 text-[14px] font-bold text-primary-foreground @min-[600px]/cal:-ml-[5px]"
                          : day.inMonth
                            ? "font-medium text-foreground @min-[600px]/cal:min-w-0"
                            : "font-medium text-muted-foreground/80 @min-[600px]/cal:min-w-0"
                      )}
                    >
                      {format(date, "d")}
                    </span>
                    {isToday && (
                      <span className="hidden text-[12px] font-semibold text-primary @min-[600px]/cal:inline">Today</span>
                    )}
                  </span>

                  {events.length > 0 && (
                    <>
                      {/* A phone: up to four dots, in the order the chips would be. */}
                      <span
                        className="flex h-[5px] items-center justify-center gap-[3px] @min-[600px]/cal:hidden"
                        aria-hidden
                      >
                        {events.slice(0, DOTS).map((event) => (
                          <span key={event.id} className={cn("size-[5px] rounded-full", TONE[event.variant].dot)} />
                        ))}
                      </span>

                      {/* A wide card: two chips, then how many more. */}
                      <span className="hidden min-w-0 flex-col gap-1 @min-[600px]/cal:flex" aria-hidden>
                        {events.slice(0, CHIPS).map((event) => (
                          <span
                            key={event.id}
                            title={event.tip}
                            className={cn(
                              "flex h-6 min-w-0 items-center gap-1 rounded-[5px] border-l-[3px] pl-1.5 pr-1.5 text-[12.5px] font-semibold leading-none",
                              TONE[event.variant].chip
                            )}
                          >
                            {event.kind === "blocked" && <LockIcon className="size-3 shrink-0" />}
                            <span className="truncate">{event.title}</span>
                          </span>
                        ))}
                        {more > 0 && (
                          <span className="h-3.5 pl-[5px] text-[11.5px] font-medium leading-[14px] text-muted-foreground">
                            +{more} more
                          </span>
                        )}
                      </span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

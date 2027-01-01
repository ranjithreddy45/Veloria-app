"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarOffIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { EventCounts } from "./calendar-events";
import { FOCUS, HEAD_BUTTON, HEAD_ICON_BUTTON, KIND_DOT, TONE } from "./calendar-look";
import type { CalendarLayout, EventKind } from "./calendar-types";

// ============================================================
// The top of the main card: previous / next, the month (it opens a month and
// year picker), Today, and the Month / Week / List switch. Under it, the
// legend with the month's counts.
// ============================================================

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const LAYOUTS: { value: CalendarLayout; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "list", label: "List" },
];

interface CalendarToolbarProps {
  /** "December 2026". */
  monthLabel: string;
  year: number;
  /** 1-12. */
  month: number;
  layout: CalendarLayout;
  onLayout: (layout: CalendarLayout) => void;
  /** Back or forward one step: a week in the Week view, a month otherwise. */
  onStep: (direction: -1 | 1) => void;
  onPickMonth: (year: number, month: number) => void;
  onToday: () => void;
  loading: boolean;
}

export function CalendarToolbar({
  monthLabel,
  year,
  month,
  layout,
  onLayout,
  onStep,
  onPickMonth,
  onToday,
  loading,
}: CalendarToolbarProps) {
  const unit = layout === "week" ? "week" : "month";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-3.5 pt-3.5 @min-[600px]/cal:px-[22px] @min-[600px]/cal:pt-[22px]">
      {/*
        One line that never wraps: on a narrow card the month's name gives way,
        not the buttons. The gaps are tight on a phone on purpose: a touch
        screen draws each arrow 44px wide (globals.css, the tap-size rule), and
        at 390px "December 2026" then has only a few pixels to spare.
      */}
      <div className="flex min-w-0 grow basis-full items-center gap-1.5 @min-[600px]/cal:basis-auto @min-[600px]/cal:gap-3.5">
        <div className="flex shrink-0 items-center gap-1 @min-[600px]/cal:gap-2">
          <button
            type="button"
            aria-label={`Previous ${unit}`}
            className={HEAD_ICON_BUTTON}
            onClick={() => onStep(-1)}
            disabled={loading}
          >
            <ChevronLeftIcon className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={`Next ${unit}`}
            className={HEAD_ICON_BUTTON}
            onClick={() => onStep(1)}
            disabled={loading}
          >
            <ChevronRightIcon className="size-4" aria-hidden />
          </button>
        </div>

        <MonthPicker label={monthLabel} year={year} month={month} onPick={onPickMonth} disabled={loading} />

        <button
          type="button"
          className={`${HEAD_BUTTON} ml-auto @max-[599px]/cal:px-3 @min-[600px]/cal:ml-0.5`}
          onClick={onToday}
          disabled={loading}
        >
          Today
        </button>
      </div>

      {/* Month / Week / List: three buttons, the open one pressed. */}
      <div
        role="group"
        aria-label="How to show the month"
        className="flex w-full shrink-0 items-center gap-0.5 rounded-[11px] bg-muted p-[3px] @min-[600px]/cal:ml-auto @min-[600px]/cal:w-auto"
      >
        {LAYOUTS.map((option) => {
          const on = option.value === layout;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={on}
              onClick={() => onLayout(option.value)}
              className={cn(
                "inline-flex h-10 flex-1 items-center justify-center whitespace-nowrap rounded-[8px] px-4 text-[13.5px] transition-colors @min-[600px]/cal:h-[31px] @min-[600px]/cal:flex-none @min-[600px]/cal:px-[18px]",
                FOCUS,
                on
                  ? "bg-card font-bold text-primary shadow-[0_1px_3px_#31202b1f] dark:bg-primary/15"
                  : "font-medium text-muted-foreground hover:text-primary"
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---- The month and year picker --------------------------------------------------------

function MonthPicker({
  label,
  year,
  month,
  onPick,
  disabled,
}: {
  label: string;
  year: number;
  month: number;
  onPick: (year: number, month: number) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  // The year being looked at in the picker; it starts on the year on screen.
  const [shownYear, setShownYear] = React.useState(year);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setShownYear(year);
        setOpen(next);
      }}
    >
      <h2 className="min-w-0">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={`${label}. Choose a month`}
            className={cn(
              // max-w is the heading's width plus the two 4px negative margins:
              // with max-w-full the button lost those 8px and "January 2027"
              // was cut to "January 20…" even with room beside it.
              "-mx-1 inline-flex min-h-10 min-w-0 max-w-[calc(100%+8px)] items-center gap-1.5 rounded-[9px] px-1.5 text-[17px] font-semibold leading-none tracking-[-0.025em] text-foreground transition-colors hover:bg-muted/70 hover:text-primary disabled:pointer-events-none @min-[600px]/cal:gap-2 @min-[600px]/cal:px-2 @min-[600px]/cal:text-[22px]",
              FOCUS
            )}
          >
            {/* A card under 350px wide (a 375px or 360px phone) has no room for "September 2026": "Sep 2026" there. */}
            <span className="truncate tabular-nums @max-[349px]/cal:hidden">{label}</span>
            <span className="hidden truncate tabular-nums @max-[349px]/cal:inline" aria-hidden>
              {MONTHS[month - 1]} {year}
            </span>
            <ChevronDownIcon className="size-[15px] shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </PopoverTrigger>
      </h2>
      <PopoverContent align="start" className="w-[272px] bg-popover p-3">
        <div className="mb-2 flex items-center justify-between">
          <button
            type="button"
            aria-label="Previous year"
            onClick={() => setShownYear(shownYear - 1)}
            className={cn("inline-grid size-10 place-items-center rounded-[9px] text-foreground hover:bg-muted", FOCUS)}
          >
            <ChevronLeftIcon className="size-4" aria-hidden />
          </button>
          <p className="text-[15px] font-bold tabular-nums text-foreground" aria-live="polite">
            {shownYear}
          </p>
          <button
            type="button"
            aria-label="Next year"
            onClick={() => setShownYear(shownYear + 1)}
            className={cn("inline-grid size-10 place-items-center rounded-[9px] text-foreground hover:bg-muted", FOCUS)}
          >
            <ChevronRightIcon className="size-4" aria-hidden />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {MONTHS.map((name, i) => {
            const on = shownYear === year && i + 1 === month;
            return (
              <button
                key={name}
                type="button"
                aria-label={`${MONTHS_LONG[i]} ${shownYear}`}
                aria-pressed={on}
                onClick={() => {
                  setOpen(false);
                  onPick(shownYear, i + 1);
                }}
                className={cn(
                  "inline-flex h-10 items-center justify-center rounded-[9px] text-[13.5px] transition-colors",
                  FOCUS,
                  on
                    ? "bg-primary font-bold text-primary-foreground"
                    : "font-medium text-foreground hover:bg-primary/10 hover:text-primary"
                )}
              >
                {name}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---- The legend -------------------------------------------------------------------------

interface CalendarLegendProps {
  counts: EventCounts;
  /** False when this person's role may not read leads: no made-up zeroes. */
  leadsAvailable: boolean;
  /** Kinds switched off in Filters: their legend entry is dimmed. */
  hidden: readonly EventKind[];
  /** Open enquiries this month with no hall chosen. */
  enquiriesNoHall: number;
  /** Open enquiries this month left out because one hall is chosen and they name none. */
  enquiriesLeftOut: number;
  /** Show the "Blackout dates" link (only to someone who may open that page). */
  blackoutLink: boolean;
  /** Switch every kind back on. */
  onShowAll: () => void;
}

export function CalendarLegend({
  counts,
  leadsAvailable,
  hidden,
  enquiriesNoHall,
  enquiriesLeftOut,
  blackoutLink,
  onShowAll,
}: CalendarLegendProps) {
  const off = (kind: EventKind) => hidden.includes(kind);
  const notes = [
    !leadsAvailable ? "Leads and won events are not shown for your role." : null,
    enquiriesNoHall > 0
      ? `${enquiriesNoHall} ${enquiriesNoHall === 1 ? "enquiry has" : "enquiries have"} no hall chosen.`
      : null,
    enquiriesLeftOut > 0
      ? `${enquiriesLeftOut} ${
          enquiriesLeftOut === 1 ? "enquiry with no hall chosen is" : "enquiries with no hall chosen are"
        } left out while one hall is picked.`
      : null,
  ].filter(Boolean);

  return (
    <div className="px-3.5 pb-3 pt-3 @min-[600px]/cal:px-[22px] @min-[600px]/cal:pb-[18px] @min-[600px]/cal:pt-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px] @min-[600px]/cal:gap-x-5 @min-[600px]/cal:text-[13px]">
        <LegendItem dot={KIND_DOT.confirmed} count={counts.confirmed} off={off("confirmed")}>
          Confirmed
        </LegendItem>
        {leadsAvailable && (
          <>
            <LegendItem dot={KIND_DOT.needsSlot} count={counts.needsSlot} off={off("needsSlot")}>
              Needs slot
            </LegendItem>
            <LegendItem dot={KIND_DOT.enquiry} count={counts.enquiries} off={off("enquiry")}>
              Enquiries
            </LegendItem>
          </>
        )}
        <LegendItem dot={KIND_DOT.blocked} count={counts.blackouts} off={off("blocked")}>
          <span className="@min-[600px]/cal:hidden">Blocked</span>
          <span className="hidden @min-[600px]/cal:inline">Blackouts</span>
        </LegendItem>
        {/* Only when the month has any: bookings still on hold, and deals won at a hall that is not ours. */}
        {counts.holds > 0 && (
          <LegendItem dot={TONE.hold.dot} count={counts.holds} off={off("blocked")}>
            On hold
          </LegendItem>
        )}
        {leadsAvailable && counts.outside > 0 && (
          <LegendItem dot={TONE.wonOutside.dot} count={counts.outside} off={off("confirmed")}>
            Outside venue
          </LegendItem>
        )}
        {blackoutLink && (
          <Link
            href="/bookings/blackouts"
            className={cn(
              "relative ml-auto hidden items-center gap-2 rounded-md text-[13px] font-medium text-foreground transition-colors before:absolute before:-inset-y-3 before:inset-x-0 hover:text-primary @min-[600px]/cal:inline-flex",
              FOCUS
            )}
          >
            <CalendarOffIcon className="size-4" aria-hidden />
            Blackout dates
          </Link>
        )}
      </div>
      {notes.length > 0 && (
        <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">{notes.join(" ")}</p>
      )}
      {/* Said in words too, so a narrowed calendar is never mistaken for an empty one. */}
      {hidden.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 text-[12px] leading-relaxed text-muted-foreground">
          <span>
            {hidden.length} {hidden.length === 1 ? "kind is" : "kinds are"} switched off in Filters.
          </span>
          <button
            type="button"
            onClick={onShowAll}
            className={cn(
              "tap-exempt relative rounded-md font-semibold text-primary underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-3.5 hover:underline",
              FOCUS
            )}
          >
            Show all
          </button>
        </div>
      )}
    </div>
  );
}

function LegendItem({
  dot,
  count,
  off,
  children,
}: {
  dot: string;
  count: number;
  off: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground @min-[600px]/cal:gap-1.5",
        off && "opacity-45"
      )}
      title={off ? "Switched off in Filters" : undefined}
    >
      <span className={cn("size-[7px] shrink-0 rounded-full @min-[600px]/cal:size-2", dot)} aria-hidden />
      <span className="font-bold tabular-nums text-foreground">{count.toLocaleString("en-IN")}</span>
      <span>{children}</span>
    </span>
  );
}

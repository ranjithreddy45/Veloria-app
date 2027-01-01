"use client";

import Link from "next/link";
import {
  Building2Icon,
  CalendarCheckIcon,
  CalendarOffIcon,
  CalendarPlusIcon,
  CalendarSearchIcon,
  ChevronDownIcon,
  ListIcon,
  PlusIcon,
  SlidersHorizontalIcon,
} from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { shortHallName } from "@/lib/crm/lead-hall";
import { cn } from "@/lib/utils";
import { FOCUS, KIND_DOT } from "./calendar-look";
import type { EventKind, VenueOption } from "./calendar-types";

// ============================================================
// The heading row: the title, then the hall filter, the Filters button and
// the plum "New booking" split button.
// ------------------------------------------------------------
// - The title is drawn here, not with <PageHeader>, because the design writes
//   it in Title Case with no gold full stop.
// - On a phone the title shares its line with a "Find slots" link, and the
//   three controls take the line below (the Filters button shows only its
//   icon there).
// - The split button's main part opens the new-booking form. Its caret opens
//   the page's other ways out: a booking on the picked day, the bookings
//   list, the slot finder and blackout dates.
// - Someone who may not create bookings gets a plain "More" button with the
//   same menu, minus the two booking entries.
// ============================================================

const TITLE =
  "min-w-0 text-[30px] font-[560] leading-[1.05] tracking-[-0.048em] text-foreground @min-[700px]/page:text-[38px] @min-[1060px]/page:text-[44px]";

/** A white 40px control in the heading row. */
const CONTROL = `inline-flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-[10px] border border-border bg-card text-[13px] font-semibold @min-[700px]/page:gap-2 @min-[700px]/page:text-[13.5px] text-foreground shadow-[0_1px_2px_rgba(52,32,40,0.04)] transition-colors hover:border-primary hover:bg-accent hover:text-primary disabled:pointer-events-none disabled:opacity-60 ${FOCUS}`;
const CONTROL_ON = "border-primary bg-primary/5 text-primary";

const PLUM =
  "bg-[linear-gradient(115deg,#9b2855,#71133c)] text-white shadow-[0_2px_4px_rgba(105,20,48,0.12)]";
const PLUM_PART =
  "inline-flex min-h-10 items-center justify-center text-[13px] font-bold text-white outline-none @min-[700px]/page:text-[13.5px] transition-colors hover:bg-white/10 focus-visible:bg-white/15 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/80";

const ALL_VENUES = "all";

/** What each of the four kinds is, in the Filters list. */
const KIND_TEXT: Record<EventKind, { label: string; hint: string }> = {
  confirmed: { label: "Confirmed", hint: "Bookings, and deals won at an outside venue" },
  needsSlot: { label: "Needs slot", hint: "Won deals with no slot blocked yet" },
  enquiry: { label: "Enquiries", hint: "Open leads that asked for a date" },
  blocked: { label: "Blackouts and holds", hint: "Blocked dates and bookings on hold" },
};

interface CalendarHeadingProps {
  venues: VenueOption[];
  /** "" for every venue. */
  venueId: string;
  onVenueChange: (venueId: string) => void;
  loading: boolean;
  /** The kinds this person can see at all (no lead kinds without lead access). */
  kinds: readonly EventKind[];
  /** The kinds switched off. */
  hidden: readonly EventKind[];
  onToggleKind: (kind: EventKind, show: boolean) => void;
  onShowAll: () => void;
  /** bookings:create. */
  canCreate: boolean;
  /** May open the blackout dates page. */
  canManageBlackouts: boolean;
  /** The picked day, "YYYY-MM-DD", and how to say it ("31 December"). */
  dayKey: string;
  dayLabel: string;
}

export function CalendarHeading({
  venues,
  venueId,
  onVenueChange,
  loading,
  kinds,
  hidden,
  onToggleKind,
  onShowAll,
  canCreate,
  canManageBlackouts,
  dayKey,
  dayLabel,
}: CalendarHeadingProps) {
  const venue = venues.find((v) => v.id === venueId);
  const venueLabel = venue ? shortHallName(venue.name) : "All venues";
  const off = hidden.filter((kind) => kinds.includes(kind)).length;

  const menu = (
    <DropdownMenuContent align="end" className="w-60">
      {canCreate && (
        <DropdownMenuItem asChild className="min-h-10">
          <Link href={`/bookings/new?date=${dayKey}`}>
            <CalendarPlusIcon aria-hidden />
            Book {dayLabel}
          </Link>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem asChild className="min-h-10">
        <Link href="/bookings">
          <ListIcon aria-hidden />
          All bookings
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild className="min-h-10">
        <Link href="/availability">
          <CalendarSearchIcon aria-hidden />
          Find free slots
        </Link>
      </DropdownMenuItem>
      {canManageBlackouts && (
        <DropdownMenuItem asChild className="min-h-10">
          <Link href="/bookings/blackouts">
            <CalendarOffIcon aria-hidden />
            Blackout dates
          </Link>
        </DropdownMenuItem>
      )}
    </DropdownMenuContent>
  );

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-3">
      <h1 className={TITLE}>Booking Calendar</h1>

      {/* A phone only: the laptop has "Find available slots" in the right rail. */}
      <Link
        href="/availability"
        className={cn(
          "ml-auto inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md text-[13.5px] font-bold text-primary underline-offset-4 hover:underline @min-[700px]/page:hidden",
          FOCUS
        )}
      >
        <CalendarCheckIcon className="size-[17px]" aria-hidden />
        Find slots
      </Link>

      <div className="flex w-full min-w-0 items-center gap-2 @min-[700px]/page:ml-auto @min-[700px]/page:w-auto @min-[700px]/page:gap-2.5">
        {/* The hall filter */}
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={loading}
            aria-label={`Venue: ${venue ? venue.name : "all venues"}`}
            className={cn(
              CONTROL,
              "flex-1 px-2.5 @max-[370px]/page:gap-1 @max-[370px]/page:px-2 @min-[700px]/page:max-w-[260px] @min-[700px]/page:flex-none @min-[700px]/page:px-[15px]",
              venue && CONTROL_ON
            )}
          >
            <Building2Icon className="size-4 shrink-0 @max-[370px]/page:hidden @min-[700px]/page:size-[17px]" aria-hidden />
            <span className="truncate">{venueLabel}</span>
            <ChevronDownIcon className="size-3.5 shrink-0 opacity-70 @min-[700px]/page:size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
            <DropdownMenuRadioGroup
              value={venueId || ALL_VENUES}
              onValueChange={(value) => onVenueChange(value === ALL_VENUES ? "" : value)}
            >
              <DropdownMenuRadioItem value={ALL_VENUES} className="min-h-10">
                All venues
              </DropdownMenuRadioItem>
              {venues.map((v) => (
                <DropdownMenuRadioItem key={v.id} value={v.id} className="min-h-10">
                  <span className="truncate">{v.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Filters: show or hide each kind */}
        <Popover>
          <PopoverTrigger
            aria-label={off > 0 ? `Filters, ${off} switched off` : "Filters"}
            className={cn(
              CONTROL,
              "relative w-10 shrink-0 px-0 @min-[700px]/page:w-auto @min-[700px]/page:px-[15px]",
              off > 0 && CONTROL_ON
            )}
          >
            <SlidersHorizontalIcon className="size-[17px] shrink-0" aria-hidden />
            <span className="hidden @min-[700px]/page:inline">Filters</span>
            {off > 0 && (
              <span
                className="absolute -right-1 -top-1 inline-grid size-[18px] place-items-center rounded-full bg-primary text-[10.5px] font-bold leading-none text-primary-foreground @min-[700px]/page:static @min-[700px]/page:-mr-1"
                aria-hidden
              >
                {off}
              </span>
            )}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[304px] bg-popover p-2">
            <p className="px-2 pb-1 pt-1.5 text-[12px] font-semibold text-muted-foreground">Show on the calendar</p>
            <ul>
              {kinds.map((kind) => {
                const id = `calendar-kind-${kind}`;
                return (
                  <li key={kind}>
                    <label
                      htmlFor={id}
                      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60"
                    >
                      <Checkbox
                        id={id}
                        checked={!hidden.includes(kind)}
                        onCheckedChange={(checked) => onToggleKind(kind, checked === true)}
                      />
                      <span className={cn("size-2 shrink-0 rounded-full", KIND_DOT[kind])} aria-hidden />
                      <span className="min-w-0">
                        <span className="block text-[13.5px] font-semibold leading-snug text-foreground">
                          {KIND_TEXT[kind].label}
                        </span>
                        <span className="block text-[12px] leading-snug text-muted-foreground">{KIND_TEXT[kind].hint}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {kinds.length < 4 && (
              <p className="px-2 pt-1.5 text-[12px] leading-snug text-muted-foreground">
                Leads and won events are not shown for your role.
              </p>
            )}
            <div className="mt-1.5 flex items-center justify-between gap-3 border-t border-border px-2 pt-1.5">
              <p className="text-[12px] leading-snug text-muted-foreground">The day card always shows everything.</p>
              <button
                type="button"
                onClick={onShowAll}
                disabled={off === 0}
                className={cn(
                  "inline-flex min-h-10 shrink-0 items-center rounded-md text-[13px] font-semibold text-primary underline-offset-4 hover:underline disabled:pointer-events-none disabled:text-muted-foreground disabled:opacity-60",
                  FOCUS
                )}
              >
                Show all
              </button>
            </div>
          </PopoverContent>
        </Popover>

        {canCreate ? (
          <div className={cn("inline-flex min-h-10 shrink-0 items-stretch overflow-hidden rounded-[10px]", PLUM)}>
            <Link href="/bookings/new" className={cn(PLUM_PART, "gap-1.5 px-2.5 @min-[700px]/page:gap-2 @min-[700px]/page:px-4")}>
              <PlusIcon className="size-4 @min-[700px]/page:size-[17px]" strokeWidth={2.4} aria-hidden />
              New booking
            </Link>
            <span className="my-0 w-px self-stretch bg-white/25" aria-hidden />
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="More booking actions" className={cn(PLUM_PART, "w-10 @min-[700px]/page:w-9")}>
                <ChevronDownIcon className="size-4" aria-hidden />
              </DropdownMenuTrigger>
              {menu}
            </DropdownMenu>
          </div>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(CONTROL, "shrink-0 px-[15px]")}>
              More
              <ChevronDownIcon className="size-4 opacity-70" aria-hidden />
            </DropdownMenuTrigger>
            {menu}
          </DropdownMenu>
        )}
      </div>
    </header>
  );
}

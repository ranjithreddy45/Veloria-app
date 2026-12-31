"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Briefcase, CakeSlice, CalendarCheck, CalendarDays, CalendarSearch, ChevronLeft, ChevronRight, Building2, Gem, Heart, PartyPopper, Plus, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { getDashboardDay, type DashboardFullData, type HallCell, type HallRow, type WeekDay } from "@/actions/dashboard-full.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { shiftDayKey } from "@/lib/crm/ist-month";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { DashboardLinks } from "./links";
import { Empty, FOCUS, MaybeLink, OUTLINE_BUTTON, Sheet, TEXT_LINK } from "./parts";

type EventRow = DashboardFullData["todaysEvents"][number];

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { ...opts, timeZone: "UTC" });
const SHORT = fmt({ day: "numeric", month: "short" });
const WEEKDAY = fmt({ weekday: "short" });
const LONG = fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const at = (key: string) => new Date(`${key}T00:00:00Z`);

export function dayLabel(key: string, today: string): string {
  if (key === today) return "Today";
  if (key === shiftDayKey(today, 1)) return "Tomorrow";
  if (key === shiftDayKey(today, -1)) return "Yesterday";
  return SHORT.format(at(key));
}

type StripDay = { key: string; count: WeekDay["count"] | null };

/** The seven days around this one with no counts yet. */
function weekOf(day: string): StripDay[] {
  const back = (at(day).getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => ({ key: shiftDayKey(day, i - back), count: null }));
}

/**
 * One day for the whole dashboard: the events list, the hall grid and the week
 * strip always show the same one. Kept for the rest of the day only.
 */
export function useEventDay(data: DashboardFullData) {
  const today = data.days.today;
  const [day, setDay] = useRememberedState<string>("full-dashboard:day", today, { keep: "today", accept: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) });
  const [fetched, setFetched] = React.useState<{ day: string; events: EventRow[]; halls: HallRow[]; week: WeekDay[] } | null>(null);

  // Today's lists came with the page; any other day is read when it is picked,
  // a moment after the last press so stepping through days asks only once.
  React.useEffect(() => {
    if (day === today || fetched?.day === day) return;
    let current = true;
    const timer = setTimeout(() => {
      void getDashboardDay(day)
        .catch(() => null)
        .then((res) => {
          if (!current) return;
          if (res?.success) return setFetched({ day, ...res.data });
          toast.error("Could not load that day. Showing today instead.");
          setDay(today);
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [day, today, fetched, setDay]);

  const own = fetched?.day === day ? fetched : null;
  const source = day === today ? { events: data.todaysEvents, halls: data.hallOccupancy, week: data.weekDays } : own;
  return {
    day,
    today,
    setDay,
    loading: !source,
    events: source?.events ?? [],
    halls: source?.halls ?? [],
    // While another day loads, the last week drawn stays if it holds that day.
    week: (source?.week as StripDay[] | undefined) ?? [fetched?.week, data.weekDays].find((w) => w?.some((d) => d.key === day)) ?? weekOf(day),
  };
}
export type EventDay = ReturnType<typeof useEventDay>;

/** ‹ Today › with a real date field under the label. `step` = days per arrow. */
export function DayPicker({ value, step = 1 }: { value: EventDay; step?: number }) {
  const move = `flex size-10 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${FOCUS}`;
  const unit = step === 7 ? "week" : "day";
  return (
    <div className="flex items-center rounded-xl border border-border bg-card text-body font-semibold text-foreground">
      <button type="button" onClick={() => value.setDay(shiftDayKey(value.day, -step))} aria-label={`Previous ${unit}`} className={cn(move, "rounded-l-xl")}>
        <ChevronLeft className="size-4" aria-hidden />
      </button>
      <label className="relative flex min-h-10 min-w-[74px] cursor-pointer items-center justify-center rounded-md px-1 focus-within:ring-2 focus-within:ring-primary/60">
        <span className="whitespace-nowrap">{dayLabel(value.day, value.today)}</span>
        <input type="date" aria-label="Choose a day" value={value.day} onChange={(e) => e.target.value && value.setDay(e.target.value)} onClick={(e) => e.currentTarget.showPicker?.()} className="no-ring absolute inset-0 size-full cursor-pointer opacity-0" />
      </label>
      <button type="button" onClick={() => value.setDay(shiftDayKey(value.day, step))} aria-label={`Next ${unit}`} className={cn(move, "rounded-r-xl")}>
        <ChevronRight className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** Every hall here is a Veloria Grand hall: the part that tells them apart comes first. */
const shortHall = (name: string) => name.replace(/^Veloria Grand\s*[—–-]\s*/i, "");

/** The occasion's own tile, read off the event's name. */
function occasionLook(name: string): { icon: LucideIcon; tile: string } {
  const n = name.toLowerCase();
  if (/engag|ring|roka/.test(n)) return { icon: Gem, tile: "from-violet-500 to-fuchsia-700" };
  if (/wedding|marriage|recept|muhur|haldi|mehend|sangeet|nikah/.test(n)) return { icon: Heart, tile: "from-rose-500 to-[#821d4c]" };
  if (/birth|naming|shower|saree|cradle|dhoti/.test(n)) return { icon: CakeSlice, tile: "from-amber-500 to-orange-700" };
  if (/corp|confer|meeting|office|award|launch/.test(n)) return { icon: Briefcase, tile: "from-sky-500 to-indigo-700" };
  return { icon: PartyPopper, tile: "from-teal-500 to-emerald-800" };
}

const TONE: Readonly<Record<EventRow["statusTone"], string>> = {
  success: "text-emerald-700 dark:text-emerald-300",
  info: "text-blue-700 dark:text-blue-300",
  neutral: "text-muted-foreground",
  warning: "text-amber-800 dark:text-amber-300",
};

export function EventsCard({ value, canOpen, limit, title = "Events", picker, slots, className }: { value: EventDay; canOpen: DashboardLinks; limit: number; title?: string; /** Show the day switcher here (the Events tab has it on the week strip). */ picker?: boolean; slots?: boolean; className?: string }) {
  const { events, day, today, loading } = value;
  return (
    <Sheet id="events" title={title} className={className} aside={picker ? <DayPicker value={value} /> : <span className="rounded-full bg-muted px-3 py-1 text-detail font-semibold text-muted-foreground">{dayLabel(day, today)}</span>}>
      <div className="mt-2 flex flex-1 flex-col" aria-busy={loading}>
        {loading ? (
          <Rows n={3} className="h-[58px]" />
        ) : events.length === 0 ? (
          <div className="flex flex-1 items-center justify-center gap-2 py-10 text-center max-sm:py-5 sm:flex-col">
            <CalendarDays className="size-7 shrink-0 text-muted-foreground max-sm:size-5" aria-hidden />
            <p className="text-copy font-semibold text-foreground">No events {day === today ? "today" : `on ${SHORT.format(at(day))}`}</p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {events.slice(0, limit).map((e) => {
              const { icon: Icon, tile } = occasionLook(e.eventName);
              return (
                <li key={e.id}>
                  <MaybeLink href={(e.href.startsWith("/leads/") ? canOpen.leads : canOpen.bookings) ? e.href : null} className="-mx-2 flex min-h-[74px] items-center gap-3.5 rounded-xl px-2 py-2.5 transition-colors hover:bg-muted/60">
                    <span className={cn("flex size-[52px] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-sm", tile)} aria-hidden>
                      <Icon className="size-6" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-copy font-semibold text-foreground" title={e.eventName}>{e.eventName}</span>
                      <span className="block truncate text-body text-muted-foreground" title={e.hall}>{shortHall(e.hall)}</span>
                      <span className={`block truncate text-detail font-semibold ${TONE[e.statusTone]}`}>{e.statusBadgeText}</span>
                    </span>
                    <span className="numeric shrink-0 text-body font-medium text-foreground">{e.formattedTime}</span>
                  </MaybeLink>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-3">
          {canOpen.bookings ? (
            <Link href={`/bookings/calendar?date=${day}`} className={TEXT_LINK}>
              {events.length > limit ? `All ${events.length} events` : "View calendar"}
              <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          ) : (
            <span />
          )}
          {slots && (
            <Link href="/availability" className={OUTLINE_BUTTON}>
              <CalendarSearch className="size-4 text-primary" aria-hidden />
              Slot availability
            </Link>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** Grey rows while a day loads. */
function Rows({ n, className }: { n: number; className: string }) {
  return (
    <div className="flex flex-1 flex-col gap-4 py-2">
      {Array.from({ length: n }, (_, i) => (
        <Skeleton key={i} className={`w-full rounded-xl ${className}`} />
      ))}
    </div>
  );
}

export function WeekStrip({ value }: { value: EventDay }) {
  return (
    <Sheet id="week" title={LONG.format(at(value.day))} aside={<DayPicker value={value} step={7} />}>
      <ul className="mt-4 grid grid-cols-7 gap-1.5 sm:gap-2.5">
        {value.week.map((d) => {
          const on = d.key === value.day;
          return (
            <li key={d.key}>
              <button type="button" aria-pressed={on} aria-label={d.count === null ? LONG.format(at(d.key)) : `${LONG.format(at(d.key))}: ${d.count} ${d.count === 1 ? "event" : "events"}`} onClick={() => value.setDay(d.key)} className={cn("flex min-h-[72px] w-full flex-col items-center justify-center gap-0.5 rounded-2xl border transition-colors lg:min-h-14 lg:flex-row lg:gap-2", FOCUS, on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted", d.key === value.today && !on && "border-primary/50")}>
                <span className={`text-detail font-medium ${on ? "" : "text-muted-foreground"}`}>{WEEKDAY.format(at(d.key))}</span>
                <span className="numeric text-copy font-bold">{Number(d.key.slice(8))}</span>
                <span className={`numeric text-detail font-medium ${on ? "" : d.count ? "text-primary" : "text-muted-foreground"}`}>
                  {d.count ?? "–"}
                  {d.count !== null && <span className="hidden lg:inline"> {d.count === 1 ? "event" : "events"}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

const SLOTS = [
  ["morning", "Morning"],
  ["evening", "Evening"],
  ["fullDay", "Full day"],
] as const;

/** Every hall on one day. Booked opens the booking, Won opens the lead, Free opens the calendar on that hall. */
export function HallGrid({ value, canOpen }: { value: EventDay; canOpen: DashboardLinks }) {
  const { halls, day, loading } = value;
  const [freeOnly, setFreeOnly] = React.useState(false);
  const isFree = (h: HallRow) => h.morning.status === "FREE" && h.evening.status === "FREE" && h.fullDay.status === "FREE";
  const free = halls.filter(isFree).length;
  const shown = freeOnly ? halls.filter(isFree) : halls;
  return (
    <Sheet
      id="halls"
      icon={Building2}
      title="Hall occupancy"
      note={loading ? "Loading" : `${free} of ${halls.length} halls free all day`}
      aside={
        <button type="button" aria-pressed={freeOnly} onClick={() => setFreeOnly(!freeOnly)} className={freeOnly ? `${OUTLINE_BUTTON} !border-primary !bg-primary/10 !text-primary` : OUTLINE_BUTTON}>
          Free halls only
        </button>
      }
    >
      <div className="mt-4" aria-busy={loading}>
        {loading ? (
          <Rows n={6} className="h-10" />
        ) : shown.length === 0 ? (
          <Empty>{halls.length === 0 ? "No halls to show." : "No hall is free all day."}</Empty>
        ) : (
          <table className="w-full table-fixed border-separate border-spacing-0 text-left">
            <thead>
              <tr className="text-detail font-semibold text-muted-foreground [&>th]:bg-muted [&>th]:py-2.5">
                <th scope="col" className="w-[34%] rounded-l-xl pl-3 lg:w-[40%]">Hall</th>
                {SLOTS.map(([key, label]) => (
                  <th key={key} scope="col" className="text-center last:rounded-r-xl">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((h) => (
                <tr key={h.venueId} className="[&>*]:border-b [&>*]:border-border last:[&>*]:border-b-0">
                  <th scope="row" className="py-1 pr-2 text-body font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
                    <MaybeLink href={canOpen.bookings ? hallHref(day, h.venueId) : null} title={h.venueName} className="block rounded py-1.5 hover:text-primary">{shortHall(h.venueName)}</MaybeLink>
                  </th>
                  {SLOTS.map(([key, label]) => (
                    <td key={key} className="px-0.5 py-2 sm:px-1">
                      <SlotCell cell={h[key]} name={`${h.venueName}, ${label.toLowerCase()}`} freeHref={canOpen.bookings ? hallHref(day, h.venueId) : null} canOpen={canOpen} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Sheet>
  );
}

const hallHref = (day: string, venueId: string) => `/bookings/calendar?date=${day}&venue=${venueId}`;

function SlotCell({ cell, name, freeHref, canOpen }: { cell: HallCell; name: string; freeHref: string | null; canOpen: DashboardLinks }) {
  const free = cell.status === "FREE";
  const won = cell.status === "WON";
  const href = free ? freeHref : won ? (canOpen.leads && cell.leadId ? `/leads/${cell.leadId}` : null) : canOpen.bookings && cell.bookingId ? `/bookings/${cell.bookingId}` : freeHref;
  const look = free ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" : won ? "bg-amber-500/18 text-amber-900 dark:text-amber-200" : "bg-primary/12 text-primary";
  const text = free ? "Free" : won ? "Won" : "Booked";
  const Icon = free ? Plus : CalendarCheck;
  return (
    <MaybeLink href={href} title={cell.label ? `${name}: ${cell.label}` : `${name}: ${text.toLowerCase()}`} className={`flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-1 text-detail font-semibold transition-colors hover:brightness-95 dark:hover:brightness-125 ${look}`}>
      <Icon className="hidden size-3.5 shrink-0 sm:block" aria-hidden />
      {text}
    </MaybeLink>
  );
}

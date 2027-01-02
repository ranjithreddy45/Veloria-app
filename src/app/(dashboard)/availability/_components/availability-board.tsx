"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Users } from "lucide-react";
import { getAvailabilityGrid, getAvailabilityMonth, type VenueRow, type VenueMonth } from "@/actions/availability.actions";
import { PageHeader } from "@/components/layout/page-header";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { ListSearch, ListToolbar, SectionCard, listToolClass } from "@/components/ui/list-card";
import { TIME_SLOT_LABELS } from "@/lib/constants";
import { istDateKey } from "@/lib/home/ist";
import { INDIA_TZ, istWallClock } from "@/lib/india-time";
import { LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";

// ============================================================
// Slot availability, in the owner's design of 1 Jan 2027:
//   title + day stepper
//   [ month card: one cell per day, small number = halls free all day ]
//   [ day card: search, guests, slot, then halls × slots ]
//   [ month by hall: the per-hall heat strip the page always had ]
// Same two server reads as before (the day grid and the month); the search,
// the guests box and the slot choice only narrow what is already on screen.
// ============================================================

const SLOT_COLS = [
  { key: "MORNING", label: "Morning" },
  { key: "AFTERNOON", label: "Afternoon" },
  { key: "EVENING", label: "Evening" },
  { key: "FULL_DAY", label: "Full day" },
];

/** The hours written after a slot's name ("Afternoon (11 AM - 3 PM)"), when the team has set them. */
function slotHours(key: string): string | null {
  const m = TIME_SLOT_LABELS[key]?.match(/\(([^)]+)\)/);
  return m ? m[1]! : null;
}

const STATUS_STYLE: Record<string, string> = {
  FREE: "border-[#cfe9df] bg-[#e7f5ef] text-[#166650] dark:border-emerald-800/50 dark:bg-emerald-950/40 dark:text-emerald-300",
  HOLD: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-300",
  TENTATIVE: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-300",
  CONFIRMED: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/40 dark:text-rose-300",
  IN_PROGRESS: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/50 dark:bg-blue-950/40 dark:text-blue-300",
  COMPLETED: "border-border bg-muted text-muted-foreground",
  BLACKOUT: "border-zinc-800 bg-zinc-800 text-zinc-100 dark:border-zinc-600 dark:bg-zinc-700",
};

const STATUS_WORD: Record<string, string> = {
  FREE: "Available",
  HOLD: "On hold",
  TENTATIVE: "Tentative",
  CONFIRMED: "Confirmed",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  BLACKOUT: "Blackout",
};

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function isoOf(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function heatColor(booked: number, blackout: boolean) {
  if (blackout) return "bg-zinc-700 dark:bg-zinc-500";
  if (booked >= 3) return "bg-rose-500";
  if (booked === 2) return "bg-orange-400";
  if (booked === 1) return "bg-amber-300";
  return "bg-emerald-100 dark:bg-emerald-900/60";
}
// Tooltip text MUST be derived from the same `booked`/`blackout` that drives the
// color (heatColor), so an orange/amber cell can never read "0 slots booked".
function heatLabel(booked: number, blackout: boolean) {
  if (blackout) return "blackout";
  if (booked >= 3) return "fully booked";
  if (booked === 0) return "free";
  return `${booked} slot${booked === 1 ? "" : "s"} booked`;
}

export function AvailabilityBoard({ initialDate }: { initialDate: string }) {
  // The day and the month in view are kept for the rest of the day only, then
  // the board opens on today again.
  const [dateISO, setDateISO] = useRememberedState<string>("availability-board:day", initialDate, {
    keep: "today",
    accept: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  });
  const [grid, setGrid] = useState<VenueRow[] | null>(null);
  const [loadingGrid, setLoadingGrid] = useState(false);

  const d0 = istWallClock(initialDate);
  const [year, setYear] = useRememberedState<number>("availability-board:year", d0.getFullYear(), {
    keep: "today",
    accept: (v) => Number.isInteger(v) && v >= 2000 && v <= 2100,
  });
  const [month, setMonth] = useRememberedState<number>("availability-board:month", d0.getMonth() + 1, {
    keep: "today",
    accept: (v) => Number.isInteger(v) && v >= 1 && v <= 12,
  });
  const [monthData, setMonthData] = useState<{ days: number; rows: VenueMonth[] } | null>(null);

  // Only the newest request may paint, so the grid always belongs to the day
  // in the heading (a remembered day is put back just after today's request).
  const latestGrid = useRef(0);
  const loadGrid = useCallback(async (iso: string) => {
    const request = ++latestGrid.current;
    setLoadingGrid(true);
    try {
      const res = await getAvailabilityGrid(iso);
      if (request !== latestGrid.current) return;
      setGrid(res.success ? res.data : []);
    } finally {
      if (request === latestGrid.current) setLoadingGrid(false);
    }
  }, []);

  useEffect(() => { loadGrid(dateISO); }, [dateISO, loadGrid]);
  useEffect(() => {
    let live = true;
    getAvailabilityMonth(year, month).then((res) => {
      // Ignore a month that is no longer the one in the heading.
      if (live) setMonthData(res.success ? res.data : null);
    });
    return () => {
      live = false;
    };
  }, [year, month]);

  function shiftDay(delta: number) {
    const d = new Date(dateISO);
    d.setDate(d.getDate() + delta);
    pickDay(isoOf(d));
  }
  function shiftMonth(delta: number) {
    let m = month + delta, y = year;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    setMonth(m); setYear(y);
  }

  // Picking a day also turns the month card to that day's month.
  function pickDay(iso: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
    setDateISO(iso);
    const [y, m] = iso.split("-").map(Number);
    if (y && m) {
      setYear(y);
      setMonth(m);
    }
  }

  // What narrows the day card. Nothing here is sent to the server.
  const [hallQuery, setHallQuery] = useState("");
  const [minGuests, setMinGuests] = useState("");
  const [slot, setSlot] = useState("ANY");
  const shownHalls = useMemo(() => {
    if (!grid) return [];
    const q = hallQuery.trim().toLowerCase();
    const guests = Number(minGuests);
    return grid.filter((v) => {
      if (q && !v.venueName.toLowerCase().includes(q)) return false;
      if (Number.isFinite(guests) && guests > 0 && v.capacity < guests) return false;
      if (slot !== "ANY" && v.slots[slot]?.status !== "FREE") return false;
      return true;
    });
  }, [grid, hallQuery, minGuests, slot]);
  const narrowed = hallQuery.trim() !== "" || minGuests !== "" || slot !== "ANY";

  // The month card: for each day, how many halls are free all day (no slot
  // booked and no blackout). Counted from the month read the page already makes.
  const freeByDay = useMemo(() => {
    if (!monthData) return null;
    const free = new Map<number, number>();
    for (const v of monthData.rows) {
      for (const d of v.days) {
        if (d.booked === 0 && !d.blackout) free.set(d.day, (free.get(d.day) ?? 0) + 1);
      }
    }
    return free;
  }, [monthData]);
  const hallCount = monthData?.rows.length ?? 0;
  const daysInMonth = new Date(year, month, 0).getDate();
  // Monday first, as in the design.
  const leadBlanks = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  // India's day, not the machine's: the server runs on UTC, and between midnight and 5:30 am it ringed a different
  // "today" than the browser did.
  const todayISO = istDateKey(new Date());

  const pretty = new Date(dateISO).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: INDIA_TZ });
  const monthName = new Date(year, month - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const stepClass = listToolClass(false, "size-10 px-0");

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Slot Availability"
        description="Find a free slot or compare a whole month of availability."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="Previous day" className={stepClass} onClick={() => shiftDay(-1)}>
              <ChevronLeft className="size-4" />
            </button>
            <Input
              type="date"
              aria-label="Day"
              value={dateISO}
              onChange={(e) => pickDay(e.target.value)}
              className="h-10 w-[158px] rounded-[10px] bg-card font-[570]"
            />
            <button type="button" aria-label="Next day" className={stepClass} onClick={() => shiftDay(1)}>
              <ChevronRight className="size-4" />
            </button>
            <button type="button" className={listToolClass(false, "h-10 md:h-10")} onClick={() => pickDay(todayISO)}>
              Today
            </button>
          </div>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[272px_minmax(0,1fr)] lg:items-start">
        {/* Month card */}
        <section aria-label={`Month: ${monthName}`} className={`${LOOK_CARD} p-[15px] sm:p-[17px]`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className={LOOK_CARD_TITLE}>{monthName}</h2>
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="Previous month" className={listToolClass(false, "size-10 px-0 md:size-[30px] md:h-[30px] md:rounded-[8px]")} onClick={() => shiftMonth(-1)}>
                <ChevronLeft className="size-4" />
              </button>
              <button type="button" aria-label="Next month" className={listToolClass(false, "size-10 px-0 md:size-[30px] md:h-[30px] md:rounded-[8px]")} onClick={() => shiftMonth(1)}>
                <ChevronRight className="size-4" />
              </button>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-7 gap-[3px] text-center">
            {WEEKDAYS.map((w) => (
              <span key={w} className="pb-1.5 text-[11px] font-medium text-muted-foreground">
                {w}
              </span>
            ))}
            {Array.from({ length: leadBlanks }, (_, i) => (
              <span key={`blank-${i}`} aria-hidden />
            ))}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const day = i + 1;
              const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const free = freeByDay?.get(day) ?? 0;
              const chosen = iso === dateISO;
              const known = freeByDay !== null;
              const tone = chosen
                ? "bg-primary text-primary-foreground"
                : !known
                  ? "bg-muted/60 text-foreground"
                  : free === 0
                    ? "bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300"
                    : free < hallCount
                      ? "bg-[#fff6e4] text-[#7a4a0d] hover:bg-[#ffeecb] dark:bg-amber-950/40 dark:text-amber-200"
                      : "bg-[#e7f5ef] text-[#166650] hover:bg-[#d9eee5] dark:bg-emerald-950/40 dark:text-emerald-300";
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => pickDay(iso)}
                  aria-pressed={chosen}
                  aria-label={`${day} ${monthName}${known ? `: ${free} of ${hallCount} halls free all day` : ""}`}
                  className={`tap-exempt flex h-[44px] flex-col items-center justify-center rounded-[8px] leading-none outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${tone} ${iso === todayISO && !chosen ? "ring-1 ring-inset ring-primary/50" : ""}`}
                >
                  <span className="text-[13px] font-[650] tabular-nums">{day}</span>
                  <span className="mt-[5px] text-[10px] tabular-nums opacity-75">{known ? free : "·"}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-3.5 text-[12px] leading-snug text-muted-foreground">
            Small numbers show halls free all day{hallCount > 0 ? ` (of ${hallCount})` : ""}. Pick a day to see its slots.
          </p>
        </section>

        {/* Day card: halls × slots */}
        <section aria-label={`Slots on ${pretty}`} className={`${LOOK_CARD} min-w-0`}>
          <ListToolbar
            end={
              <span className="text-[12.5px] text-muted-foreground tabular-nums">
                {grid ? `${shownHalls.length}${narrowed ? ` of ${grid.length}` : ""} ${grid.length === 1 ? "hall" : "halls"}` : ""}
              </span>
            }
          >
            <ListSearch
              placeholder="Search halls"
              value={hallQuery}
              onChange={(e) => setHallQuery(e.target.value)}
              className="md:max-w-[272px]"
            />
            <label className="relative block w-[120px]">
              <Users className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                type="number"
                min={0}
                inputMode="numeric"
                placeholder="Guests"
                aria-label="Guests: show halls that hold at least this many"
                value={minGuests}
                onChange={(e) => setMinGuests(e.target.value)}
                className="h-10 w-full rounded-[9px] border border-input bg-card pl-9 pr-2 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/10 md:h-[38px] md:text-[13.3px]"
              />
            </label>
            <select
              aria-label="Slot: show halls free at this time"
              value={slot}
              onChange={(e) => setSlot(e.target.value)}
              className={listToolClass(slot !== "ANY", "pr-2")}
            >
              <option value="ANY">Any time</option>
              {SLOT_COLS.map((s) => (
                <option key={s.key} value={s.key}>
                  Free: {s.label}
                </option>
              ))}
            </select>
          </ListToolbar>
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            <p className="flex items-center gap-2 px-[15px] pt-3.5 text-[13px] font-[620] text-foreground sm:px-[22px]">
              <CalendarDays className="size-4 text-primary" aria-hidden />
              {pretty}
            </p>
            {loadingGrid ? (
              <div className="flex items-center justify-center py-14 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
            ) : !grid || grid.length === 0 ? (
              <EmptyState
                icon={<CalendarDays className="size-6" />}
                title="No active halls"
                description="Halls show here once they are added and switched on in Settings."
              />
            ) : shownHalls.length === 0 ? (
              <EmptyState
                icon={<CalendarDays className="size-6" />}
                title="No hall fits"
                description="No hall matches the search, the guest count and the slot on this day. Clear a filter or try another day."
                action={
                  <button
                    type="button"
                    className={listToolClass()}
                    onClick={() => {
                      setHallQuery("");
                      setMinGuests("");
                      setSlot("ANY");
                    }}
                  >
                    Clear filters
                  </button>
                }
              />
            ) : (
              <div className="overflow-x-auto px-[15px] pb-2 sm:px-[22px]">
                <table className="w-full min-w-[640px] table-fixed text-[13px]">
                  <thead>
                    <tr>
                      <th className="w-[30%] py-3.5 pr-3 text-left text-[13.5px] font-[650] text-foreground">Venue</th>
                      {SLOT_COLS.map((s) => (
                        <th key={s.key} className="px-[5px] py-3.5 text-center align-bottom">
                          <span className="block text-[13.5px] font-[650] text-foreground">{s.label}</span>
                          <span className="mt-1 block text-[11.5px] font-normal text-muted-foreground">
                            {slotHours(s.key) ?? (s.key === "FULL_DAY" ? "All 3 slots" : "\u00a0")}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shownHalls.map((v) => (
                      <tr key={v.venueId} className="border-t border-[color:var(--look-rule,var(--border))]">
                        <td className="py-3.5 pr-3">
                          <div className="truncate text-[13.7px] font-[620] text-foreground" title={v.venueName}>{v.venueName}</div>
                          <div className="mt-[3px] text-[12px] text-muted-foreground">Up to {v.capacity.toLocaleString("en-IN")} guests</div>
                        </td>
                        {SLOT_COLS.map((s) => {
                          const cell = v.slots[s.key];
                          // The whole-day cell of a day with one or two slots
                          // taken comes as "HOLD" with no booking behind it and
                          // the words "Partially booked" (or "blocked"). Nobody
                          // holds that day, so the cell says only those words.
                          const partDay = s.key === "FULL_DAY" && cell.status === "HOLD" && !cell.bookingId && !!cell.label;
                          return (
                            <td key={s.key} className="px-[5px] py-2.5">
                              <div className={`flex min-h-[42px] flex-col items-center justify-center rounded-[9px] border px-2 py-1.5 text-center text-[12.5px] leading-tight ${STATUS_STYLE[cell.status] ?? STATUS_STYLE.FREE}`}>
                                <div className="font-[620]">{partDay ? cell.label : (STATUS_WORD[cell.status] ?? cell.status)}</div>
                                {cell.label && !partDay && <div className="mt-0.5 max-w-full truncate text-[11.5px] opacity-80" title={cell.label}>{cell.label}</div>}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Month by hall: the heat strip */}
      <SectionCard title={`Month by hall: ${monthName}`} description="One square per day. Pick a square to see that day's slots.">
        {!monthData ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : monthData.rows.length === 0 ? (
          <p className="py-4 text-[13px] text-muted-foreground">No active halls.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="text-[12px]">
                <thead>
                  <tr>
                    <th className="sticky left-0 bg-card px-2 py-1 text-left font-medium">Venue</th>
                    {Array.from({ length: monthData.days }, (_, i) => (
                      <th key={i} className="w-5 px-0 py-1 text-center font-normal text-muted-foreground">{i + 1}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {monthData.rows.map((v) => (
                    <tr key={v.venueId}>
                      <td className="sticky left-0 bg-card px-2 py-1 text-xs font-medium whitespace-nowrap">{v.venueName}</td>
                      {v.days.map((d) => (
                        <td key={d.day} className="px-px py-px">
                          <button
                            type="button"
                            onClick={() => pickDay(isoOf(new Date(year, month - 1, d.day)))}
                            title={`${monthName.split(" ")[0]} ${d.day}: ${heatLabel(d.booked, d.blackout)}`}
                            aria-label={`${v.venueName}, ${d.day} ${monthName}: ${heatLabel(d.booked, d.blackout)}`}
                            className={`tap-exempt h-5 w-5 rounded-sm ${heatColor(d.booked, d.blackout)} outline-none hover:ring-2 hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary`}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
              <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-emerald-100 dark:bg-emerald-900/60" /> free</span>
              <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-amber-300" /> 1 slot</span>
              <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-orange-400" /> 2 slots</span>
              <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-rose-500" /> full</span>
              <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-zinc-700 dark:bg-zinc-500" /> blackout</span>
            </div>
          </>
        )}
      </SectionCard>
    </div>
  );
}

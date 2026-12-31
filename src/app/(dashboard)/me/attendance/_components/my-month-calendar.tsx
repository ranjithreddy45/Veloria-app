"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, CalendarDays, Loader2, MapPin } from "lucide-react";
import { LIST_STEP, listToolClass } from "@/components/ui/list-card";
import { LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import { getMyAttendance } from "@/actions/hr-attendance.actions";
import { PunchDetails } from "@/app/(dashboard)/people/attendance/_components/punch-details";

// ============================================================
// My Month Calendar — employee self-service attendance grid.
// ------------------------------------------------------------
// A real month calendar (Mon..Sun) colour-coded by AttendanceStatus.
// Colours MIRROR the admin muster grid so the two views agree.
// Everything is computed in UTC because AttendanceRecord.date is
// stored at UTC midnight — using local getDate()/getDay() would
// shift a day across timezones.
// ============================================================

type AttendanceStatus =
  | "PRESENT"
  | "ABSENT"
  | "HALF_DAY"
  | "WFH"
  | "ON_LEAVE"
  | "HOLIDAY"
  | "WEEKEND";

/** Serialisable day record passed server → client (Dates as ISO strings). */
export interface MyAttendanceDay {
  date: string; // ISO instant (UTC midnight of the day)
  status: AttendanceStatus;
  checkInAt: string | null;
  checkOutAt: string | null;
  workedMinutes: number;
  // Geo-tag of the day's check-in (self-scoped — only ever the viewer's own).
  siteName: string | null;
  locationVerified: boolean | null;
  lat: number | null;
  lng: number | null;
  visitType: string | null;
}

/**
 * GPS verification chip, mirroring the admin muster + checkIn() semantics:
 *   true → matched a site radius; false → outside/flagged; null → n/a.
 */
function verifyMeta(v: boolean | null): { label: string; cell: string } {
  if (v === true) return { label: "Verified", cell: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" };
  if (v === false) return { label: "Unverified", cell: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" };
  return { label: "No geo", cell: "bg-muted text-muted-foreground" };
}

// Colour map mirrors people/attendance/muster STATUS_META.
const STATUS_META: Record<AttendanceStatus, { label: string; cell: string }> = {
  PRESENT:  { label: "Present",   cell: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" },
  WFH:      { label: "WFH",       cell: "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/50 dark:text-cyan-300" },
  HALF_DAY: { label: "Half day",  cell: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" },
  ON_LEAVE: { label: "On leave",  cell: "bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300" },
  ABSENT:   { label: "Absent",    cell: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" },
  HOLIDAY:  { label: "Holiday",   cell: "bg-violet-100 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300" },
  WEEKEND:  { label: "Week off",  cell: "bg-muted text-muted-foreground" },
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Format an ISO instant as IST clock time, e.g. "3:42 PM". */
function istTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata",
  });
}

function workedLabel(min: number): string {
  if (min <= 0) return "—";
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

/** Convert action records (Date-or-string fields) to serialisable days. */
function normalize(
  records: ReadonlyArray<{
    date: Date | string;
    status: string;
    checkInAt: Date | string | null;
    checkOutAt: Date | string | null;
    workedMinutes: number;
    siteId?: string | null;
    locationVerified?: boolean | null;
    checkInLat?: number | null;
    checkInLng?: number | null;
    visitType?: string | null;
  }>,
  sites: Record<string, string>,
): MyAttendanceDay[] {
  return records.map((r) => ({
    date: new Date(r.date).toISOString(),
    status: r.status as AttendanceStatus,
    checkInAt: r.checkInAt ? new Date(r.checkInAt).toISOString() : null,
    checkOutAt: r.checkOutAt ? new Date(r.checkOutAt).toISOString() : null,
    workedMinutes: r.workedMinutes,
    siteName: r.siteId ? sites[r.siteId] ?? null : null,
    locationVerified: r.locationVerified ?? null,
    lat: r.checkInLat ?? null,
    lng: r.checkInLng ?? null,
    visitType: r.visitType ?? null,
  }));
}

export function MyMonthCalendar({
  initialYear,
  initialMonth,
  initialRecords,
}: {
  initialYear: number;
  /** 0-indexed month, matching getMyAttendance / getUTCMonth. */
  initialMonth: number;
  initialRecords: MyAttendanceDay[];
}) {
  const [year, setYear] = React.useState(initialYear);
  const [month, setMonth] = React.useState(initialMonth); // 0-indexed
  const [records, setRecords] = React.useState<MyAttendanceDay[]>(initialRecords);
  // A punch refreshes the page: take the new records, or today stays "not recorded".
  const [lastInitial, setLastInitial] = React.useState(initialRecords);
  if (lastInitial !== initialRecords) {
    setLastInitial(initialRecords);
    if (year === initialYear && month === initialMonth) setRecords(initialRecords);
  }
  const [selected, setSelected] = React.useState<number | null>(null);
  const [pending, startTransition] = React.useTransition();

  // Current UTC day, used for the "today" ring and future guards.
  const now = new Date();
  const curY = now.getUTCFullYear();
  const curM = now.getUTCMonth();
  const curD = now.getUTCDate();

  const isCurrentMonth = year === curY && month === curM;
  const isFutureMonth = year > curY || (year === curY && month > curM);

  // Map day-of-month → record, keyed by the record's UTC date.
  const byDay = React.useMemo(() => {
    const map = new Map<number, MyAttendanceDay>();
    for (const r of records) {
      const d = new Date(r.date);
      map.set(d.getUTCDate(), r);
    }
    return map;
  }, [records]);

  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  // Weekday of the 1st, converted to Monday-first (0 = Mon … 6 = Sun).
  const firstDow = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;

  function go(nextYear: number, nextMonth: number) {
    // Never navigate beyond the current month.
    if (nextYear > curY || (nextYear === curY && nextMonth > curM)) return;
    setSelected(null);
    startTransition(async () => {
      const data = await getMyAttendance(nextYear, nextMonth);
      setYear(nextYear);
      setMonth(nextMonth);
      if (data && "linked" in data && data.linked && Array.isArray(data.records)) {
        setRecords(normalize(data.records, data.sites ?? {}));
      } else {
        setRecords([]);
      }
    });
  }

  function prev() {
    const m = month - 1;
    if (m < 0) go(year - 1, 11);
    else go(year, m);
  }
  function next() {
    if (isCurrentMonth) return; // guard: no future
    const m = month + 1;
    if (m > 11) go(year + 1, 0);
    else go(year, m);
  }
  function today() {
    if (isCurrentMonth) return;
    go(curY, curM);
  }

  const nextDisabled = isCurrentMonth || isFutureMonth || pending;

  // Build the grid cells: leading blanks + one per day.
  const cells: Array<{ day: number | null }> = [];
  for (let i = 0; i < firstDow; i++) cells.push({ day: null });
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d });

  const selectedRec = selected != null ? byDay.get(selected) ?? null : null;

  return (
    /* p-3 at phone width buys ~16px back for the 7-column grid — at p-5 each day
     * cell is only 38px wide, which reads as a cramped strip on a 375px screen. */
    <section className={`${LOOK_CARD} min-w-0 p-3 sm:p-5`}>
      {/* Header + navigation. Wraps on a phone: the month title plus Today +
       * two arrow buttons (44px each under the coarse-pointer rule) are wider
       * than 375px, and without wrapping the arrows overflow the card. */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-violet-100 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300">
            <CalendarDays className="size-4" />
          </span>
          <div>
            <h2 className={LOOK_CARD_TITLE}>
              {MONTH_NAMES[month]} <span className="numeric">{year}</span>
            </h2>
            <p className="text-[12.5px] leading-snug text-muted-foreground">My attendance calendar</p>
          </div>
          {pending && <Loader2 className="ml-1 size-4 animate-spin text-muted-foreground" />}
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" className={listToolClass(false, "disabled:pointer-events-none disabled:opacity-45 md:h-[34px]")} onClick={today} disabled={isCurrentMonth || pending}>
            Today
          </button>
          <button type="button" className={LIST_STEP} onClick={prev} disabled={pending} aria-label="Previous month" title="Previous month">
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button type="button" className={LIST_STEP} onClick={next} disabled={nextDisabled} aria-label="Next month" title="Next month">
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {WEEKDAYS.map((w) => (
          <div key={w} className="pb-1 text-center text-[12px] font-semibold text-muted-foreground">
            {w}
          </div>
        ))}
      </div>

      {/* Day grid */}
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((c, i) => {
          if (c.day == null) return <div key={`b${i}`} aria-hidden />;
          const day = c.day;
          const rec = byDay.get(day) ?? null;
          const meta = rec ? STATUS_META[rec.status] : null;
          const isToday = year === curY && month === curM && day === curD;
          const isFuture = year > curY || (year === curY && month > curM) || (isCurrentMonth && day > curD);
          const isSelected = selected === day;

          const title = rec
            ? `${meta?.label ?? rec.status}${rec.checkInAt ? ` · In ${istTime(rec.checkInAt)}` : ""}${rec.checkOutAt ? ` · Out ${istTime(rec.checkOutAt)}` : ""}${rec.workedMinutes > 0 ? ` · ${workedLabel(rec.workedMinutes)}` : ""}`
            : isFuture
              ? undefined
              : "No record";

          return (
            <button
              key={day}
              type="button"
              title={title}
              onClick={() => setSelected(isSelected ? null : day)}
              className={cn(
                "flex aspect-square flex-col items-center justify-center gap-0.5 rounded-xl border text-sm transition",
                meta ? meta.cell : "bg-transparent text-muted-foreground",
                meta ? "border-transparent" : "border-dashed border-border",
                isFuture && !meta && "opacity-40",
                isSelected && "ring-2 ring-primary ring-offset-1 ring-offset-background",
                isToday && !isSelected && "ring-2 ring-violet-400 ring-offset-1 ring-offset-background dark:ring-violet-500",
                "hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              )}
            >
              <span className={cn("numeric text-copy font-semibold", isToday && "underline underline-offset-2")}>
                {day}
              </span>
              {rec && rec.workedMinutes > 0 && (
                <span className="numeric hidden text-meta leading-none opacity-80 sm:block">
                  {workedLabel(rec.workedMinutes)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Selected-day detail line, then its photos and places below */}
      {selectedRec ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[10px] border border-border bg-muted/40 px-3.5 py-2.5 text-detail">
          <span className="font-medium">
            {new Date(selectedRec.date).toLocaleDateString("en-IN", {
              weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
            })}
          </span>
          <span className={cn("rounded px-1.5 py-0.5 text-meta font-semibold", STATUS_META[selectedRec.status].cell)}>
            {STATUS_META[selectedRec.status].label}
          </span>
          <span className="text-muted-foreground">
            In: <span className="numeric text-foreground">{selectedRec.checkInAt ? istTime(selectedRec.checkInAt) : "—"}</span>
          </span>
          <span className="text-muted-foreground">
            Out: <span className="numeric text-foreground">{selectedRec.checkOutAt ? istTime(selectedRec.checkOutAt) : "—"}</span>
          </span>
          <span className="text-muted-foreground">
            Worked: <span className="numeric text-foreground">{workedLabel(selectedRec.workedMinutes)}</span>
          </span>
          {/* Geo-tag of the day's check-in. */}
          {selectedRec.visitType === "CLIENT" ? (
            <span className="text-muted-foreground">Client visit — no geo required</span>
          ) : (
            <>
              <span className="text-muted-foreground">
                Site: <span className="text-foreground">{selectedRec.siteName ?? "—"}</span>
              </span>
              <span className={cn("rounded px-1.5 py-0.5 text-meta font-semibold", verifyMeta(selectedRec.locationVerified).cell)}>
                {verifyMeta(selectedRec.locationVerified).label}
              </span>
              {selectedRec.lat != null && selectedRec.lng != null && (
                <a
                  href={`https://www.google.com/maps?q=${selectedRec.lat},${selectedRec.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open check-in location in Google Maps"
                  className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  <MapPin className="size-3.5" />
                  <span className="numeric">{selectedRec.lat.toFixed(5)}, {selectedRec.lng.toFixed(5)}</span>
                </a>
              )}
            </>
          )}
        </div>
      ) : selected != null ? (
        <div className="mt-3 rounded-[10px] border border-border bg-muted/40 px-3 py-2 text-[12.5px] text-muted-foreground">
          No attendance recorded for day {selected}.
        </div>
      ) : null}

      {selectedRec?.checkInAt && (
        <div className="mt-2">
          <PunchDetails day={selectedRec.date.slice(0, 10)} version={`${selectedRec.checkInAt}:${selectedRec.checkOutAt ?? ""}`} />
        </div>
      )}

      {/* Legend */}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border pt-3 text-[12px] text-muted-foreground">
        {(Object.keys(STATUS_META) as AttendanceStatus[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={cn("inline-block size-3 rounded", STATUS_META[k].cell)} />
            {STATUS_META[k].label}
          </span>
        ))}
      </div>
    </section>
  );
}

"use client";

import { CalendarDaysIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import type { CalendarEvent } from "./calendar-types";
import { AgendaDay } from "./event-row";

// ============================================================
// List: the month's events as a dated list, earliest day first. Days with
// nothing on them are left out. Picking a date shows it in the day card.
// ============================================================

interface ListViewProps {
  /** "December 2026", for screen readers and the empty state. */
  label: string;
  /** "2026-12": only this month's days are listed. */
  monthKey: string;
  eventsByDay: ReadonlyMap<string, CalendarEvent[]>;
  todayKey: string;
  selectedKey: string;
  onSelect: (dayKey: string) => void;
  loading: boolean;
  /** Some kinds are switched off in Filters, so an empty list may not mean an empty month. */
  filtered: boolean;
}

export function ListView({ label, monthKey, eventsByDay, todayKey, selectedKey, onSelect, loading, filtered }: ListViewProps) {
  const days = [...eventsByDay.keys()].filter((key) => key.startsWith(monthKey)).sort();
  return (
    <div
      role="region"
      aria-label={`Events in ${label}`}
      aria-busy={loading}
      className={cn("border-t border-border", loading && "pointer-events-none opacity-60")}
    >
      {days.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
          <CalendarDaysIcon className="size-7 text-primary/70" aria-hidden />
          <p className="text-[14px] font-semibold text-foreground">Nothing to list in {label}</p>
          <p className="max-w-sm text-[13px] leading-relaxed text-muted-foreground">
            {filtered
              ? "Some kinds are switched off in Filters. Switch them back on to see everything."
              : "No bookings, enquiries or blocked dates this month."}
          </p>
        </div>
      ) : (
        days.map((dayKey) => (
          <AgendaDay
            key={dayKey}
            dayKey={dayKey}
            events={eventsByDay.get(dayKey) ?? []}
            isToday={dayKey === todayKey}
            selected={dayKey === selectedKey}
            onSelect={onSelect}
          />
        ))
      )}
    </div>
  );
}

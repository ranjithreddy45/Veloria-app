"use client";

import { format } from "date-fns";

import { dayKeyToDate } from "@/lib/crm/ist-month";
import { cn } from "@/lib/utils";
import { weekOf } from "./calendar-days";
import { FOCUS } from "./calendar-look";
import type { CalendarEvent } from "./calendar-types";
import { AgendaDay } from "./event-row";

// ============================================================
// Week: the seven days, Sunday to Saturday, of the week the picked day is
// in, with every event of each day listed. It reads the month already on
// screen; a day of that week that falls in another month offers a way there
// instead of pretending to be empty.
// ============================================================

interface WeekViewProps {
  /** The day the day card is showing; its week is the one drawn. */
  selectedKey: string;
  /** "2026-12": the month whose events are loaded. */
  monthKey: string;
  eventsByDay: ReadonlyMap<string, CalendarEvent[]>;
  todayKey: string;
  onSelect: (dayKey: string) => void;
  loading: boolean;
}

export function WeekView({ selectedKey, monthKey, eventsByDay, todayKey, onSelect, loading }: WeekViewProps) {
  const days = weekOf(selectedKey);
  const first = dayKeyToDate(days[0]!);
  const last = dayKeyToDate(days[6]!);
  return (
    <div
      role="region"
      aria-label={`Week of ${format(first, "d MMMM")} to ${format(last, "d MMMM")}`}
      aria-busy={loading}
      className={cn("border-t border-border", loading && "pointer-events-none opacity-60")}
    >
      {days.map((dayKey) => {
        const loaded = dayKey.startsWith(monthKey);
        const month = format(dayKeyToDate(dayKey), "MMMM");
        return (
          <AgendaDay
            key={dayKey}
            dayKey={dayKey}
            events={loaded ? (eventsByDay.get(dayKey) ?? []) : []}
            isToday={dayKey === todayKey}
            selected={dayKey === selectedKey}
            onSelect={onSelect}
            empty={
              loaded ? (
                "Nothing on this day."
              ) : (
                <button
                  type="button"
                  onClick={() => onSelect(dayKey)}
                  className={cn(
                    "inline-flex min-h-10 items-center rounded-md text-[13px] font-semibold text-primary underline-offset-4 hover:underline",
                    FOCUS
                  )}
                >
                  This day is in {month}. Open {month}
                </button>
              )
            }
          />
        );
      })}
    </div>
  );
}

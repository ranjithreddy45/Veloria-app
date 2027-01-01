"use client";

import { CircleHelpIcon } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PAGE_HELP } from "@/lib/page-help";
import { cn } from "@/lib/utils";
import { FOCUS } from "./calendar-look";

// ============================================================
// "Help & shortcuts", at the foot of the page: the page's own help
// (PAGE_HELP["bookings-calendar"], the words <PageHelp> shows), then what the
// colours mean and the keys that work on the month grid.
// ============================================================

const KEYS: [string, string][] = [
  ["Arrow keys", "Move a day or a week"],
  ["Home / End", "Start or end of the week"],
  ["Page Up / Page Down", "Previous or next month"],
  ["Enter", "Show the day in the day card"],
];

export function CalendarHelp({ leadsAvailable }: { leadsAvailable: boolean }) {
  const help = PAGE_HELP["bookings-calendar"];
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "inline-flex min-h-10 items-center gap-2 rounded-md text-[13px] font-semibold text-muted-foreground transition-colors hover:text-primary",
          FOCUS
        )}
      >
        <CircleHelpIcon className="size-[17px]" aria-hidden />
        Help &amp; shortcuts
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="max-h-(--radix-popover-content-available-height) w-[340px] max-w-[calc(100vw-2rem)] overflow-y-auto bg-popover text-[13px] leading-relaxed">
        {help && (
          <>
            <p className="mb-1.5 text-[13.5px] font-semibold text-foreground">{help.title}</p>
            <div className="space-y-2 text-muted-foreground">{help.body}</div>
          </>
        )}
        <p className="mb-1 mt-3 text-[13.5px] font-semibold text-foreground">What the colours mean</p>
        <p className="text-muted-foreground">
          {leadsAvailable
            ? "Green is a confirmed booking. Amber is a won deal that still needs a slot. Purple is an open enquiry. Grey with stripes is blocked: a blackout date or a booking on hold."
            : "Green is a confirmed booking. Grey with stripes is blocked: a blackout date or a booking on hold."}{" "}
          Pick a day to see its schedule and its free slots, and to book from there.
        </p>
        <p className="mb-1 mt-3 text-[13.5px] font-semibold text-foreground">Keys on the month grid</p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted-foreground">
          {KEYS.map(([key, what]) => (
            <div key={key} className="contents">
              <dt className="font-semibold text-foreground">{key}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

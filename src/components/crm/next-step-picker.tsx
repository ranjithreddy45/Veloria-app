"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { nextStepChoices } from "@/lib/crm/after-call";
import { DEFAULT_FOLLOW_UP_TIME, FOLLOW_UP_TIME_SLOTS, istAt, istDateKeyOf, parseSlot } from "@/lib/crm/follow-up-time";
import { cn } from "@/lib/utils";

/** One big, thumb-sized answer. */
export function Choice({ on, onClick, wrap, children }: { on: boolean; onClick: () => void; wrap?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "min-h-11 rounded-xl border px-1 text-body font-medium transition-colors",
        wrap ? "leading-tight" : "whitespace-nowrap",
        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

/** "When next?": one tap for the usual answers, or any other day and time. */
export function NextStepPicker({ now, onPick }: { now: Date; onPick: (at: Date | null) => void }) {
  const choices = nextStepChoices(now);
  const [pick, setPick] = React.useState<number | "other" | null>(null);
  const [day, setDay] = React.useState("");
  const [time, setTime] = React.useState(DEFAULT_FOLLOW_UP_TIME);

  function other(nextDay: string, nextTime: string) {
    const slot = parseSlot(nextTime);
    setPick("other");
    setDay(nextDay);
    setTime(nextTime);
    onPick(nextDay && slot ? istAt(nextDay, slot.hour, slot.minute) : null);
  }

  return (
    <div className="space-y-2">
      <p className="text-detail font-semibold">Follow up next</p>
      <div role="group" aria-label="Follow up next" className="grid grid-cols-2 gap-2">
        {choices.map((c, i) => (
          <Choice
            key={c.label}
            on={pick === i}
            onClick={() => {
              setPick(i);
              onPick(c.at);
            }}
          >
            {c.label}
          </Choice>
        ))}
        <Choice on={pick === "other"} onClick={() => other(day, time)}>
          Another time
        </Choice>
      </div>
      {pick === "other" && (
        <div className="grid grid-cols-2 gap-2">
          <Input type="date" value={day} min={istDateKeyOf(now)} onChange={(e) => other(e.target.value, time)} aria-label="Follow-up date" />
          <Select value={time} onValueChange={(v) => other(day, v)}>
            <SelectTrigger aria-label="Follow-up time" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FOLLOW_UP_TIME_SLOTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}

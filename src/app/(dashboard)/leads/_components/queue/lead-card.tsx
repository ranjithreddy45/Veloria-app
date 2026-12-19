"use client";

import Link from "next/link";
import { Checkbox } from "@/components/ui/checkbox";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import {
  budgetText,
  CallLink,
  displayFor,
  eventDay,
  GoodFitFlag,
  guestText,
  NextAction,
  Owner,
  propertyText,
  RowMenu,
  SourceWithCaller,
  StaleFlag,
  StatusPicker,
  useLastActivity,
  useLeadAge,
  WhatsAppButton,
} from "./lead-row-parts";

/** One lead on a phone: who, what to do now, what they want, and Call under the thumb. */
export function LeadCard({
  lead,
  selecting,
  selected,
  onSelect,
}: {
  lead: LeadQueueRow;
  selecting: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
}) {
  const { display } = displayFor(lead);
  const activity = useLastActivity(lead);
  const age = useLeadAge(lead);
  const wants = [propertyText(lead).main, display.eventType, eventDay(lead), guestText(lead), budgetText(lead).main].filter(Boolean);

  return (
    <li className={cn("surface-glass space-y-2 rounded-2xl border border-border p-3", selected && "border-primary/50 bg-primary/5")}>
      <div className="flex items-center gap-2">
        {selecting && (
          <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} disabled={!lead.canChange} aria-label={`Select ${display.primary}`} className="size-5" />
        )}
        <Link
          href={`/leads/${lead.id}`}
          data-morph={`lead-title-${lead.id}`}
          title={lead.title}
          className="min-w-0 flex-1 truncate py-2 text-copy font-semibold text-foreground"
        >
          {display.primary}
        </Link>
        <StatusPicker lead={lead} />
      </div>

      <NextAction lead={lead} />

      <p className="line-clamp-2 text-detail text-foreground/85">
        {wants.length ? wants.join(" · ") : "No event details recorded yet"}
      </p>

      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <SourceWithCaller lead={lead} />
            <Owner lead={lead} />
            <GoodFitFlag lead={lead} />
            <StaleFlag lead={lead} />
          </div>
          <p className="truncate text-meta text-muted-foreground">
            Came in {age} · {activity ? `${activity.what} (${activity.who.split(" ")[0]})` : "nothing logged"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <WhatsAppButton lead={lead} className="size-11 p-0" />
          <CallLink lead={lead} className="h-11 px-4">
            Call
          </CallLink>
          <RowMenu lead={lead} />
        </div>
      </div>
    </li>
  );
}

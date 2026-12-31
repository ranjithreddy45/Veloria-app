"use client";

import * as React from "react";
import Link from "next/link";
import { Checkbox } from "@/components/ui/checkbox";
import { shortSpan } from "@/lib/crm/lead-queue";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { EventCell } from "./lead-table-simple";
import {
  budgetText,
  CallLink,
  displayFor,
  guestText,
  LeadFace,
  NextAction,
  openLeadFromRow,
  Owner,
  phoneText,
  RowMenu,
  SourceWithCaller,
  StatusPicker,
  useLastActivity,
  useLeadAge,
  WhatsAppButton,
} from "./lead-row-parts";
import { useNow } from "./now-context";

/** One lead on a phone: who, where it stands, what they want, what to do now, and Call under the thumb. */
export function LeadCard({
  lead,
  selected,
  onSelect,
}: {
  lead: LeadQueueRow;
  selected: boolean;
  onSelect: (on: boolean) => void;
}) {
  const { fullName, display } = displayFor(lead);
  const now = useNow();
  const activity = useLastActivity(lead);
  const age = useLeadAge(lead);
  const stale = lead.staleSince ? shortSpan(now.getTime() - new Date(lead.staleSince).getTime()) : null;
  const facts = [guestText(lead), budgetText(lead).main, lead.goodFit && "Good fit", `Came in ${age}`, activity?.what ?? "Nothing logged"].filter(Boolean);

  return (
    <li
      onClick={openLeadFromRow}
      className={cn("min-w-0 cursor-pointer rounded-[15px] border border-border bg-card px-[13px] pb-[9px] pt-[13px] shadow-sm", selected && "border-primary/50 bg-[color-mix(in_oklab,var(--primary)_5%,var(--card))]")}
    >
      <div className="flex items-center gap-[9px]">
        <LeadFace seed={lead.contact.id} name={fullName || display.primary} className="size-[35px]" />
        <div className="min-w-0 flex-1 leading-[1.35]">
          <Link
            href={`/leads/${lead.id}`}
            data-lead-link
            data-morph={`lead-title-${lead.id}`}
            title={lead.title}
            className="tap-exempt block truncate rounded text-[14px] font-semibold tracking-[-0.018em] text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {display.primary}
          </Link>
          <Link
            href={`/contacts/${lead.contact.id}`}
            title={fullName || undefined}
            className="mt-[3px] block truncate rounded text-[12px] tabular-nums pointer-coarse:-mb-3.5 text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {phoneText(lead.contact.phone) || display.secondaryName || "No phone number"}
          </Link>
        </div>
        <div className="max-w-[45%] shrink-0">
          <StatusPicker lead={lead} variant="soft" />
        </div>
        {/* A thumb-sized area around a small box. */}
        <label className="-my-2 -ml-3 -mr-[13px] grid size-11 shrink-0 place-items-center">
          <Checkbox
            checked={selected}
            onCheckedChange={(v) => onSelect(v === true)}
            disabled={!lead.canChange}
            aria-label={`Select ${display.primary}`}
            className="tap-exempt size-[17px] rounded-[4px] [&_svg]:size-3"
          />
        </label>
      </div>

      <div className="flex items-center justify-between gap-2 py-[13px]">
        <EventCell lead={lead} className="flex-1 gap-2 [&_[data-event-picture]]:size-[34px]" />
        <NextAction lead={lead} variant="plain" className="w-[42%] shrink-0" />
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pb-2.5 [&_button]:mt-0">
        <SourceWithCaller lead={lead} />
        <span className="min-w-0 flex-1 basis-44 text-[11px] leading-snug text-muted-foreground">
          {stale && <span className="font-medium text-amber-800 dark:text-amber-300">Stale {stale} · </span>}
          {facts.join(" · ")}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
        <div className="min-w-0 [&>button]:min-h-10 [&>button]:px-3">
          <Owner lead={lead} variant="row" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CallLink lead={lead} soft className="size-11" />
          <WhatsAppButton lead={lead} soft className="size-11" />
          <RowMenu lead={lead} className="size-11 rounded-[9px] bg-muted/60" />
        </div>
      </div>
    </li>
  );
}

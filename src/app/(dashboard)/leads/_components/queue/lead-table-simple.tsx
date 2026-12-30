"use client";

import * as React from "react";
import Link from "next/link";

import { DotAvatar } from "@/components/shared/dot-avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { QUEUE_GROUP_LABEL, type QueueGroup } from "@/lib/crm/lead-queue";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { SortHeader } from "./lead-table";
import {
  CallLink,
  displayFor,
  eventDay,
  GoodFitFlag,
  guestText,
  NextAction,
  NOT_LOGGED,
  Owner,
  propertyText,
  RowMenu,
  StaleFlag,
  StatusPicker,
  useLastActivity,
  WhatsAppButton,
} from "./lead-row-parts";

// ============================================================
// The simple leads table: six roomy columns, for working the list rather
// than studying it. Who, what they want, where it stands, what to do next,
// whose it is, and the buttons to do it.
//
// Same rows, order, headings and selection as the full table (lead-table.tsx),
// which stays one click away under Columns for source, budget, scores and
// the rest.
// ============================================================

function LastLine({ lead }: { lead: LeadQueueRow }) {
  const a = useLastActivity(lead);
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-meta text-muted-foreground">
      <span title={a ? formatFollowUp(lead.lastTouchedAt) : NOT_LOGGED}>{a ? `Last: ${a.what}` : lead.action ? "Nothing logged yet" : null}</span>
      <StaleFlag lead={lead} />
    </span>
  );
}

export function LeadTableSimple({
  rows,
  groupCounts,
  selected,
  onSelect,
}: {
  rows: LeadQueueRow[];
  groupCounts: Partial<Record<QueueGroup, number>> | null;
  selected: Set<string>;
  onSelect: (ids: string[], on: boolean) => void;
}) {
  const ids = rows.filter((r) => r.canChange).map((r) => r.id);
  const chosen = ids.filter((id) => selected.has(id)).length;
  // Widths follow this box, not the window: the side menu takes its share first.
  // On a 1366px laptop the box is under 1000px, so everything tightens a step.
  const th = "whitespace-nowrap px-2 py-2.5 font-medium @[1100px]:px-3";
  const td = "px-2 py-3 align-middle @[1100px]:px-3";

  return (
    <div className="@container">
    <div className="surface-glass overflow-x-auto rounded-[22px] border border-border">
      <table className="w-full border-collapse text-left text-detail">
        <thead>
          <tr className="border-b border-border bg-muted/30 text-meta font-medium text-muted-foreground">
            <th scope="col" className="py-2.5 pl-3 pr-2 font-medium @[1100px]:pl-4 @[1100px]:pr-3">
              <span className="flex items-center gap-3">
                <Checkbox
                  checked={chosen === 0 ? false : chosen === ids.length ? true : "indeterminate"}
                  onCheckedChange={(v) => onSelect(ids, v === true)}
                  disabled={ids.length === 0}
                  aria-label="Select every lead on this page"
                />
                <SortHeader label="Lead" by="name" />
              </span>
            </th>
            <th scope="col" className={th}>
              <SortHeader label="Event and venue" by="event" />
            </th>
            <th scope="col" className={th}>Status</th>
            <th scope="col" className={th}>Next action</th>
            <th scope="col" className={th}>Owner</th>
            <th scope="col" className={cn(th, "text-right @[1100px]:pr-4")}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((lead, i) => {
            const { fullName, display } = displayFor(lead);
            const starts = groupCounts && lead.group !== rows[i - 1]?.group;
            const wants = [display.eventType, eventDay(lead)].filter(Boolean).join(" · ");
            const where = [propertyText(lead).main, guestText(lead)].filter(Boolean).join(" · ");
            return (
              <React.Fragment key={lead.id}>
                {starts && (
                  <tr className="border-b border-border/60 bg-muted/40">
                    <th scope="colgroup" colSpan={6} className="px-4 py-1.5 text-meta font-semibold text-foreground/80">
                      {QUEUE_GROUP_LABEL[lead.group]} <span className="font-normal tabular-nums text-muted-foreground">{groupCounts[lead.group]}</span>
                    </th>
                  </tr>
                )}
                <tr className={cn("border-b border-border/60 last:border-0 hover:bg-muted/40", selected.has(lead.id) && "bg-primary/5")}>
                  <td className="py-3 pl-3 pr-2 @[1100px]:pl-4 @[1100px]:pr-3">
                    <div className="flex items-center gap-3">
                      <Checkbox
                        checked={selected.has(lead.id)}
                        onCheckedChange={(v) => onSelect([lead.id], v === true)}
                        disabled={!lead.canChange}
                        aria-label={`Select ${display.primary}`}
                      />
                      <span className="hidden @[1000px]:block">
                        <DotAvatar seed={lead.contact.id} name={fullName || display.primary} size="md" />
                      </span>
                      <div className="min-w-0 max-w-36 leading-tight @[1100px]:max-w-44 @[1280px]:max-w-52">
                        <Link
                          href={`/leads/${lead.id}`}
                          data-morph={`lead-title-${lead.id}`}
                          title={lead.title}
                          className="block truncate text-body font-semibold text-foreground hover:underline"
                        >
                          {display.primary}
                        </Link>
                        <Link
                          href={`/contacts/${lead.contact.id}`}
                          title={fullName || undefined}
                          className="mt-0.5 block truncate text-detail tabular-nums text-muted-foreground hover:text-foreground/80 hover:underline"
                        >
                          {lead.contact.phone || display.secondaryName || "No phone number"}
                        </Link>
                      </div>
                    </div>
                  </td>
                  <td className={td}>
                    <div className="min-w-0 max-w-48 leading-tight @[1100px]:max-w-56 @[1280px]:max-w-72">
                      <p className="truncate text-body text-foreground/90">{wants || "No event details yet"}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-detail text-muted-foreground">
                        <span className="truncate" title={propertyText(lead).full}>{where || "Venue not chosen"}</span>
                        <GoodFitFlag lead={lead} />
                      </p>
                    </div>
                  </td>
                  <td className={td}>
                    {/* "Contact not Connected" takes two lines on a small laptop rather than pushing the buttons off the edge. */}
                    <div className="max-w-28 @max-[1100px]:[&_[title]]:whitespace-normal @max-[1100px]:[&_[title]]:text-left @max-[1100px]:[&_[title]]:leading-tight @max-[1100px]:[&_span:has(>[title])]:h-auto @max-[1100px]:[&_span:has(>[title])]:min-h-5 @max-[1100px]:[&_span:has(>[title])]:rounded-xl @max-[1100px]:[&_span:has(>[title])]:py-0.5 @[1100px]:max-w-none">
                      <StatusPicker lead={lead} />
                    </div>
                  </td>
                  <td className={td}>
                    <div className="flex flex-col items-start">
                      <NextAction lead={lead} className="max-w-40 @[1100px]:max-w-48 @[1280px]:max-w-56" />
                      <LastLine lead={lead} />
                    </div>
                  </td>
                  <td className={td}>
                    <Owner lead={lead} />
                  </td>
                  <td className="py-3 pl-2 pr-2 @[1100px]:px-3">
                    <div className="flex items-center justify-end gap-1 @[1100px]:gap-1.5">
                      <CallLink lead={lead} className="size-8 shrink-0 p-0 @[1100px]:size-9" />
                      <WhatsAppButton lead={lead} className="size-8 shrink-0 p-0 @[1100px]:size-9" />
                      <RowMenu lead={lead} />
                    </div>
                  </td>
                </tr>
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
    </div>
  );
}

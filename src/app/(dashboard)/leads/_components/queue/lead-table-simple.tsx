"use client";

import * as React from "react";
import Link from "next/link";

import { Checkbox } from "@/components/ui/checkbox";
import { QUEUE_GROUP_LABEL, type QueueGroup } from "@/lib/crm/lead-queue";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { EventPicture, shortDay } from "./event-picture";
import { BOX, SortHeader } from "./lead-table";
import {
  CallLink,
  displayFor,
  guestText,
  LeadFace,
  NextAction,
  openLeadFromRow,
  Owner,
  phoneText,
  propertyText,
  RowMenu,
  StatusPicker,
  WhatsAppButton,
} from "./lead-row-parts";
import { useNow } from "./now-context";

// ============================================================
// The simple leads table: six roomy columns, for working the list rather
// than studying it. Who, what they want, where it stands, what to do next,
// whose it is, and the buttons to do it. Clicking a row opens the lead.
//
// Same rows, order, headings and selection as the full table (lead-table.tsx),
// which stays one click away under Columns for source, budget, scores and
// the rest.
// ============================================================

/** What kind of event, when and where. Guests and fit are one hover away. */
export function EventCell({ lead, className }: { lead: LeadQueueRow; className?: string }) {
  const now = useNow();
  const { display } = displayFor(lead);
  const day = lead.eventDate ? shortDay(new Date(lead.eventDate), now) : null;
  const property = propertyText(lead);
  const more = [
    display.eventType,
    property.full ?? property.main,
    guestText(lead),
    lead.goodFit ? "Good fit: a real event date, and enough guests for the property" : null,
  ].filter(Boolean);
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)} title={more.join("\n") || undefined}>
      <EventPicture eventType={display.eventType} />
      <div className="min-w-0 leading-[1.35]">
        {/* When there is no room, the kind of event shortens; the date never does. */}
        <p className="flex text-[13px] font-semibold tracking-[-0.012em] text-foreground">
          <span className="truncate">{display.eventType ?? day ?? "No event details yet"}</span>
          {display.eventType && day && <span className="shrink-0 whitespace-pre font-medium"> · {day}</span>}
        </p>
        <p className="mt-[3px] truncate text-[12px] text-muted-foreground">{property.main ?? "Venue not chosen"}</p>
      </div>
    </div>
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
  const cell = "px-[11px]";

  return (
    <div className="@container">
      <div className="overflow-x-auto">
        {/* Fixed columns: long names shorten inside their own column, so the
            table can never grow wider than its box on a laptop. */}
        <table className="w-full min-w-[720px] table-fixed border-collapse text-left">
          <colgroup>
            <col className="w-10" />
            <col className="w-[20%]" />
            <col />
            <col className="w-[16%]" />
            <col className="w-[15.5%]" />
            <col className="w-[10.5%]" />
            <col className="w-[126px]" />
          </colgroup>
          <thead>
            <tr className="h-[39px] border-b border-border bg-muted/30 text-[12px] text-muted-foreground [&>th]:font-semibold">
              <th scope="col" className="pl-[19px]">
                <Checkbox
                  className={BOX}
                  checked={chosen === 0 ? false : chosen === ids.length ? true : "indeterminate"}
                  onCheckedChange={(v) => onSelect(ids, v === true)}
                  disabled={ids.length === 0}
                  aria-label="Select every lead on this page"
                />
              </th>
              <th scope="col" className={cell}>
                <SortHeader label="Lead" by="name" />
              </th>
              <th scope="col" className={cell}>
                <SortHeader label="Event & venue" by="event" />
              </th>
              <th scope="col" className={cell}>Status</th>
              <th scope="col" className={cell}>Next action</th>
              <th scope="col" className={cell}>Owner</th>
              <th scope="col" className="pl-1.5 pr-[15px] text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((lead, i) => {
              const { fullName, display } = displayFor(lead);
              const starts = groupCounts && lead.group !== rows[i - 1]?.group;
              return (
                <React.Fragment key={lead.id}>
                  {starts && (
                    <tr className="border-b border-border bg-muted/40">
                      <th scope="colgroup" colSpan={7} className="px-[19px] py-1.5 text-[12px] font-semibold text-foreground/80">
                        {QUEUE_GROUP_LABEL[lead.group]} <span className="font-normal tabular-nums text-muted-foreground">{groupCounts[lead.group]}</span>
                      </th>
                    </tr>
                  )}
                  <tr
                    onClick={openLeadFromRow}
                    className={cn("h-[70px] cursor-pointer border-b border-border last:border-0 hover:bg-muted/40", selected.has(lead.id) && "bg-primary/5 hover:bg-primary/5")}
                  >
                    <td className="p-0">
                      {/* The whole cell ticks the box, so a near miss does not open the lead. */}
                      <label className="flex h-[69px] cursor-pointer items-center pl-[19px]">
                        <Checkbox
                          className={BOX}
                          checked={selected.has(lead.id)}
                          onCheckedChange={(v) => onSelect([lead.id], v === true)}
                          disabled={!lead.canChange}
                          aria-label={`Select ${display.primary}`}
                        />
                      </label>
                    </td>
                    <td className={cell}>
                      <div className="flex items-center gap-2.5">
                        <LeadFace seed={lead.contact.id} name={fullName || display.primary} className="@max-[820px]:hidden" />
                        <div className="min-w-0 leading-[1.35]">
                          <Link
                            href={`/leads/${lead.id}`}
                            data-lead-link
                            data-morph={`lead-title-${lead.id}`}
                            title={lead.title}
                            className="tap-exempt block truncate rounded text-[14px] font-semibold tracking-[-0.018em] text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            {display.primary}
                          </Link>
                          <Link
                            href={`/contacts/${lead.contact.id}`}
                            title={fullName || undefined}
                            className="mt-[3px] block truncate rounded text-[12px] tabular-nums pointer-coarse:-mb-3.5 text-muted-foreground hover:text-foreground/80 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            {phoneText(lead.contact.phone) || display.secondaryName || "No phone number"}
                          </Link>
                        </div>
                      </div>
                    </td>
                    <td className={cell}>
                      <EventCell lead={lead} className="@max-[900px]:[&_img]:hidden" />
                    </td>
                    <td className={cell}>
                      <StatusPicker lead={lead} variant="soft" />
                    </td>
                    <td className={cell}>
                      <NextAction lead={lead} variant="plain" />
                    </td>
                    <td className={cn(cell, "@max-[860px]:[&_[data-owner-name]]:sr-only")}>
                      <Owner lead={lead} variant="row" />
                    </td>
                    <td className="pl-1.5 pr-[15px]">
                      <div className="flex items-center justify-end gap-[3px]">
                        <CallLink lead={lead} soft />
                        <WhatsAppButton lead={lead} soft />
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

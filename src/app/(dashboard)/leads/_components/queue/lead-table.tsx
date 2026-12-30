"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import { TeamChip } from "@/components/crm/team-switcher";
import { DotAvatar } from "@/components/shared/dot-avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { areaLabel } from "@/lib/crm/areas";
import { campaignLabel, hasClickId } from "@/lib/crm/campaign-label";
import { formatFollowUp, formatIstDate } from "@/lib/crm/follow-up-time";
import { QUEUE_GROUP_LABEL, type QueueGroup } from "@/lib/crm/lead-queue";
import { parseQueueSort, type QueueSortColumn } from "@/lib/crm/lead-queue-params";
import type { LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { AD_QUALITY_LABEL } from "./labels";
import {
  Blank,
  budgetText,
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
  ScoreChip,
  SourceWithCaller,
  StaleFlag,
  StatusPicker,
  useLastActivity,
  useLeadAge,
  WhatsAppButton,
} from "./lead-row-parts";
import { useQueueNav } from "./use-queue-nav";

interface Column {
  id: string;
  label: string;
  /** Shown unless the person hides it. The rest start hidden in the Columns menu. */
  base: boolean;
  sort?: QueueSortColumn;
  /** Dates and numbers open with the largest first; names and events do not. */
  descFirst?: boolean;
  cell: (props: { lead: LeadQueueRow }) => React.ReactNode;
}

function TwoLines({ main, note, title, tight }: { main: React.ReactNode; note?: React.ReactNode; title?: string; tight?: boolean }) {
  return (
    <div className={cn("min-w-0 leading-tight @[1280px]:max-w-36", tight ? "max-w-24" : "max-w-28")} title={title}>
      <div className="truncate text-detail text-foreground/90">{main}</div>
      {note ? <div className="truncate text-meta text-muted-foreground">{note}</div> : null}
    </div>
  );
}

function SourceCell({ lead }: { lead: LeadQueueRow }) {
  const age = useLeadAge(lead);
  return (
    <div className="flex flex-col items-start leading-tight">
      <SourceWithCaller lead={lead} />
      <span className="mt-0.5 whitespace-nowrap text-meta text-muted-foreground" title={formatIstDate(new Date(lead.createdAt))}>
        {age}
      </span>
    </div>
  );
}

function ActivityCell({ lead }: { lead: LeadQueueRow }) {
  const a = useLastActivity(lead);
  return (
    <div className="flex flex-col items-start gap-0.5">
      {a ? <TwoLines main={a.what} note={a.who} title={formatFollowUp(lead.lastTouchedAt)} tight /> : !lead.staleSince && <Blank title={NOT_LOGGED} />}
      <StaleFlag lead={lead} />
    </div>
  );
}

export const LEAD_COLUMNS: readonly Column[] = [
  {
    id: "next",
    label: "Next action",
    base: true,
    cell: ({ lead }) => (
      // Call sits beside the action, so it is never scrolled out of view.
      <div className="flex items-center gap-1 @[1380px]:gap-1.5">
        <CallLink lead={lead} className="size-7 shrink-0 p-0 @[1380px]:size-8" />
        <WhatsAppButton lead={lead} className="size-7 shrink-0 p-0 @[1380px]:size-8" />
        <NextAction lead={lead} className="w-34 @[1280px]:w-40 @[1380px]:w-46" />
      </div>
    ),
  },
  {
    id: "status",
    label: "Status",
    base: true,
    // "Contact not Connected" takes two lines on a small laptop rather than pushing Owner off the edge.
    cell: ({ lead }) => (
      <div className="max-w-28 @max-[1280px]:[&_[title]]:whitespace-normal @max-[1280px]:[&_[title]]:text-left @max-[1280px]:[&_[title]]:leading-tight @max-[1280px]:[&_span:has(>[title])]:h-auto @max-[1280px]:[&_span:has(>[title])]:min-h-5 @max-[1280px]:[&_span:has(>[title])]:rounded-xl @max-[1280px]:[&_span:has(>[title])]:py-0.5 @[1280px]:max-w-none">
        <StatusPicker lead={lead} />
      </div>
    ),
  },
  {
    id: "property",
    label: "Property",
    base: true,
    cell: ({ lead }) => {
      const p = propertyText(lead);
      return p.main ? <TwoLines main={p.main} note={p.note} title={p.full} tight /> : <Blank />;
    },
  },
  {
    id: "event",
    label: "Event",
    base: true,
    sort: "event",
    cell: ({ lead }) => {
      const date = eventDay(lead);
      const note = [guestText(lead), budgetText(lead).main].filter(Boolean).join(" · ");
      if (!date && !note) return <Blank />;
      return (
        <div className="flex flex-col items-start gap-0.5">
          <TwoLines main={date ?? "Date not given"} note={note || "Guests not given"} title={note} />
          <GoodFitFlag lead={lead} />
        </div>
      );
    },
  },
  {
    id: "budget",
    label: "Budget",
    base: false,
    sort: "value",
    descFirst: true,
    cell: ({ lead }) => {
      const b = budgetText(lead);
      return b.main ? <TwoLines main={<span className="font-semibold tabular-nums">{b.main}</span>} note={b.note} /> : <Blank />;
    },
  },
  { id: "source", label: "Source", base: true, sort: "created", descFirst: true, cell: SourceCell },
  { id: "activity", label: "Last activity", base: true, sort: "touched", descFirst: true, cell: ActivityCell },
  { id: "owner", label: "Owner", base: true, cell: Owner },
  { id: "score", label: "Score", base: false, sort: "score", descFirst: true, cell: ({ lead }) => <ScoreChip score={lead.score} /> },
  {
    id: "ai",
    label: "AI score",
    base: false,
    sort: "ai",
    descFirst: true,
    cell: ({ lead }) => (lead.aiScore === null ? <Blank title="Not AI-scored yet" /> : <ScoreChip score={lead.aiScore} ai />),
  },
  {
    id: "touches",
    label: "Touches",
    base: false,
    sort: "touches",
    descFirst: true,
    cell: ({ lead }) => <span className="text-detail font-semibold tabular-nums">{lead.touchCount}</span>,
  },
  {
    id: "modified",
    label: "Last modified",
    base: false,
    sort: "modified",
    descFirst: true,
    cell: ({ lead }) =>
      lead.lastModifiedAt ? (
        <TwoLines main={formatIstDate(new Date(lead.lastModifiedAt))} note={lead.lastModifiedByName ?? "person not recorded"} />
      ) : (
        <Blank />
      ),
  },
  { id: "area", label: "Area", base: false, cell: ({ lead }) => areaLabel(lead.area) ?? <Blank /> },
  { id: "team", label: "Team", base: false, cell: ({ lead }) => <TeamChip team={lead.salesTeam} /> },
  { id: "quality", label: "Ad quality", base: false, cell: ({ lead }) => AD_QUALITY_LABEL[lead.leadQuality] ?? lead.leadQuality },
  { id: "campaign", label: "Campaign", base: false, cell: ({ lead }) => <TwoLines main={campaignLabel(lead.attribution) ?? <Blank />} /> },
  { id: "click", label: "Click ID", base: false, cell: ({ lead }) => (hasClickId(lead.attribution) ? "Yes" : "No") },
];

export const BASE_COLUMNS = LEAD_COLUMNS.filter((c) => c.base).map((c) => c.id);

export function SortHeader({ label, by, descFirst }: { label: string; by: QueueSortColumn; descFirst?: boolean }) {
  const { sp, go } = useQueueNav();
  const sort = parseQueueSort(sp.get("sort") ?? undefined);
  const active = sort.by === by && "desc" in sort ? sort : null;
  const first = `${descFirst ? "-" : ""}${by}`;
  const second = `${descFirst ? "" : "-"}${by}`;
  // First click, then the other way round, then back to the to-do order.
  const next = !active ? first : active.desc === !!descFirst ? second : null;
  const Icon = !active ? ArrowUpDown : active.desc ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      onClick={() => go({ sort: next })}
      className="inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      aria-label={`Sort by ${label}${active ? (active.desc ? ", now largest or newest first" : ", now smallest or oldest first") : ""}`}
    >
      {label}
      <Icon className={cn("size-3", !active && "opacity-40")} aria-hidden />
    </button>
  );
}

/** The laptop list. The Lead column stays put when extra columns make it scroll. */
export function LeadTable({
  rows,
  visible,
  groupCounts,
  selected,
  onSelect,
}: {
  rows: LeadQueueRow[];
  visible: string[];
  /** Set only in to-do order: a heading with its total starts each group. */
  groupCounts: Partial<Record<QueueGroup, number>> | null;
  selected: Set<string>;
  onSelect: (ids: string[], on: boolean) => void;
}) {
  const columns = LEAD_COLUMNS.filter((c) => visible.includes(c.id));
  const ids = rows.filter((r) => r.canChange).map((r) => r.id);
  const chosen = ids.filter((id) => selected.has(id)).length;
  const pinned = "sticky left-0 z-[1] bg-[var(--glass-fill)] backdrop-blur-md";

  return (
    // Widths follow this box, not the window: the side menu takes its share first.
    <div className="@container">
    <div className="surface-glass overflow-x-auto rounded-2xl border border-border">
      <table className="w-full border-collapse text-left text-detail">
        <thead>
          <tr className="border-b border-border text-meta font-medium text-muted-foreground">
            <th scope="col" className={cn("py-2 pl-3 pr-1 font-medium @[1280px]:pr-3", pinned)}>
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
            {columns.map((c) => (
              <th key={c.id} scope="col" className="whitespace-nowrap px-1 py-2 font-medium @[1380px]:px-1.5">
                {c.sort ? <SortHeader label={c.label} by={c.sort} descFirst={c.descFirst} /> : c.label}
              </th>
            ))}
            <th scope="col" className="py-2 pr-1">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((lead, i) => {
            const { fullName, display } = displayFor(lead);
            const starts = groupCounts && lead.group !== rows[i - 1]?.group;
            return (
              <React.Fragment key={lead.id}>
                {starts && (
                  <tr className="border-b border-border/60 bg-muted/40">
                    <th scope="colgroup" colSpan={columns.length + 2} className="px-3 py-1.5 text-meta font-semibold text-foreground/80">
                      <span className="sticky left-3">
                        {QUEUE_GROUP_LABEL[lead.group]}{" "}
                        <span className="font-normal tabular-nums text-muted-foreground">{groupCounts[lead.group]}</span>
                      </span>
                    </th>
                  </tr>
                )}
                <tr className={cn("border-b border-border/60 last:border-0 hover:bg-muted/40", selected.has(lead.id) && "bg-primary/5")}>
                  <td className={cn("py-2 pl-3 pr-1 @[1280px]:pr-3", pinned)}>
                    <div className="flex items-center gap-3">
                      <Checkbox
                        checked={selected.has(lead.id)}
                        onCheckedChange={(v) => onSelect([lead.id], v === true)}
                        disabled={!lead.canChange}
                        aria-label={`Select ${display.primary}`}
                      />
                      <span className="hidden @[1380px]:block">
                        <DotAvatar seed={lead.contact.id} name={fullName} size="sm" />
                      </span>
                      <div className="min-w-0 max-w-28 leading-tight @[1280px]:max-w-36">
                        <Link
                          href={`/leads/${lead.id}`}
                          data-morph={`lead-title-${lead.id}`}
                          title={lead.title}
                          className="block truncate text-body font-medium text-foreground hover:underline"
                        >
                          {display.primary}
                        </Link>
                        <Link
                          href={`/contacts/${lead.contact.id}`}
                          title={fullName || undefined}
                          className="block truncate text-meta text-muted-foreground hover:text-foreground/80 hover:underline"
                        >
                          {[display.secondaryName, display.eventType].filter(Boolean).join(" · ") || "Contact"}
                        </Link>
                      </div>
                    </div>
                  </td>
                  {columns.map((c) => (
                    <td key={c.id} className="px-1 py-2 align-middle @[1380px]:px-1.5">
                      <c.cell lead={lead} />
                    </td>
                  ))}
                  <td className="py-2 pr-1">
                    <div className="flex items-center justify-end gap-1">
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

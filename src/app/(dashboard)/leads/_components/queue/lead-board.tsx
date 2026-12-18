"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { DotAvatar } from "@/components/shared/dot-avatar";
import { LeadStatusPill } from "@/components/shared/status-pill";
import { KanbanBoard, type ColumnHue, type KanbanColumn } from "@/components/ui/kanban-board";
import type { LeadQueueData, LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { displayFor, eventDay, formatMoney, NextAction } from "./lead-row-parts";

const STAGES: { status: string; label: string; hue: ColumnHue }[] = [
  { status: "NEW", label: "New", hue: "blue" },
  { status: "NOT_CONNECTED", label: "Not Connected", hue: "orange" },
  { status: "CONTACT_NOT_CONNECTED", label: "Contact not Connected", hue: "teal" },
  { status: "CONTACTED", label: "Contacted", hue: "cyan" },
  { status: "QUALIFIED", label: "Qualified", hue: "violet" },
  { status: "PROPOSAL_SENT", label: "Proposal Sent", hue: "amber" },
  { status: "NEGOTIATION", label: "Negotiation", hue: "pink" },
  { status: "WON", label: "Won", hue: "emerald" },
  { status: "LOST", label: "Lost", hue: "rose" },
];

function BoardCard({ lead }: { lead: LeadQueueRow }) {
  const { display } = displayFor(lead);
  const money = formatMoney(lead.estimatedValue);
  const date = eventDay(lead);
  return (
    <Link href={`/leads/${lead.id}`} className="block space-y-2">
      <p className="truncate text-body font-semibold leading-snug" title={lead.title}>
        {display.primary}
      </p>
      <p className="truncate text-meta text-muted-foreground">
        {[display.secondaryName, display.eventType].filter(Boolean).join(" · ") || "–"}
      </p>
      {lead.action && <NextAction lead={lead} />}
      <div className="flex items-center justify-between gap-2">
        <LeadStatusPill status={lead.status} size="xs" />
        {money && <span className="text-detail font-bold tabular-nums">{money}</span>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-meta text-muted-foreground">
        {lead.assignedTo ? (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <DotAvatar seed={lead.assignedTo.id} name={lead.assignedTo.name} size="xs" />
            <span className="truncate">{lead.assignedTo.name?.split(" ")[0]}</span>
          </span>
        ) : (
          <span className="font-medium text-destructive">Unassigned</span>
        )}
        {date && (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <CalendarDays className="size-3" aria-hidden />
            {date}
          </span>
        )}
      </div>
    </Link>
  );
}

export function LeadBoard({ board }: { board: NonNullable<LeadQueueData["board"]> }) {
  const byStatus = new Map(board.map((b) => [b.status, b]));
  const columns: KanbanColumn<LeadQueueRow>[] = STAGES.map((s) => {
    const col = byStatus.get(s.status);
    const total = col?.total ?? 0;
    const items = col?.rows ?? [];
    return {
      id: s.status,
      label: s.label,
      hue: s.hue,
      items,
      total,
      footer:
        total > items.length ? (
          <p className="px-1 text-center text-meta text-muted-foreground">
            First {items.length} of {total.toLocaleString("en-IN")}. Use List to see them all.
          </p>
        ) : undefined,
    };
  });
  return <KanbanBoard columns={columns} getKey={(l) => l.id} emptyLabel="No leads in this stage" renderCard={(l) => <BoardCard lead={l} />} />;
}

"use client";

import * as React from "react";
import Link from "next/link";
import { format } from "date-fns";
import { CalendarDays, IndianRupee, LayoutList, Kanban as KanbanIcon } from "lucide-react";

import { ViewTabs } from "@/components/ui/view-tabs";
import { KanbanBoard, type KanbanColumn, type ColumnHue } from "@/components/ui/kanban-board";
import { LeadStatusPill } from "@/components/shared/status-pill";
import { DotAvatar } from "@/components/shared/dot-avatar";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { LeadsTable, type LeadWithContact } from "./leads-table";
import { leadDisplay } from "./lead-display-title";

// ============================================================
// LeadsViews — ClickUp-style List / Board switcher for the Leads module.
// View-layer only: the SAME already-fetched, already-serialized leads are
// either handed to the existing table (List, default) or grouped by pipeline
// stage into a read-only Kanban board (Board). No refetch, no server action.
//
// The List/Board switch shares ONE row with the page's scope/team/Filters bar
// (passed in as `toolbar`) instead of sitting alone on its own line. The
// toolbar is always rendered at the same spot in this tree — also when the
// filters match nothing and `empty` is shown — so changing a filter never
// remounts it (which would snap an open Filters sheet or popover shut).
// ============================================================

type ViewMode = "list" | "board";

// Pipeline stages in funnel order, each with a fitting column hue:
// early = blue/cyan, mid = violet/amber/pink, won = emerald, lost = rose.
const STAGE_ORDER: Array<{ status: string; label: string; hue: ColumnHue }> = [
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

function formatCurrency(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  const v = Number(n);
  if (v >= 10000000) return `₹${(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `₹${(v / 100000).toFixed(1)} L`;
  if (v >= 1000) return `₹${(v / 1000).toFixed(0)} K`;
  return `₹${v.toLocaleString("en-IN")}`;
}

// Board-card anatomy (kept in step with the quotations board): title →
// muted meta line → footer of status pill + money, then an owner chip rail.
function BoardCard({ lead }: { lead: LeadWithContact }) {
  const fullName = `${lead.contact.firstName} ${lead.contact.lastName}`.trim();
  // "google_ads Lead — Ashitha K" reads as the person (display only; the
  // stored title is the tooltip and is unchanged).
  const display = leadDisplay({
    title: lead.title,
    contactName: fullName,
    eventType: lead.eventType,
    phone: lead.contact.phone,
    email: lead.contact.email,
  });
  const value = lead.estimatedValue != null ? formatCurrency(Number(lead.estimatedValue)) : null;
  const owner = lead.assignedTo;
  return (
    <Link href={`/leads/${lead.id}`} className="block space-y-2">
      <p
        className="truncate text-body font-semibold leading-snug tracking-[-0.01em] text-foreground"
        title={lead.title}
      >
        {display.primary}
      </p>
      <p className="truncate text-meta text-muted-foreground">
        {display.secondaryName ?? (display.eventType ? null : "—")}
        {display.eventType ? (
          <span className={display.secondaryName ? "text-muted-foreground/60" : undefined}>
            {display.secondaryName ? " · " : ""}
            {display.eventType}
          </span>
        ) : null}
      </p>
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <LeadStatusPill status={lead.status} size="xs" />
        {value ? (
          <span className="numeric inline-flex items-center gap-0.5 text-detail font-bold text-foreground/90">
            <IndianRupee className="size-3" strokeWidth={2.5} />
            {value.replace(/^₹/, "")}
          </span>
        ) : lead.eventDate ? (
          <span className="numeric inline-flex items-center gap-1 text-meta text-muted-foreground">
            <CalendarDays className="size-3" />
            {format(new Date(lead.eventDate as string), "MMM d")}
          </span>
        ) : (
          <span />
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
        {owner ? (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <DotAvatar seed={owner.id} name={owner.name} size="xs" />
            <span className="truncate text-meta text-muted-foreground">
              {owner.name?.split(" ")[0] ?? "—"}
            </span>
          </span>
        ) : (
          <span className="text-meta italic text-muted-foreground/60">Unassigned</span>
        )}
        {value && lead.eventDate ? (
          <span className="numeric inline-flex items-center gap-1 text-meta text-muted-foreground">
            <CalendarDays className="size-3" />
            {format(new Date(lead.eventDate as string), "MMM d")}
          </span>
        ) : null}
      </div>
    </Link>
  );
}

export function LeadsViews({
  data,
  statusFiltered = false,
  toolbar,
  empty,
  notice,
}: {
  data: LeadWithContact[];
  /** True when the server already narrowed the list to a single status. */
  statusFiltered?: boolean;
  /** The page's scope / team / Filters bar; shares a row with List/Board. */
  toolbar?: React.ReactNode;
  /** Rendered instead of the list/board when there are no rows. */
  empty?: React.ReactNode;
  /** Optional notice between the toolbar row and the rows. */
  notice?: React.ReactNode;
}) {
  const [view, setView] = useRememberedState<ViewMode>("leads-views:view", "list", {
    accept: (v) => v === "list" || v === "board",
  });

  const columns = React.useMemo<KanbanColumn<LeadWithContact>[]>(() => {
    const byStatus = new Map<string, LeadWithContact[]>();
    for (const lead of data) {
      const bucket = byStatus.get(lead.status);
      if (bucket) bucket.push(lead);
      else byStatus.set(lead.status, [lead]);
    }
    const cols: KanbanColumn<LeadWithContact>[] = STAGE_ORDER.map((s) => ({
      id: s.status,
      label: s.label,
      hue: s.hue,
      items: byStatus.get(s.status) ?? [],
    }));
    // Safety net: a lead whose status isn't one of the mapped stages (e.g. a
    // stage added to the enum later) must never silently vanish from the board.
    const mapped = new Set(STAGE_ORDER.map((s) => s.status));
    const unmapped = data.filter((l) => !mapped.has(l.status));
    if (unmapped.length > 0) {
      cols.push({ id: "__other", label: "Other", hue: "slate", items: unmapped });
    }
    return cols;
  }, [data]);

  const hasRows = data.length > 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-3">
        <div className="min-w-0 flex-1">{toolbar}</div>
        {/* Nothing to switch between when there are no rows. */}
        {hasRows && (
          <ViewTabs
            className="self-end md:self-auto"
            value={view}
            onValueChange={setView}
            options={[
              { value: "list", label: "List", icon: LayoutList },
              { value: "board", label: "Board", icon: KanbanIcon },
            ]}
          />
        )}
      </div>
      {notice}
      {!hasRows ? (
        empty
      ) : view === "list" ? (
        <LeadsTable data={data} statusFiltered={statusFiltered} />
      ) : (
        <KanbanBoard
          columns={columns}
          getKey={(lead) => lead.id}
          emptyLabel="No leads in this stage"
          renderCard={(lead) => <BoardCard lead={lead} />}
        />
      )}
    </div>
  );
}

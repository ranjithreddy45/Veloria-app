"use client";

import * as React from "react";
import { ClipboardList } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { ListBody, ListCard, ListSearch, ListTab, ListTabs, ListToolbar } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill, type Hue } from "@/components/shared/status-pill";
import type { BeoListItem } from "@/actions/beo.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { INDIA_TZ } from "@/lib/india-time";

export const STATUS_HUE: Record<string, Hue> = {
  DRAFT: "slate",
  PUBLISHED: "emerald",
  LOCKED: "violet",
};
export const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  LOCKED: "Locked",
};

function fmtDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

// The "New function sheet" create action lives in the page header's action
// cluster (beo/page.tsx, NewFunctionSheetDialog); this component is the list.
export function BeoDashboard({
  beos,
  canWrite,
}: {
  beos: BeoListItem[];
  /** beo:write. Only changes the empty-state copy here. */
  canWrite: boolean;
}) {
  const [filter, setFilter] = useRememberedState<string>("beo-dashboard:status", "ALL", {
    accept: (v) => v === "ALL" || v === "DRAFT" || v === "PUBLISHED" || v === "LOCKED",
  });
  const [q, setQ] = useRememberedState("beo-dashboard:q", "");

  const published = beos.filter((b) => b.status === "PUBLISHED").length;
  const locked = beos.filter((b) => b.status === "LOCKED").length;
  const openIncidents = beos.reduce((n, b) => n + (b.openIncidents ?? 0), 0);

  const filtered = React.useMemo(() => {
    const term = q.trim().toLowerCase();
    return beos.filter((b) => {
      if (filter !== "ALL" && b.status !== filter) return false;
      if (!term) return true;
      return (
        b.beoNumber.toLowerCase().includes(term) ||
        (b.eventName ?? "").toLowerCase().includes(term) ||
        (b.venueName ?? "").toLowerCase().includes(term)
      );
    });
  }, [beos, filter, q]);

  const counts = React.useMemo(() => {
    const c: Record<string, number> = { ALL: beos.length, DRAFT: 0, PUBLISHED: 0, LOCKED: 0 };
    for (const b of beos) c[b.status] = (c[b.status] ?? 0) + 1;
    return c;
  }, [beos]);

  return (
    <div className="flex flex-col gap-5">
      {/* The three numbers, joined into one strip */}
      <MetricStrip>
        <StatTile label="Function sheets" value={beos.length} sub={`${counts.DRAFT ?? 0} in draft`} />
        <StatTile label="Published" value={published} sub={locked ? `${locked} locked` : "None locked yet"} />
        <StatTile label="Open incidents" value={openIncidents} sub={openIncidents > 0 ? "Across all sheets" : "Nothing open"} />
      </MetricStrip>

      <ListCard>
        <ListTabs label="Function sheets by status">
          {(["ALL", "DRAFT", "PUBLISHED", "LOCKED"] as const).map((s) => (
            <ListTab key={s} active={filter === s} count={counts[s] ?? 0} onClick={() => setFilter(s)}>
              {s === "ALL" ? "All" : STATUS_LABEL[s]}
            </ListTab>
          ))}
        </ListTabs>
        <ListToolbar>
          <ListSearch
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search BEO #, event, venue"
            aria-label="Search function sheets"
          />
        </ListToolbar>
        <ListBody>
          {beos.length === 0 ? (
            <EmptyState
              icon={<ClipboardList className="size-6" />}
              title="No function sheets yet"
              description={
                canWrite
                  ? "A function sheet (BEO) is the plan for the day of a confirmed event. Use New function sheet above and pick a confirmed booking to make the first one."
                  : "Function sheets show here once they are made for confirmed events."
              }
            />
          ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>BEO #</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">Covers</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="whitespace-normal">
                    <EmptyState
                      icon={<ClipboardList className="size-6" />}
                      title="No function sheet matches"
                      description="Choose All, or clear the search, to see every function sheet."
                      className="py-8"
                    />
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <RowTitle
                        href={`/beo/${b.id}`}
                        sub={[b.eventType, b.venueName].filter(Boolean).join(" · ") || undefined}
                      >
                        {b.eventName ?? b.beoNumber}
                      </RowTitle>
                    </TableCell>
                    <TableCell className="tabular-nums">{b.beoNumber}</TableCell>
                    <TableCell>{fmtDate(b.date)}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.covers ?? "—"}</TableCell>
                    <TableCell>
                      <StatusPill label={STATUS_LABEL[b.status] ?? b.status} hue={STATUS_HUE[b.status] ?? "slate"} size="xs" />
                    </TableCell>
                    <TableRowChevron href={`/beo/${b.id}`} label={`Open ${b.eventName ?? b.beoNumber}`} />
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          )}
        </ListBody>
      </ListCard>
    </div>
  );
}

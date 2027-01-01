"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  MapPin,
  Phone,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { TabsContent } from "@/components/ui/tabs";
import { ListBody, ListCard, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { LOOK_LINK, LOOK_TOOL } from "@/lib/ui/workspace-look";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import {
  confirmSiteVisit,
  updateSiteVisitStatus,
  reassignSiteVisit,
  type SiteVisitRow,
  type SiteVisitStats,
} from "@/actions/site-visit.actions";

// ============================================================
// INTERNAL client board — calendar-grouped site visits with per-row actions
// (confirm / complete / no-show / cancel / reassign). Reads only the gated
// site-visit.actions; mutations re-fetch via router.refresh().
// ============================================================

interface Props {
  initialUpcoming: SiteVisitRow[];
  initialPast: SiteVisitRow[];
  stats: SiteVisitStats | null;
  assignees: { id: string; name: string | null }[];
  canManage: boolean;
}

const STATUS_BADGE: Record<
  SiteVisitRow["status"],
  { label: string; tone: "gold" | "teal" | "purple" | "grey" | "red" | "blue" }
> = {
  REQUESTED: { label: "Requested", tone: "gold" },
  CONFIRMED: { label: "Confirmed", tone: "teal" },
  COMPLETED: { label: "Completed", tone: "purple" },
  CANCELLED: { label: "Cancelled", tone: "grey" },
  NO_SHOW: { label: "No-show", tone: "red" },
  RESCHEDULED: { label: "Rescheduled", tone: "blue" },
};

export function SiteVisitsBoard({
  initialUpcoming,
  initialPast,
  stats,
  assignees,
  canManage,
}: Props) {
  return (
    <div className="space-y-6">
      {stats && (
        <MetricStrip className="sm:grid-flow-row sm:grid-cols-3 lg:grid-flow-col lg:grid-cols-none">
          <StatTile label="Upcoming" value={stats.upcoming} sub="From today" />
          <StatTile label="Requested" value={stats.requested} sub="Waiting for a yes" />
          <StatTile label="Confirmed" value={stats.confirmed} sub="Date agreed" />
          <StatTile label="Completed" value={stats.completed} sub="Guest came" />
          <StatTile label="No-shows" value={stats.noShow} sub="Guest did not come" />
          <StatTile label="Show rate" value={`${stats.showRate}%`} sub="Of finished visits" />
        </MetricStrip>
      )}

      {/* One list card: the two tabs, then the visits grouped by day. */}
      <ListCard>
        <RememberedTabs name="site-visits-board:tab" defaultValue="upcoming" values={["upcoming", "past"]}>
          <ListTabsList>
            <ListTabsTrigger value="upcoming" count={initialUpcoming.length}>
              Upcoming
            </ListTabsTrigger>
            <ListTabsTrigger value="past" count={initialPast.length}>
              Past
            </ListTabsTrigger>
          </ListTabsList>
          <TabsContent value="upcoming">
            <VisitList rows={initialUpcoming} assignees={assignees} canManage={canManage} />
          </TabsContent>
          <TabsContent value="past">
            <VisitList rows={initialPast} assignees={assignees} canManage={canManage} />
          </TabsContent>
        </RememberedTabs>
      </ListCard>
    </div>
  );
}

function VisitList({
  rows,
  assignees,
  canManage,
}: {
  rows: SiteVisitRow[];
  assignees: { id: string; name: string | null }[];
  canManage: boolean;
}) {
  // Calendar-style grouping by date label.
  const groups = useMemo(() => {
    const map = new Map<string, SiteVisitRow[]>();
    for (const r of rows) {
      const key = r.dateLabel;
      const arr = map.get(key) ?? [];
      arr.push(r);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [rows]);

  if (rows.length === 0) {
    return (
      <ListBody className="md:border-t-0">
        <EmptyState
          icon={<CalendarCheck className="size-6" />}
          title="No site visits here"
          description="People book venue tours and menu tastings themselves from the public scheduler. Share its link (the Public scheduler button above) and each request shows here for you to confirm and assign."
        />
      </ListBody>
    );
  }

  return (
    <ListBody className="md:border-t-0">
      {groups.map(([day, dayRows]) => (
        <section key={day} className="border-b border-border last:border-b-0 max-md:mt-3 max-md:border-b-0">
          {/* The day: a faint band, as a table's heading row. */}
          <p className="flex items-center gap-2 border-b border-[color:var(--look-rule,var(--border))] bg-[color:var(--look-band,transparent)] px-3 py-2.5 text-[12.5px] font-semibold text-muted-foreground max-md:rounded-[10px] max-md:border md:px-[22px]">
            <CalendarClock className="size-3.5" aria-hidden />
            {day}
          </p>
          <div className="divide-y divide-border">
            {dayRows.map((r) => (
              <VisitCard key={r.id} row={r} assignees={assignees} canManage={canManage} />
            ))}
          </div>
        </section>
      ))}
    </ListBody>
  );
}

function VisitCard({
  row,
  assignees,
  canManage,
}: {
  row: SiteVisitRow;
  assignees: { id: string; name: string | null }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [showReassign, setShowReassign] = useState(false);
  const badge = STATUS_BADGE[row.status];
  const isOpen = row.status === "REQUESTED" || row.status === "CONFIRMED" || row.status === "RESCHEDULED";

  function run(fn: () => Promise<{ success: boolean; error?: string }>, okMsg: string) {
    startTransition(async () => {
      const res = await fn();
      if (res.success) {
        toast.success(okMsg);
        router.refresh();
      } else {
        toast.error(res.error || "Something went wrong.");
      }
    });
  }

  const tool = `${LOOK_TOOL} disabled:pointer-events-none disabled:opacity-50`;

  return (
    <div className="px-1 py-4 transition-colors hover:bg-[color:var(--look-hover,transparent)] md:px-[22px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.7px] font-[620] tracking-[-0.012em] text-foreground">
              {row.customerName}
            </span>
            <Badge variant="grey">{row.kindLabel}</Badge>
            <Badge variant={badge.tone} dot>
              {badge.label}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Clock className="size-3" />
              {row.timeLabel}
            </span>
            {row.venueName && (
              <span className="flex items-center gap-1">
                <MapPin className="size-3" />
                {row.venueName}
              </span>
            )}
            <a href={`tel:${row.customerPhone}`} className="flex items-center gap-1 hover:text-foreground/80">
              <Phone className="size-3" />
              {row.customerPhone}
            </a>
            {row.assignedToName && (
              <span className="flex items-center gap-1">
                <UserCheck className="size-3" />
                {row.assignedToName}
              </span>
            )}
            {row.guestCount ? <span>{row.guestCount} guests</span> : null}
            {row.eventType ? <span>{row.eventType}</span> : null}
          </div>
          {row.leadId && (
            <a
              href={`/leads/${row.leadId}`}
              className={LOOK_LINK}
            >
              View lead
            </a>
          )}
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {row.status === "REQUESTED" || row.status === "RESCHEDULED" ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => confirmSiteVisit(row.id), "Visit confirmed.")}
                className={`${tool} border-transparent bg-emerald-600 text-white hover:border-transparent hover:bg-emerald-700 hover:text-white`}
              >
                <CheckCircle2 className="size-4" aria-hidden /> Confirm
              </button>
            ) : null}
            {isOpen && (
              <>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => updateSiteVisitStatus(row.id, { status: "COMPLETED" }),
                      "Marked complete."
                    )
                  }
                  className={tool}
                >
                  Complete
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => updateSiteVisitStatus(row.id, { status: "NO_SHOW" }),
                      "Marked no-show."
                    )
                  }
                  className={tool}
                >
                  No-show
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => updateSiteVisitStatus(row.id, { status: "CANCELLED" }),
                      "Visit cancelled."
                    )
                  }
                  className={`${tool} border-transparent bg-transparent text-rose-600 shadow-none hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300`}
                >
                  Cancel
                </button>
              </>
            )}
            <button
              type="button"
              disabled={pending}
              onClick={() => setShowReassign((s) => !s)}
              aria-label="Reassign"
              aria-expanded={showReassign}
              title="Reassign"
              className={`${tool} w-10 px-0 md:w-[38px]`}
            >
              <UserPlus className="size-4" aria-hidden />
            </button>
          </div>
        )}
      </div>

      {showReassign && canManage && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <span className="text-xs text-muted-foreground">Reassign to</span>
          <select
            aria-label="Reassign to"
            defaultValue={row.assignedToId ?? ""}
            disabled={pending}
            onChange={(e) => {
              const userId = e.target.value;
              if (!userId) return;
              run(() => reassignSiteVisit(row.id, userId), "Reassigned.");
              setShowReassign(false);
            }}
            className="h-10 rounded-[10px] border border-border bg-card px-2 text-[13px] text-foreground md:h-[38px]"
          >
            <option value="">Choose…</option>
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name || "Unnamed"}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

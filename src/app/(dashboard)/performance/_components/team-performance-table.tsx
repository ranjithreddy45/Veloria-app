"use client";

import * as React from "react";
import { MONEY_METRIC } from "@/lib/metrics/revenue";
import { ArrowUpDown, UsersIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatINR } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import type { TeamMemberPerformance } from "@/actions/performance.actions";

// ============================================================
// Props
// ============================================================

interface TeamPerformanceTableProps {
  data: TeamMemberPerformance[];
}

function formatRole(role: string): string {
  return role
    .split("_")
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(" ");
}

// ============================================================
// Sort types
// ============================================================

type SortKey = keyof Pick<
  TeamMemberPerformance,
  "revenueGenerated" | "bookingsWon" | "leadsConverted" | "conversionRate" | "avgDealSize"
>;

// ============================================================
// Team Performance Table Component
// ============================================================

export function TeamPerformanceTable({ data }: TeamPerformanceTableProps) {
  const [sortKey, setSortKey] = useRememberedState<SortKey>(
    "team-performance-table:sort-key",
    "revenueGenerated",
    {
      accept: (v) =>
        v === "revenueGenerated" ||
        v === "bookingsWon" ||
        v === "leadsConverted" ||
        v === "conversionRate" ||
        v === "avgDealSize",
    }
  );
  const [sortAsc, setSortAsc] = useRememberedState("team-performance-table:sort-asc", false);

  const sorted = React.useMemo(() => {
    return [...data].sort((a, b) => {
      const diff = a[sortKey] - b[sortKey];
      return sortAsc ? diff : -diff;
    });
  }, [data, sortKey, sortAsc]);

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  }

  // Compute max revenue for mini bar widths
  const maxRevenue = Math.max(...data.map((d) => d.revenueGenerated), 1);

  // Summary stats
  const totalRevenue = data.reduce((s, d) => s + d.revenueGenerated, 0);
  const totalBookings = data.reduce((s, d) => s + d.bookingsWon, 0);
  const totalLeadsConverted = data.reduce((s, d) => s + d.leadsConverted, 0);
  const avgConversion =
    data.length > 0
      ? Math.round(
          data.reduce((s, d) => s + d.conversionRate, 0) / data.length
        )
      : 0;

  return (
    <div className="space-y-5">
      {/* The four all-time totals, as one joined strip.
          "Total booked value" sums Booking.totalAmount: contracted value, not
          cash. Ranking people by it is fine; the quiet line says which one. */}
      <MetricStrip>
        <StatTile
          label={`Total ${MONEY_METRIC.BOOKED_VALUE.label.toLowerCase()}`}
          value={formatINR(totalRevenue)}
          sub={`${MONEY_METRIC.BOOKED_VALUE.sub} · all time, ${data.length} team members`}
        />
        <StatTile label="Booking records" value={totalBookings} sub="All time, any status" />
        <StatTile label="Leads won" value={totalLeadsConverted} sub="All time" />
        <StatTile
          label="Average conversion rate"
          value={`${avgConversion}%`}
          sub="All time, won out of the leads each person has"
        />
      </MetricStrip>

      {/* Table */}
      <SectionCard
        title="Team rankings"
        description="All-time figures for each team member. Conversion is leads won out of all the leads the person has. Click a column heading to sort."
        flush
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-14">Rank</TableHead>
              <TableHead>Member</TableHead>
              <TableHead className="text-right">
                <SortButton
                  active={sortKey === "revenueGenerated"}
                  asc={sortAsc}
                  onClick={() => handleSort("revenueGenerated")}
                >
                  {MONEY_METRIC.BOOKED_VALUE.label}
                </SortButton>
              </TableHead>
              <TableHead className="hidden text-right sm:table-cell">
                <SortButton
                  active={sortKey === "bookingsWon"}
                  asc={sortAsc}
                  onClick={() => handleSort("bookingsWon")}
                >
                  Booking records
                </SortButton>
              </TableHead>
              <TableHead className="hidden text-right md:table-cell" title="Leads won, all time">
                <SortButton
                  active={sortKey === "leadsConverted"}
                  asc={sortAsc}
                  onClick={() => handleSort("leadsConverted")}
                >
                  Leads won
                </SortButton>
              </TableHead>
              <TableHead className="hidden text-right lg:table-cell">
                <SortButton
                  active={sortKey === "avgDealSize"}
                  asc={sortAsc}
                  onClick={() => handleSort("avgDealSize")}
                >
                  Avg deal
                </SortButton>
              </TableHead>
              <TableHead className="text-right" title="Of all the leads this person has, how many are Won">
                <SortButton
                  active={sortKey === "conversionRate"}
                  asc={sortAsc}
                  onClick={() => handleSort("conversionRate")}
                >
                  Conversion
                </SortButton>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={7} className="whitespace-normal p-0">
                  <EmptyState
                    icon={<UsersIcon />}
                    title="No team figures yet"
                    description="People show here once they hold a lead or a booking."
                  />
                </TableCell>
              </TableRow>
            ) : (
              sorted.map((member, i) => (
                <TableRow key={member.userId}>
                  <TableCell className="tabular-nums text-muted-foreground">{i + 1}</TableCell>
                  <TableCell>
                    <RowTitle lead={<Face name={member.userName} seed={member.userId} />} sub={formatRole(member.role)}>
                      {member.userName}
                    </RowTitle>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-col items-end gap-1.5">
                      <b className="tabular-nums">{formatINR(member.revenueGenerated)}</b>
                      {/* Mini bar */}
                      <div className="h-[5px] w-24 overflow-hidden rounded-full bg-[#f1ecee] dark:bg-white/10">
                        <div
                          className="h-full rounded-full bg-[#853453] transition-all dark:bg-[#c0587f]"
                          style={{
                            width: `${(member.revenueGenerated / maxRevenue) * 100}%`,
                          }}
                        />
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {member.bookingsWon.toLocaleString("en-IN")}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {member.leadsConverted.toLocaleString("en-IN")}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">
                    {formatINR(member.avgDealSize)}
                  </TableCell>
                  <TableCell className="text-right">
                    <ConversionBadge rate={member.conversionRate} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </SectionCard>
    </div>
  );
}

// ============================================================
// Sub-components
// ============================================================

function SortButton({
  children,
  active,
  asc,
  onClick,
}: {
  children: React.ReactNode;
  active: boolean;
  asc: boolean;
  onClick: () => void;
}) {
  // A plain button: inside a heading cell it takes the heading's small capitals by itself.
  return (
    <button
      type="button"
      onClick={onClick}
      className="tap-exempt -mr-1 inline-flex items-center gap-1 rounded-[6px] px-1 py-1 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      {children}
      <ArrowUpDown aria-hidden className={`size-3 ${active ? "text-primary" : "opacity-40"}`} />
      {active && <span className="sr-only">{asc ? "ascending" : "descending"}</span>}
    </button>
  );
}

function ConversionBadge({ rate }: { rate: number }) {
  return <Badge variant={rate >= 60 ? "teal" : rate >= 30 ? "gold" : "grey"}>{rate}%</Badge>;
}

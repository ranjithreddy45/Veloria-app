"use client";

import * as React from "react";
import { MONEY_METRIC } from "@/lib/metrics/revenue";
import { UserIcon } from "lucide-react";

import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { StatTile } from "@/components/ui/stat-tile";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatINR } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import {
  getIndividualMetrics,
  type IndividualMetrics,
} from "@/actions/performance.actions";

// ============================================================
// Props
// ============================================================

interface IndividualPerformanceProps {
  teamMembers: { id: string; name: string | null; role: string }[];
}

// ============================================================
// Individual Performance Component
// ============================================================

export function IndividualPerformance({
  teamMembers,
}: IndividualPerformanceProps) {
  const [selectedUserId, setSelectedUserId] = useRememberedState<string>(
    "individual-performance:user",
    "",
    { accept: (v) => v === "" || teamMembers.some((m) => m.id === v) }
  );
  const [metrics, setMetrics] = React.useState<IndividualMetrics | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!selectedUserId) {
      setMetrics(null);
      return;
    }

    let cancelled = false;

    async function fetchData() {
      setLoading(true);
      try {
        const result = await getIndividualMetrics(selectedUserId);
        if (!cancelled && result.success) {
          setMetrics(result.data);
        }
      } catch {
        // Keep null on error
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [selectedUserId]);

  const selectedMember = teamMembers.find((m) => m.id === selectedUserId);

  const perBooking =
    metrics && metrics.bookingsManaged > 0 ? Math.round(metrics.revenueGenerated / metrics.bookingsManaged) : 0;

  return (
    <div className="space-y-5">
      {/* Member selector */}
      <SectionCard
        title="Individual performance"
        description="Pick a team member to see their own figures."
      >
        <Select value={selectedUserId} onValueChange={setSelectedUserId}>
          <SelectTrigger className="w-full max-w-sm">
            <SelectValue placeholder="Select a team member..." />
          </SelectTrigger>
          <SelectContent>
            {teamMembers.map((member) => (
              <SelectItem key={member.id} value={member.id}>
                {member.name ?? "Unknown"} ({formatRole(member.role)})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SectionCard>

      {/* Loading state */}
      {loading && (
        <div className="flex items-center justify-center py-16" role="status" aria-label="Loading">
          <div className="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      )}

      {/* Empty state */}
      {!loading && !metrics && selectedUserId === "" && (
        <SectionCard>
          <EmptyState
            icon={<UserIcon />}
            title="No one picked yet"
            description="Choose a team member above to see their bookings, leads, response time and rating."
          />
        </SectionCard>
      )}

      {/* Metrics display */}
      {!loading && metrics && selectedMember && (
        <div className="space-y-4">
          {/* Header */}
          <div className="flex items-center gap-3">
            <Face name={selectedMember.name ?? "U"} seed={selectedMember.id} className="size-11 text-[14px]" />
            <div className="min-w-0">
              <h3 className="truncate text-[17px] font-[675] tracking-[-0.03em] text-foreground">
                {selectedMember.name}
              </h3>
              <p className="text-[13px] text-muted-foreground">
                {formatRole(selectedMember.role)}
              </p>
            </div>
          </div>

          {/* Metrics grid. "Booked value" sums Booking.totalAmount: CONTRACTED
              value, not cash in the bank, and the team table ranks people by
              it. Read as cash, it turns into an argument about someone's
              numbers. */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            <StatTile
              label="Booking records, all time"
              value={metrics.bookingsManaged}
              sub={metrics.bookingsManaged > 0 ? `${metrics.bookingsManaged.toLocaleString("en-IN")} total` : "None yet"}
            />
            <StatTile
              label={MONEY_METRIC.BOOKED_VALUE.label}
              value={formatINR(metrics.revenueGenerated)}
              sub={perBooking > 0 ? `${perBooking.toLocaleString("en-IN")} avg/booking` : "No bookings yet"}
            />
            <StatTile
              label="Leads assigned"
              value={metrics.leadsAssigned}
              sub={`${metrics.leadsConverted.toLocaleString("en-IN")} converted`}
            />
            <StatTile
              label="Conversion rate"
              value={`${metrics.conversionRate}%`}
              pct={metrics.conversionRate}
              accent="brand"
              sub="Won out of leads assigned"
            />
            <StatTile
              label="Average response time"
              value={metrics.avgResponseTime > 0 ? `${metrics.avgResponseTime}h` : "--"}
              sub={
                metrics.avgResponseTime > 0
                  ? metrics.avgResponseTime <= 24
                    ? "Within 24 hours"
                    : `${Math.round(metrics.avgResponseTime / 24)} days`
                  : "No data"
              }
            />
            <StatTile
              label="Tasks completed"
              value={metrics.tasksCompleted}
              sub={metrics.tasksCompleted > 0 ? `${metrics.tasksCompleted.toLocaleString("en-IN")} done` : "None yet"}
            />
            <StatTile
              label="Average rating"
              value={metrics.rating > 0 ? metrics.rating.toFixed(1) : "--"}
              sub={metrics.rating > 0 ? `${Math.round(metrics.rating)} of 5 stars` : "No reviews yet"}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// Helpers
// ============================================================

function formatRole(role: string): string {
  return role
    .split("_")
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(" ");
}

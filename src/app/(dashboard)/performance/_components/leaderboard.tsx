"use client";

import * as React from "react";
import { TrophyIcon, MedalIcon, AwardIcon } from "lucide-react";

import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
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
  getLeaderboard,
  type LeaderboardEntry,
} from "@/actions/performance.actions";

// ============================================================
// Props
// ============================================================

interface LeaderboardProps {
  initialData: LeaderboardEntry[];
}

// ============================================================
// Types
// ============================================================

type Metric = "revenue" | "bookings" | "leads";
type Period = "month" | "quarter" | "year";

const METRIC_LABELS: Record<Metric, string> = {
  revenue: "Booked value",
  bookings: "Bookings",
  leads: "Leads Won",
};

const PERIOD_LABELS: Record<Period, string> = {
  month: "This Month",
  quarter: "This Quarter",
  year: "This Year",
};

// ============================================================
// Badge / Rank helpers
// ============================================================

function getRankBadge(rank: number) {
  switch (rank) {
    case 1:
      return (
        <div className="flex size-8 items-center justify-center rounded-full bg-yellow-100 dark:bg-yellow-900/30">
          <TrophyIcon className="size-4 text-yellow-600 dark:text-yellow-400" />
        </div>
      );
    case 2:
      return (
        <div className="flex size-8 items-center justify-center rounded-full bg-zinc-200 dark:bg-zinc-700">
          <MedalIcon className="size-4 text-zinc-600 dark:text-zinc-300" />
        </div>
      );
    case 3:
      return (
        <div className="flex size-8 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
          <AwardIcon className="size-4 text-amber-700 dark:text-amber-400" />
        </div>
      );
    default:
      return (
        <div className="flex size-8 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800">
          <span className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            {rank}
          </span>
        </div>
      );
  }
}

function getRankHighlightClass(rank: number): string {
  switch (rank) {
    case 1:
      return "bg-[#fff8ea] dark:bg-[#d99225]/10";
    case 2:
      return "bg-[color:var(--look-hover,transparent)]";
    case 3:
      return "bg-[color:var(--look-hover,transparent)]";
    default:
      return "";
  }
}

function formatMetricValue(value: number, metric: Metric): string {
  if (metric === "revenue") return formatINR(value);
  return value.toLocaleString("en-IN");
}

function formatRole(role: string): string {
  return role
    .split("_")
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(" ");
}


// ============================================================
// Leaderboard Component
// ============================================================

export function Leaderboard({ initialData }: LeaderboardProps) {
  const [metric, setMetric] = useRememberedState<Metric>("leaderboard:metric", "revenue", {
    accept: (v) => v === "revenue" || v === "leads",
  });
  const [period, setPeriod] = useRememberedState<Period>("leaderboard:period", "month", {
    accept: (v) => v === "month" || v === "quarter" || v === "year",
    keep: "today",
  });
  const [data, setData] = React.useState<LeaderboardEntry[]>(initialData);
  const [loading, setLoading] = React.useState(false);

  // Fetch leaderboard when metric or period changes
  React.useEffect(() => {
    let cancelled = false;

    async function fetchData() {
      setLoading(true);
      try {
        const result = await getLeaderboard({ metric, period });
        if (!cancelled && result.success) {
          setData(result.data);
        }
      } catch {
        // Keep existing data on error
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [metric, period]);

  const maxValue = Math.max(...data.map((d) => d.metricValue), 1);

  return (
    <SectionCard
      title="Leaderboard"
      description={`Top performers ranked by ${METRIC_LABELS[metric].toLowerCase()} for ${PERIOD_LABELS[period].toLowerCase()}.`}
      action={
        <>
            <Select
              value={metric}
              onValueChange={(v) => setMetric(v as Metric)}
            >
              <SelectTrigger className="w-[160px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="revenue">Booked value</SelectItem>
                <SelectItem value="leads">Leads Won</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={period}
              onValueChange={(v) => setPeriod(v as Period)}
            >
              <SelectTrigger className="w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="month">This Month</SelectItem>
                <SelectItem value="quarter">This Quarter</SelectItem>
                <SelectItem value="year">This Year</SelectItem>
              </SelectContent>
            </Select>
        </>
      }
    >
        {loading ? (
          <div className="flex items-center justify-center py-16" role="status" aria-label="Loading">
            <div className="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        ) : data.length === 0 ? (
          <EmptyState
            icon={<TrophyIcon />}
            title="No one on the board for this period"
            description="Pick a longer period above, or come back after the first booking of the month."
          />
        ) : (
          <div className="space-y-2">
            {data.map((entry, index) => {
              const rank = index + 1;
              const barWidth =
                maxValue > 0 ? (entry.metricValue / maxValue) * 100 : 0;

              return (
                <div
                  key={entry.userId}
                  className={`flex items-center gap-4 rounded-[10px] px-3 py-2.5 transition-colors sm:px-4 ${getRankHighlightClass(rank)}`}
                >
                  {/* Rank badge */}
                  {getRankBadge(rank)}

                  {/* Avatar + Name */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <Face name={entry.userName} seed={entry.userId} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {entry.userName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatRole(entry.role)}
                      </p>
                    </div>
                  </div>

                  {/* Metric bar + value */}
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="hidden h-[5px] w-28 overflow-hidden rounded-full bg-[#f1ecee] dark:bg-white/10 sm:block">
                      <div
                        className="h-full rounded-full bg-[#853453] transition-all dark:bg-[#c0587f]"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                    <span className="min-w-[90px] text-right text-sm font-bold text-foreground">
                      {formatMetricValue(entry.metricValue, metric)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
    </SectionCard>
  );
}

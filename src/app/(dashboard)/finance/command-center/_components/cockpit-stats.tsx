// ============================================================
// CockpitStats: the month so far in one joined strip (owner's design):
// revenue, expense and what is left. Cash sits on the wine card beside it.
// ============================================================

import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { formatINR } from "@/lib/utils";

interface CockpitStatsProps {
  mtdRevenue: number;
  mtdExpense: number;
  mtdNet: number;
}

export function CockpitStats({ mtdRevenue, mtdExpense, mtdNet }: CockpitStatsProps) {
  return (
    <MetricStrip>
      <StatTile label="Revenue · MTD" value={formatINR(mtdRevenue)} sub="Recognized (accrual): income posted" />
      <StatTile label="Expense · MTD" value={formatINR(mtdExpense)} sub="Spend posted this period" />
      <StatTile
        label="Net profit · MTD"
        value={formatINR(mtdNet)}
        trend={
          mtdNet > 0
            ? { text: "In the black this month", tone: "neutral", intent: "good" }
            : mtdNet < 0
              ? { text: "Running at a loss", tone: "neutral", intent: "bad" }
              : { text: "Nothing posted yet this month", tone: "neutral" }
        }
      />
    </MetricStrip>
  );
}

// ============================================================
// Commission visual helpers — KPI strip + status pill mapper.
// Visual-only, derived entirely from existing entry fields
// (commissionAmount, status). No data-model or API changes.
// ============================================================

import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { Badge } from "@/components/ui/badge";
import { formatINR } from "@/lib/utils";

export interface CommissionTotals {
  count: number;
  total: number;
  pending: number;
  paid: number;
}

// ------------------------------------------------------------
// Status badge mapping
// ------------------------------------------------------------

// The design's pastel badge families.
const COMMISSION_STATUS_TONE: Record<string, "gold" | "blue" | "teal"> = {
  PENDING: "gold",
  APPROVED: "blue",
  PAID: "teal",
};

const COMMISSION_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  PAID: "Paid",
};

export function CommissionStatusPill({
  status,
}: {
  status: string;
  /** @deprecated The badge has one size. */
  size?: "xs" | "sm";
}) {
  return (
    <Badge variant={COMMISSION_STATUS_TONE[status] ?? "grey"} dot>
      {COMMISSION_STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

// ------------------------------------------------------------
// KPI strip
// ------------------------------------------------------------

export function CommissionStatStrip({ totals }: { totals: CommissionTotals }) {
  return (
    <MetricStrip>
      <StatTile
        label="Total commission"
        value={<span className="tabular-nums">{formatINR(totals.total)}</span>}
        sub={`${totals.count} ${totals.count === 1 ? "entry" : "entries"}`}
      />
      <StatTile
        label="Pending approval"
        value={<span className="tabular-nums">{formatINR(totals.pending)}</span>}
        sub="Awaiting sign-off"
      />
      <StatTile
        label="Paid out"
        value={<span className="tabular-nums">{formatINR(totals.paid)}</span>}
        sub="Settled to payees"
      />
    </MetricStrip>
  );
}

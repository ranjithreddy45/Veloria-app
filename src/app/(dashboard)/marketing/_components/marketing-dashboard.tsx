"use client";

import * as React from "react";
import Link from "next/link";
import { format } from "date-fns";
import { toast } from "sonner";
import { TargetIcon, Loader2Icon } from "lucide-react";

import { BarRows } from "@/components/ui/bar-rows";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { dayKeyToDate } from "@/lib/crm/ist-month";
import { formatINR } from "@/lib/utils";
import {
  getChannelAttribution,
  getCampaignAttribution,
} from "@/actions/attribution-analytics.actions";
import type { AttributionView } from "@/lib/marketing/reallocation-buckets";
import type { AttributionRangeParams } from "@/schemas/attribution.schema";

interface MarketingDashboardProps {
  initialChannels: AttributionView[];
  initialCampaigns: AttributionView[];
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function num(n: number | null, suffix = ""): string {
  if (n === null) return "—";
  return `${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}${suffix}`;
}

function dayLabel(key: string): string {
  return format(dayKeyToDate(key), "d MMM yyyy");
}

function rangeLabel({ from, to }: AttributionRangeParams): string {
  if (from && to) return from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`;
  return from ? `from ${dayLabel(from)}` : `up to ${dayLabel(to!)}`;
}

function sum(buckets: AttributionView[], key: "spend" | "bookedRevenue" | "leadCount" | "wonCount" | "cameInWonCount"): number {
  return buckets.reduce((acc, b) => acc + (b[key] as number), 0);
}

export function MarketingDashboard({
  initialChannels,
  initialCampaigns,
}: MarketingDashboardProps) {
  const [channels, setChannels] = React.useState(initialChannels);
  const [campaigns, setCampaigns] = React.useState(initialCampaigns);
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [isPending, startTransition] = React.useTransition();
  // The dates the figures on screen are for; null = all time.
  const [applied, setApplied] = React.useState<AttributionRangeParams | null>(null);

  function load(range: AttributionRangeParams | null) {
    startTransition(async () => {
      const [chRes, cmRes] = await Promise.all([
        getChannelAttribution(range ?? undefined),
        getCampaignAttribution(range ?? undefined),
      ]);
      if (!chRes.success) {
        toast.error(chRes.error ?? "Failed to load channel attribution");
        return;
      }
      if (!cmRes.success) {
        toast.error(cmRes.error ?? "Failed to load campaign attribution");
        return;
      }
      setChannels(chRes.data);
      setCampaigns(cmRes.data);
      setApplied(range);
    });
  }

  function applyRange() {
    load(from || to ? { from: from || undefined, to: to || undefined } : null);
  }

  function resetRange() {
    setFrom("");
    setTo("");
    load(null);
  }

  // Blended KPIs.
  const totalSpend = sum(channels, "spend");
  const totalRevenue = sum(channels, "bookedRevenue");
  const totalLeads = sum(channels, "leadCount");
  const totalWon = sum(channels, "wonCount");
  const cameInWon = sum(channels, "cameInWonCount");
  // Spend is a running total with no dates, so these two only hold for all time.
  const blendedCac = !applied && totalWon > 0 && totalSpend > 0 ? totalSpend / totalWon : null;
  const blendedRoas = !applied && totalSpend > 0 ? totalRevenue / totalSpend : null;
  const winRate = totalLeads > 0 ? cameInWon / totalLeads : 0;

  return (
    <div className="space-y-6">
      {/* Headline numbers: one joined strip */}
      <MetricStrip>
        <StatTile
          label="Total spend"
          value={formatINR(totalSpend)}
          sub={applied ? "All campaigns, all time" : "Across all campaigns"}
        />
        <StatTile
          label="Booked revenue"
          value={formatINR(totalRevenue)}
          sub={applied ? `Leads closed on these dates: ${totalWon}` : "Attributed, won leads"}
        />
        <StatTile
          label="Blended CAC"
          value={blendedCac === null ? "—" : formatINR(blendedCac)}
          sub={applied ? "Shown for all time only" : "Spend ÷ won"}
        />
        <StatTile
          label="Blended ROAS"
          value={blendedRoas === null ? "—" : `${blendedRoas.toFixed(2)}×`}
          sub={applied ? "Shown for all time only" : "Revenue ÷ spend"}
        />
        <StatTile
          label="Win rate"
          value={applied && totalLeads === 0 ? "—" : pct(winRate)}
          sub={
            applied
              ? `${cameInWon} won so far of the ${totalLeads} leads that came in then`
              : `${totalWon} won / ${totalLeads} leads`
          }
        />
      </MetricStrip>

      {/* Date-range filter */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="attribution-from" className="block text-[12px] font-medium text-muted-foreground">From</label>
          <Input
            id="attribution-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="w-[160px]"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="attribution-to" className="block text-[12px] font-medium text-muted-foreground">To</label>
          <Input
            id="attribution-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="w-[160px]"
          />
        </div>
        <Button variant="outline" className="h-10" onClick={applyRange} disabled={isPending}>
          {isPending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
          Apply
        </Button>
        <Button variant="ghost" className="h-10" onClick={resetRange} disabled={isPending}>
          Reset
        </Button>
        {!applied && (
          <span className="ml-auto text-xs text-muted-foreground">
            Win rate = WON leads ÷ total leads in bucket.
          </span>
        )}
      </div>

      {applied && (
        <p className="text-xs text-muted-foreground">
          Showing {rangeLabel(applied)}. Won, Booked rev. and Avg LTV count the leads that closed on these dates,
          whenever they came in. Leads and Win rate count the leads that came in on these dates, so Won ÷ Leads is not
          the win rate. Spend is for all time. This page only has leads with a saved marketing source, so Won can be
          lower here than on the Leads page.
        </p>
      )}

      {/* Won leads by channel, as bars */}
      {channels.some((c) => c.wonCount > 0) && (
        <SectionCard title="Won leads by channel" description={applied ? "Leads closed on these dates" : "All time"}>
          <BarRows
            label="Won leads by channel"
            rows={channels
              .filter((c) => c.wonCount > 0)
              .map((c) => ({ key: c.key, label: c.label, value: c.wonCount }))}
          />
        </SectionCard>
      )}

      {/* Per-channel table */}
      <SectionCard title="By channel" flush>
        <AttributionTable
          buckets={channels}
          ranged={applied !== null}
          emptyTitle="No channel figures yet"
          emptyLabel="Leads with a saved marketing source show here after the nightly rollup."
        />
      </SectionCard>

      {/* Per-campaign table */}
      <SectionCard
        title="By campaign"
        flush
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/marketing/campaigns">Link spend</Link>
          </Button>
        }
      >
        <AttributionTable
          buckets={campaigns}
          ranged={applied !== null}
          emptyTitle="No campaigns linked yet"
          emptyLabel="Create a campaign and set its UTM to attribute leads."
        />
      </SectionCard>
    </div>
  );
}

function AttributionTable({
  buckets,
  ranged,
  emptyTitle,
  emptyLabel,
}: {
  buckets: AttributionView[];
  ranged: boolean;
  emptyTitle: string;
  emptyLabel: string;
}) {
  if (buckets.length === 0) {
    return <EmptyState icon={<TargetIcon />} title={emptyTitle} description={emptyLabel} />;
  }
  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead className="text-right">Leads</TableHead>
            <TableHead className="text-right">Won</TableHead>
            <TableHead className="text-right">Win rate</TableHead>
            <TableHead className="text-right">Spend</TableHead>
            <TableHead className="text-right">Booked rev.</TableHead>
            <TableHead className="text-right">CAC</TableHead>
            <TableHead className="text-right">ROAS</TableHead>
            <TableHead className="text-right">Avg LTV</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {buckets.map((b) => (
            <TableRow key={b.key}>
              <TableCell>
                <b>{b.label}</b>
              </TableCell>
              <TableCell className="text-right tabular-nums">{b.leadCount}</TableCell>
              <TableCell className="text-right tabular-nums">{b.wonCount}</TableCell>
              <TableCell className="text-right tabular-nums">{ranged && b.leadCount === 0 ? "—" : pct(b.winRate)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatINR(b.spend)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatINR(b.bookedRevenue)}</TableCell>
              <TableCell className="text-right tabular-nums">
                {b.cac === null ? "—" : formatINR(b.cac)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {b.roas === null ? "—" : `${num(b.roas)}×`}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {b.avgLtv === null ? "—" : formatINR(b.avgLtv)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

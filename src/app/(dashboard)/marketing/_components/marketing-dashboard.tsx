"use client";

import * as React from "react";
import Link from "next/link";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  IndianRupeeIcon,
  TrendingUpIcon,
  TargetIcon,
  TrophyIcon,
  UsersIcon,
  Loader2Icon,
} from "lucide-react";

import { StatTile } from "@/components/ui/stat-tile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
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
      {/* KPI tiles */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatTile
          label="Total spend"
          value={formatINR(totalSpend)}
          accent="amber"
          icon={<IndianRupeeIcon />}
          sub={applied ? "All campaigns, all time" : "Across all campaigns"}
        />
        <StatTile
          label="Booked revenue"
          value={formatINR(totalRevenue)}
          accent="emerald"
          icon={<TrendingUpIcon />}
          sub={applied ? `Leads closed on these dates: ${totalWon}` : "Attributed, won leads"}
        />
        <StatTile
          label="Blended CAC"
          value={blendedCac === null ? "—" : formatINR(blendedCac)}
          accent="rose"
          icon={<TargetIcon />}
          sub={applied ? "Shown for all time only" : "Spend ÷ won"}
        />
        <StatTile
          label="Blended ROAS"
          value={blendedRoas === null ? "—" : `${blendedRoas.toFixed(2)}×`}
          accent="gold"
          icon={<TrophyIcon />}
          sub={applied ? "Shown for all time only" : "Revenue ÷ spend"}
        />
        <StatTile
          label="Win rate"
          value={applied && totalLeads === 0 ? "—" : pct(winRate)}
          accent="blue"
          icon={<UsersIcon />}
          sub={
            applied
              ? `${cameInWon} won so far of the ${totalLeads} leads that came in then`
              : `${totalWon} won / ${totalLeads} leads`
          }
        />
      </div>

      {/* Date-range filter */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">From</label>
          <Input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="w-[160px]"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">To</label>
          <Input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="w-[160px]"
          />
        </div>
        <Button onClick={applyRange} disabled={isPending}>
          {isPending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
          Apply
        </Button>
        <Button variant="ghost" onClick={resetRange} disabled={isPending}>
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

      {/* Per-channel table */}
      <Card>
        <CardHeader>
          <CardTitle>By channel</CardTitle>
        </CardHeader>
        <CardContent>
          <AttributionTable buckets={channels} ranged={applied !== null} emptyLabel="No channel data yet." />
        </CardContent>
      </Card>

      {/* Per-campaign table */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>By campaign</CardTitle>
          <Button asChild variant="outline" size="sm">
            <Link href="/marketing/campaigns">Link spend</Link>
          </Button>
        </CardHeader>
        <CardContent>
          <AttributionTable
            buckets={campaigns}
            ranged={applied !== null}
            emptyLabel="No campaigns linked yet. Create a campaign and set its UTM to attribute leads."
          />
        </CardContent>
      </Card>
    </div>
  );
}

function AttributionTable({
  buckets,
  ranged,
  emptyLabel,
}: {
  buckets: AttributionView[];
  ranged: boolean;
  emptyLabel: string;
}) {
  if (buckets.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">{emptyLabel}</p>
    );
  }
  return (
    <div className="overflow-x-auto">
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
              <TableCell className="font-medium">{b.label}</TableCell>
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

"use client";

import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";

interface CallStatsProps {
  analytics: {
    totalCalls: number;
    avgDuration: number;
    inboundCalls?: number;
    outboundCalls?: number;
    callsToday: number;
    callsByDirection?: { direction: string; count: number }[];
  };
}

export function CallStatsCards({ analytics }: CallStatsProps) {
  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    return `${mins}m ${secs}s`;
  };

  const inbound =
    analytics.inboundCalls ??
    analytics.callsByDirection?.find((d) => d.direction === "INBOUND")?.count ??
    0;
  const outbound =
    analytics.outboundCalls ??
    analytics.callsByDirection?.find((d) => d.direction === "OUTBOUND")?.count ??
    0;

  return (
    // One joined strip: the four numbers read as one line about the call log.
    <MetricStrip>
      <StatTile label="Total calls" value={analytics.totalCalls} sub={`${analytics.callsToday} today`} />
      <StatTile label="Avg duration" value={formatDuration(analytics.avgDuration)} sub="per connected call" />
      <StatTile label="Inbound" value={inbound} sub="calls received" />
      <StatTile label="Outbound" value={outbound} sub="calls made" />
    </MetricStrip>
  );
}

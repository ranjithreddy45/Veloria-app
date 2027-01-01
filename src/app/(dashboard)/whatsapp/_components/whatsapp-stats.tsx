"use client";

import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import type { WhatsAppStatsData } from "@/actions/whatsapp.actions";

// ============================================================
// WhatsApp delivery numbers: one joined strip (owner's design, 1 Jan 2027).
// Each number is the count of messages in that state right now.
// ============================================================

interface WhatsAppStatsProps {
  stats: WhatsAppStatsData | null;
}

export function WhatsAppStats({ stats }: WhatsAppStatsProps) {
  return (
    <MetricStrip>
      <StatTile label="Sent" value={stats?.sent ?? 0} sub="Waiting for delivery" />
      <StatTile
        label="Delivered"
        value={stats?.delivered ?? 0}
        sub={stats?.deliveryRate ? `${stats.deliveryRate}% delivery rate` : "Reached the phone"}
      />
      <StatTile
        label="Read"
        value={stats?.read ?? 0}
        sub={stats?.readRate ? `${stats.readRate}% read rate` : "Opened by the customer"}
      />
      <StatTile label="Failed" value={stats?.failed ?? 0} sub="Could not be sent" />
    </MetricStrip>
  );
}

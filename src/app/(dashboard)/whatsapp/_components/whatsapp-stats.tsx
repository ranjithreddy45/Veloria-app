"use client";

import { Send, CheckCheck, Eye, XCircle } from "lucide-react";
import { StatTile } from "@/components/ui/stat-tile";
import type { WhatsAppStatsData } from "@/actions/whatsapp.actions";

// ============================================================
// WhatsApp Stats Cards
// ============================================================

interface WhatsAppStatsProps {
  stats: WhatsAppStatsData | null;
}

export function WhatsAppStats({ stats }: WhatsAppStatsProps) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label="Sent" value={stats?.sent ?? 0} accent="blue" icon={<Send className="size-4" />} />
      <StatTile
        label="Delivered"
        value={stats?.delivered ?? 0}
        accent="amber"
        icon={<CheckCheck className="size-4" />}
        sub={stats?.deliveryRate ? `${stats.deliveryRate}% delivery rate` : undefined}
      />
      <StatTile
        label="Read"
        value={stats?.read ?? 0}
        accent="emerald"
        icon={<Eye className="size-4" />}
        sub={stats?.readRate ? `${stats.readRate}% read rate` : undefined}
      />
      <StatTile label="Failed" value={stats?.failed ?? 0} accent="rose" icon={<XCircle className="size-4" />} />
    </div>
  );
}

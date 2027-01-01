"use client";

import * as React from "react";
import {
  UserPlusIcon,
  TrendingUpIcon,
  IndianRupeeIcon,
  CheckCircleIcon,
  Loader2Icon,
} from "lucide-react";

import {
  getSalesSignalsSummary,
  type SalesSignalsSummary,
} from "@/actions/sales-signals.actions";
import { StatTile } from "@/components/ui/stat-tile";

export function SignalsSummaryCards() {
  const [data, setData] = React.useState<SalesSignalsSummary | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    getSalesSignalsSummary().then((res) => {
      if (res.success) setData(res.data);
      setLoading(false);
    });
  }, []);

  if (loading) {
    return (
      <div className="text-muted-foreground flex items-center justify-center py-8">
        <Loader2Icon className="mr-2 size-5 animate-spin" /> Loading summary…
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label="New leads today" value={data.newLeadsToday} accent="blue" icon={<UserPlusIcon className="size-4" />} />
      <StatTile label="Deals moved" value={data.dealsMoved} accent="indigo" icon={<TrendingUpIcon className="size-4" />} />
      <StatTile label="Payments received" value={data.paymentsReceived} accent="emerald" icon={<IndianRupeeIcon className="size-4" />} />
      <StatTile label="Tasks completed" value={data.tasksCompleted} accent="teal" icon={<CheckCircleIcon className="size-4" />} />
    </div>
  );
}

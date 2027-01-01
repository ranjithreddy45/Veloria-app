"use client";

import * as React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { Loader2 } from "lucide-react";
import { chartFill } from "./report-figure";
import {
  getRevenueReport,
  getPaymentMethodReport,
  type DateRange,
  type RevenueReportData,
  type PaymentMethodReportData,
} from "@/actions/report.actions";
import { BarRows } from "@/components/ui/bar-rows";
import { StatTile } from "@/components/ui/stat-tile";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import {
  ChartContainer,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

// ============================================================
// Helpers
// ============================================================

function formatINR(value: number): string {
  if (value >= 10000000) return `₹${(value / 10000000).toFixed(1)}Cr`;
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${(value / 1000).toFixed(0)}K`;
  return `₹${value.toLocaleString("en-IN")}`;
}

// ============================================================
// Component
// ============================================================

interface RevenueReportsProps {
  range: DateRange;
}

export function RevenueReports({ range }: RevenueReportsProps) {
  const [data, setData] = React.useState<RevenueReportData | null>(null);
  const [paymentMethodData, setPaymentMethodData] = React.useState<PaymentMethodReportData | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let stale = false;
    setLoading(true);
    Promise.all([
      getRevenueReport(range),
      getPaymentMethodReport(range),
    ]).then(([revenueRes, pmRes]) => {
      // A newer range was picked (or put back from memory) meanwhile.
      if (stale) return;
      if (revenueRes.success) setData(revenueRes.data);
      if (pmRes.success) setPaymentMethodData(pmRes.data);
      setLoading(false);
    });
    return () => {
      stale = true;
    };
  }, [range]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading revenue data...
      </div>
    );
  }

  if (!data) return null;

  const revenueConfig: ChartConfig = {
    revenue: { label: "Revenue", color: "#853453" },
  };

  const eventTypeConfig: ChartConfig = data.revenueByEventType.reduce(
    (acc, item) => {
      acc[item.type] = { label: item.type, color: chartFill(item.fill) };
      return acc;
    },
    {} as ChartConfig
  );

  return (
    <div className="space-y-6">
      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:gap-4">
        <StatTile label="Total revenue" value={formatINR(data.totalRevenue)} />
        <StatTile label="Avg. booking value" value={formatINR(data.averageBookingValue)} />
        <StatTile label="Bookings entered" value={data.totalBookings} sub="Booking records of every status, by the day they were typed in" />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Revenue Trend */}
        <Card className="lg:col-span-8">
          <CardHeader className="pb-2">
            <CardTitle>Revenue trend</CardTitle>
            <p className="text-xs text-muted-foreground">Monthly revenue over time</p>
          </CardHeader>
          <CardContent className="px-2 pb-4">
            <ChartContainer config={revenueConfig} className="h-[300px] w-full">
              <AreaChart data={data.monthlyRevenue} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#853453" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#853453" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--look-rule, #ece8e6)" />
                <XAxis dataKey="month" tickFormatter={(v) => v.split(" ")[0]} fontSize={12} />
                <YAxis tickFormatter={(v) => formatINR(v)} width={60} fontSize={12} />
                <Tooltip content={<ChartTooltipContent formatter={(v) => formatINR(Number(v))} />} />
                <Area type="monotone" dataKey="revenue" stroke="#853453" fill="url(#revenueGrad)" strokeWidth={2} />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>

        {/* Revenue by Event Type */}
        <Card className="lg:col-span-4">
          <CardHeader className="pb-2">
            <CardTitle>Revenue by event type</CardTitle>
            <p className="text-xs text-muted-foreground">Distribution of revenue</p>
          </CardHeader>
          <CardContent className="pb-4">
            {data.revenueByEventType.length > 0 ? (
              <>
                <ChartContainer config={eventTypeConfig} className="mx-auto h-[220px] w-full">
                  <PieChart>
                    <Tooltip content={<ChartTooltipContent hideLabel formatter={(v) => formatINR(Number(v))} />} />
                    <Pie
                      data={data.revenueByEventType}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={85}
                      paddingAngle={2}
                      dataKey="revenue"
                      nameKey="type"
                      stroke="var(--card, white)"
                      strokeWidth={2}
                    >
                      {data.revenueByEventType.map((entry, i) => (
                        <Cell key={i} fill={chartFill(entry.fill)} />
                      ))}
                    </Pie>
                  </PieChart>
                </ChartContainer>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 px-2">
                  {data.revenueByEventType.map((item) => (
                    <div key={item.type} className="flex items-center gap-2">
                      <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: chartFill(item.fill) }} />
                      <span className="truncate text-xs text-muted-foreground">{item.type}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No revenue data</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Revenue by Venue */}
      {data.revenueByVenue.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Revenue by venue</CardTitle>
            <p className="text-xs text-muted-foreground">Revenue breakdown across venues</p>
          </CardHeader>
          <CardContent>
            <BarRows
              label="Revenue by venue"
              rows={data.revenueByVenue.map((v) => ({
                key: v.venue,
                label: v.venue,
                value: v.revenue,
                display: formatINR(v.revenue),
              }))}
            />
          </CardContent>
        </Card>
      )}

      {/* Payment Collection by Method */}
      {paymentMethodData && paymentMethodData.methods.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Payment collection by method</CardTitle>
            <p className="text-xs text-muted-foreground">Breakdown of payments received by method</p>
          </CardHeader>
          <CardContent className="pb-4">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Pie Chart */}
              <ChartContainer
                config={paymentMethodData.methods.reduce(
                  (acc, item) => {
                    acc[item.method] = { label: item.method.replace(/_/g, " "), color: chartFill(item.fill) };
                    return acc;
                  },
                  {} as ChartConfig
                )}
                className="mx-auto h-[220px] w-full"
              >
                <PieChart>
                  <Tooltip content={<ChartTooltipContent hideLabel formatter={(v) => formatINR(Number(v))} />} />
                  <Pie
                    data={paymentMethodData.methods}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={85}
                    paddingAngle={2}
                    dataKey="amount"
                    nameKey="method"
                    stroke="var(--card, white)"
                    strokeWidth={2}
                  >
                    {paymentMethodData.methods.map((entry, i) => (
                      <Cell key={i} fill={chartFill(entry.fill)} />
                    ))}
                  </Pie>
                </PieChart>
              </ChartContainer>

              {/* Legend + Details */}
              <div className="flex flex-col justify-center space-y-2">
                {paymentMethodData.methods.map((item) => (
                  <div key={item.method} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: chartFill(item.fill) }} />
                      <span className="text-sm text-foreground/80">{item.method.replace(/_/g, " ")}</span>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-medium">{formatINR(item.amount)}</p>
                      <p className="text-xs text-muted-foreground">{item.count} payments</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

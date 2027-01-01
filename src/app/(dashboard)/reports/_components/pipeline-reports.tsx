"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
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
  getPipelineReport,
  type DateRange,
  type PipelineReportData,
} from "@/actions/report.actions";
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

interface PipelineReportsProps {
  range: DateRange;
}

export function PipelineReports({ range }: PipelineReportsProps) {
  const [data, setData] = React.useState<PipelineReportData | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    getPipelineReport(range).then((res) => {
      if (res.success) setData(res.data);
      setLoading(false);
    });
  }, [range]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading pipeline data...
      </div>
    );
  }

  if (!data) return null;

  const sourceConfig: ChartConfig = data.leadsBySource.reduce(
    (acc, item) => {
      acc[item.source] = { label: item.source.replace(/_/g, " "), color: chartFill(item.fill) };
      return acc;
    },
    {} as ChartConfig
  );

  return (
    <div className="space-y-6">
      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatTile
          label="Conversion rate"
          value={`${data.conversionRate}%`}
          sub={`${data.wonDeals} won / ${data.wonDeals + data.lostDeals} won or lost in this period`}
        />
        <StatTile label="Avg. deal value" value={formatINR(data.averageDealValue)} sub="Open, won and lost deals together" />
        <StatTile label="Pipeline value" value={formatINR(data.totalPipelineValue)} sub="Open, won and lost deals together" />
        <StatTile
          label="Won vs lost"
          value={
            <>
              <span className="text-[#1d7a5f] dark:text-[#8fdcc3]">{data.wonDeals}</span>
              <span className="mx-1.5 font-normal text-muted-foreground">/</span>
              <span className="text-[#a92c3d] dark:text-[#f5a9b4]">{data.lostDeals}</span>
            </>
          }
          sub="By the day each deal closed or was lost"
        />
      </div>

      {/* Charts Row 1: Deals by Stage (Count) + Won vs Lost Pie */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Deals by Stage – Count */}
        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle>Deals by pipeline stage</CardTitle>
            <p className="text-xs text-muted-foreground">Won by closing day, lost by the day lost, open deals by the day opened</p>
          </CardHeader>
          <CardContent className="px-2 pb-4">
            {data.dealsByStage.length > 0 ? (
              <ChartContainer config={{ count: { label: "Deals", color: "#bf718c" } }} className="h-[300px] w-full">
                <BarChart data={data.dealsByStage} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--look-rule, #ece8e6)" />
                  <XAxis dataKey="stage" fontSize={11} angle={-20} textAnchor="end" height={50} />
                  <YAxis allowDecimals={false} fontSize={12} />
                  <Tooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={64}>
                    {data.dealsByStage.map((entry, i) => (
                      <Cell key={i} fill={entry.color || "#bf718c"} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No deal data</p>
            )}
          </CardContent>
        </Card>

        {/* Won vs Lost Pie Chart */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-2">
            <CardTitle>Won vs lost deals</CardTitle>
            <p className="text-xs text-muted-foreground">By the day each deal closed or was lost</p>
          </CardHeader>
          <CardContent className="pb-4">
            {(data.wonDeals > 0 || data.lostDeals > 0) ? (
              <>
                <ChartContainer
                  config={{
                    Won: { label: "Won", color: "#4e9083" },
                    Lost: { label: "Lost", color: "#df596e" },
                  }}
                  className="mx-auto h-[220px] w-full"
                >
                  <PieChart>
                    <Tooltip content={<ChartTooltipContent hideLabel />} />
                    <Pie
                      data={[
                        { name: "Won", value: data.wonDeals, fill: "#4e9083" },
                        { name: "Lost", value: data.lostDeals, fill: "#df596e" },
                      ]}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={85}
                      paddingAngle={3}
                      dataKey="value"
                      nameKey="name"
                      stroke="var(--card, white)"
                      strokeWidth={2}
                    >
                      <Cell fill="#4e9083" />
                      <Cell fill="#df596e" />
                    </Pie>
                  </PieChart>
                </ChartContainer>
                <div className="mt-2 flex items-center justify-center gap-6">
                  <div className="flex items-center gap-2">
                    <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: "#4e9083" }} />
                    <span className="text-xs text-muted-foreground">Won: {data.wonDeals}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: "#df596e" }} />
                    <span className="text-xs text-muted-foreground">Lost: {data.lostDeals}</span>
                  </div>
                </div>
              </>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No won/lost data</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Charts Row 2: Pipeline Value by Stage + Leads by Source */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Pipeline Value by Stage Bar Chart */}
        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle>Pipeline value by stage</CardTitle>
            <p className="text-xs text-muted-foreground">Value of the same deals at each stage</p>
          </CardHeader>
          <CardContent className="px-2 pb-4">
            {data.dealsByStage.length > 0 ? (
              <ChartContainer config={{ value: { label: "Value", color: "#528ac8" } }} className="h-[300px] w-full">
                <BarChart data={data.dealsByStage} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--look-rule, #ece8e6)" />
                  <XAxis dataKey="stage" fontSize={11} angle={-20} textAnchor="end" height={50} />
                  <YAxis tickFormatter={(v) => formatINR(v)} width={60} fontSize={12} />
                  <Tooltip content={<ChartTooltipContent formatter={(v) => formatINR(Number(v))} />} />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={64}>
                    {data.dealsByStage.map((entry, i) => (
                      <Cell key={i} fill={entry.color || "#528ac8"} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartContainer>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No pipeline value data</p>
            )}
          </CardContent>
        </Card>

        {/* Leads by Source */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-2">
            <CardTitle>Leads by source</CardTitle>
            <p className="text-xs text-muted-foreground">Leads that came in during this period</p>
          </CardHeader>
          <CardContent className="pb-4">
            {data.leadsBySource.length > 0 ? (
              <>
                <ChartContainer config={sourceConfig} className="mx-auto h-[220px] w-full">
                  <PieChart>
                    <Tooltip content={<ChartTooltipContent hideLabel />} />
                    <Pie
                      data={data.leadsBySource}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={85}
                      paddingAngle={2}
                      dataKey="count"
                      nameKey="source"
                      stroke="var(--card, white)"
                      strokeWidth={2}
                    >
                      {data.leadsBySource.map((entry, i) => (
                        <Cell key={i} fill={chartFill(entry.fill)} />
                      ))}
                    </Pie>
                  </PieChart>
                </ChartContainer>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 px-2">
                  {data.leadsBySource.map((item) => (
                    <div key={item.source} className="flex items-center gap-2">
                      <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: chartFill(item.fill) }} />
                      <span className="truncate text-xs text-muted-foreground">{item.source.replace(/_/g, " ")}</span>
                      <span className="ml-auto text-xs font-medium">{item.count}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No lead data</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

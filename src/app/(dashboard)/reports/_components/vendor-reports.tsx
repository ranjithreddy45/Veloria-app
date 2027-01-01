"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  ComposedChart,
  Pie,
  PieChart,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { IndianRupee, Loader2, Clock } from "lucide-react";
import { chartFill, ReportFigure, REPORT_TONE_TEXT } from "./report-figure";
import {
  getVendorPaymentReport,
  getNetRevenueReport,
  type DateRange,
  type VendorPaymentReportData,
  type NetRevenueReportData,
} from "@/actions/report.actions";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import {
  ChartContainer,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { ReportExportButton } from "./report-export-button";
import { cn } from "@/lib/utils";

// ============================================================
// Helpers
// ============================================================

function formatINR(value: number): string {
  if (value >= 10000000) return `\u20B9${(value / 10000000).toFixed(1)}Cr`;
  if (value >= 100000) return `\u20B9${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `\u20B9${(value / 1000).toFixed(0)}K`;
  return `\u20B9${value.toLocaleString("en-IN")}`;
}

// ============================================================
// Component
// ============================================================

interface VendorReportsProps {
  range: DateRange;
}

export function VendorReports({ range }: VendorReportsProps) {
  const [vendorData, setVendorData] = React.useState<VendorPaymentReportData | null>(null);
  const [netData, setNetData] = React.useState<NetRevenueReportData | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    Promise.all([
      getVendorPaymentReport(range),
      getNetRevenueReport(range),
    ]).then(([vendorRes, netRes]) => {
      if (vendorRes.success) setVendorData(vendorRes.data);
      if (netRes.success) setNetData(netRes.data);
      setLoading(false);
    });
  }, [range]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading vendor data...
      </div>
    );
  }

  const netRevenueConfig: ChartConfig = {
    grossRevenue: { label: "Gross Revenue", color: "#4e9083" },
    vendorCosts: { label: "Vendor Costs", color: "#df596e" },
    netRevenue: { label: "Net Revenue", color: "#528ac8" },
  };

  return (
    <div className="space-y-6">
      {/* Card 1: Vendor Payment Summary */}
      {vendorData && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle>Vendor payment summary</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">Payment status across all vendors</p>
              </div>
              <ReportExportButton
                data={vendorData.vendors as unknown as Record<string, unknown>[]}
                columns={[
                  { key: "name", label: "Vendor Name" },
                  { key: "category", label: "Category" },
                  { key: "totalPaid", label: "Paid" },
                  { key: "approved", label: "Approved" },
                  { key: "pending", label: "Pending" },
                ]}
                filename="vendor-payments"
              />
            </div>
          </CardHeader>
          <CardContent className="pb-4">
            {/* KPI Row */}
            <div className="mb-4 grid gap-3 sm:grid-cols-2">
              <ReportFigure label="Total paid to vendors" value={formatINR(vendorData.totalPaid)} icon={<IndianRupee />} />
              <ReportFigure
                label="Total pending"
                value={formatINR(vendorData.totalPending)}
                tone={vendorData.totalPending > 0 ? "wait" : undefined}
                icon={<Clock />}
              />
            </div>

            {/* Visual Charts Row: Payment Status Pie + Top Vendors Bar */}
            {vendorData.vendors.length > 0 && (
              <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Payment Status Distribution Pie */}
                {(() => {
                  const statusData = [
                    { name: "Paid", value: vendorData.totalPaid, fill: "#4e9083" },
                    { name: "Pending", value: vendorData.totalPending, fill: "#d99225" },
                  ].filter((d) => d.value > 0);
                  return (
                    <div>
                      <p className="mb-2 text-xs font-medium text-muted-foreground text-center">Payment Status Distribution</p>
                      <ChartContainer
                        config={statusData.reduce((acc, s) => {
                          acc[s.name] = { label: s.name, color: chartFill(s.fill) };
                          return acc;
                        }, {} as Record<string, { label: string; color: string }>)}
                        className="mx-auto h-[200px] w-full"
                      >
                        <PieChart>
                          <Tooltip content={<ChartTooltipContent hideLabel formatter={(v) => formatINR(Number(v))} />} />
                          <Pie data={statusData} cx="50%" cy="50%" innerRadius={45} outerRadius={75} paddingAngle={3} dataKey="value" nameKey="name" stroke="white" strokeWidth={2}>
                            {statusData.map((entry, i) => (
                              <Cell key={i} fill={chartFill(entry.fill)} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ChartContainer>
                      <div className="mt-2 flex items-center justify-center gap-6">
                        {statusData.map((s) => (
                          <div key={s.name} className="flex items-center gap-2">
                            <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: chartFill(s.fill) }} />
                            <span className="text-xs text-muted-foreground">{s.name}: {formatINR(s.value)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Top Vendors by Amount Paid */}
                <div>
                  <p className="mb-2 text-xs font-medium text-muted-foreground text-center">Top Vendors by Amount Paid</p>
                  <ChartContainer
                    config={{ totalPaid: { label: "Total Paid", color: "#4e9083" } }}
                    className="h-[200px] w-full"
                  >
                    <BarChart
                      data={[...vendorData.vendors]
                        .sort((a, b) => b.totalPaid - a.totalPaid)
                        .slice(0, 6)
                        .map((v) => ({
                          name: v.name.length > 14 ? v.name.slice(0, 14) + "…" : v.name,
                          totalPaid: v.totalPaid,
                        }))}
                      layout="vertical"
                      margin={{ top: 0, right: 10, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--look-rule, #ece8e6)" />
                      <XAxis type="number" tickFormatter={(v) => formatINR(v)} fontSize={12} />
                      <YAxis type="category" dataKey="name" width={110} fontSize={11} />
                      <Tooltip content={<ChartTooltipContent formatter={(v) => formatINR(Number(v))} />} />
                      <Bar dataKey="totalPaid" fill="#4e9083" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ChartContainer>
                </div>
              </div>
            )}

            {/* Vendor Table */}
            {vendorData.vendors.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left">
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Vendor name</th>
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground">Category</th>
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Paid</th>
                      <th className="pb-2 pr-4 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Approved</th>
                      <th className="pb-2 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground text-right">Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vendorData.vendors.map((vendor) => (
                      <tr key={vendor.vendorId} className="border-b border-border">
                        <td className="py-2.5 pr-4 font-medium">{vendor.name}</td>
                        <td className="py-2.5 pr-4 text-muted-foreground">{vendor.category}</td>
                        <td className="py-2.5 pr-4 text-right tabular-nums">{formatINR(vendor.totalPaid)}</td>
                        <td className="py-2.5 pr-4 text-right tabular-nums">{formatINR(vendor.approved)}</td>
                        <td className={cn("py-2.5 text-right tabular-nums", vendor.pending > 0 && REPORT_TONE_TEXT.wait)}>{formatINR(vendor.pending)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No vendor payment data</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Card 2: Net Revenue Analysis */}
      {netData && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Net revenue analysis</CardTitle>
            <p className="text-xs text-muted-foreground">Gross revenue vs vendor costs per month</p>
          </CardHeader>
          <CardContent className="pb-4">
            {/* KPI Row */}
            <div className="mb-4 grid gap-3 sm:grid-cols-3">
              <ReportFigure label="Total gross revenue" value={formatINR(netData.totalGross)} />
              <ReportFigure label="Total vendor costs" value={formatINR(netData.totalVendorCosts)} />
              <ReportFigure label="Net revenue" value={formatINR(netData.totalNet)} tone="good" />
            </div>

            {/* Grouped Bar Chart + Line */}
            {netData.months.length > 0 ? (
              <ChartContainer config={netRevenueConfig} className="h-[350px] w-full">
                <ComposedChart data={netData.months} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--look-rule, #ece8e6)" />
                  <XAxis dataKey="month" tickFormatter={(v) => v.split(" ")[0]} fontSize={12} />
                  <YAxis tickFormatter={(v) => formatINR(v)} width={60} fontSize={12} />
                  <Tooltip content={<ChartTooltipContent formatter={(v) => formatINR(Number(v))} />} />
                  <Bar dataKey="grossRevenue" fill="#4e9083" radius={[4, 4, 0, 0]} barSize={20} />
                  <Bar dataKey="vendorCosts" fill="#df596e" radius={[4, 4, 0, 0]} barSize={20} />
                  <Line
                    type="monotone"
                    dataKey="netRevenue"
                    stroke="#528ac8"
                    strokeWidth={2}
                    dot={{ r: 3, fill: "#528ac8" }}
                  />
                </ComposedChart>
              </ChartContainer>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No revenue data</p>
            )}

            {/* Legend */}
            <div className="mt-3 flex items-center justify-center gap-6">
              <div className="flex items-center gap-2">
                <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: "#4e9083" }} />
                <span className="text-xs text-muted-foreground">Gross Revenue</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: "#df596e" }} />
                <span className="text-xs text-muted-foreground">Vendor Costs</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: "#528ac8" }} />
                <span className="text-xs text-muted-foreground">Net Revenue</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { Loader2 } from "lucide-react";
import {
  getGSTReport,
  type DateRange,
  type GSTReportData,
} from "@/actions/report.actions";
import { StatTile } from "@/components/ui/stat-tile";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ChartContainer,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { ReportExportButton } from "./report-export-button";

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

interface TaxReportsProps {
  range: DateRange;
}

export function TaxReports({ range }: TaxReportsProps) {
  const [data, setData] = React.useState<GSTReportData | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    getGSTReport(range).then((res) => {
      if (res.success) setData(res.data);
      setLoading(false);
    });
  }, [range]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading tax data...
      </div>
    );
  }

  if (!data) return null;

  const gstConfig: ChartConfig = {
    cgst: { label: "CGST", color: "#528ac8" },
    sgst: { label: "SGST", color: "#4e9083" },
  };

  // Compute totals for the footer
  const totals = data.months.reduce(
    (acc, row) => ({
      taxableAmount: acc.taxableAmount + row.taxableAmount,
      cgst: acc.cgst + row.cgst,
      sgst: acc.sgst + row.sgst,
      totalTax: acc.totalTax + row.totalTax,
    }),
    { taxableAmount: 0, cgst: 0, sgst: 0, totalTax: 0 }
  );

  return (
    <div className="space-y-6">
      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 lg:gap-4">
        <StatTile label="Total taxable amount" value={formatINR(data.totalTaxable)} />
        <StatTile label="Total tax collected" value={formatINR(data.totalTax)} />
      </div>

      {/* Card 1: Monthly GST Summary Chart */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Monthly GST summary</CardTitle>
          <p className="text-xs text-muted-foreground">CGST and SGST breakdown by month</p>
        </CardHeader>
        <CardContent className="px-2 pb-4">
          {data.months.length > 0 ? (
            <ChartContainer config={gstConfig} className="h-[300px] w-full">
              <BarChart data={data.months} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--look-rule, #ece8e6)" />
                <XAxis dataKey="month" tickFormatter={(v) => v.split(" ")[0]} fontSize={12} />
                <YAxis tickFormatter={(v) => formatINR(v)} width={60} fontSize={12} />
                <Tooltip content={<ChartTooltipContent formatter={(v) => formatINR(Number(v))} />} />
                <Bar dataKey="cgst" stackId="gst" fill="#528ac8" radius={[0, 0, 0, 0]} />
                <Bar dataKey="sgst" stackId="gst" fill="#4e9083" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">No GST data</p>
          )}
        </CardContent>
      </Card>

      {/* Card 2: GST Detail Table */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle>GST detail</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">Monthly tax breakdown</p>
            </div>
            {data.months.length > 0 && (
              <ReportExportButton
                data={data.months as unknown as Record<string, unknown>[]}
                columns={[
                  { key: "month", label: "Month" },
                  { key: "taxableAmount", label: "Taxable Amount" },
                  { key: "cgst", label: "CGST" },
                  { key: "sgst", label: "SGST" },
                  { key: "totalTax", label: "Total Tax" },
                ]}
                filename="gst-detail"
              />
            )}
          </div>
        </CardHeader>
        <CardContent className="pb-4">
          {data.months.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">Taxable amount (₹)</TableHead>
                  <TableHead className="text-right">CGST (₹)</TableHead>
                  <TableHead className="text-right">SGST (₹)</TableHead>
                  <TableHead className="text-right">Total tax (₹)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.months.map((row) => (
                  <TableRow key={row.month}>
                    <TableCell className="font-medium">{row.month}</TableCell>
                    <TableCell className="text-right">{formatINR(row.taxableAmount)}</TableCell>
                    <TableCell className="text-right">{formatINR(row.cgst)}</TableCell>
                    <TableCell className="text-right">{formatINR(row.sgst)}</TableCell>
                    <TableCell className="text-right">{formatINR(row.totalTax)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-bold">Total</TableCell>
                  <TableCell className="text-right font-bold">{formatINR(totals.taxableAmount)}</TableCell>
                  <TableCell className="text-right font-bold">{formatINR(totals.cgst)}</TableCell>
                  <TableCell className="text-right font-bold">{formatINR(totals.sgst)}</TableCell>
                  <TableCell className="text-right font-bold">{formatINR(totals.totalTax)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">No GST data</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

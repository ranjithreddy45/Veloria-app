"use client";

import * as React from "react";
import {
  Area,
  AreaChart,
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
import { CalendarCheck, Loader2 } from "lucide-react";
import { chartFill } from "./report-figure";
import { IconTile } from "@/components/ui/list-card";
import {
  getBookingReport,
  getBookingsBySourceReport,
  type DateRange,
  type BookingReportData,
  type BookingsBySourceReportData,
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
// Component
// ============================================================

interface BookingReportsProps {
  range: DateRange;
}

export function BookingReports({ range }: BookingReportsProps) {
  const [data, setData] = React.useState<BookingReportData | null>(null);
  const [sourceData, setSourceData] = React.useState<BookingsBySourceReportData | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    Promise.all([
      getBookingReport(range),
      getBookingsBySourceReport(range),
    ]).then(([bookingRes, sourceRes]) => {
      if (bookingRes.success) setData(bookingRes.data);
      if (sourceRes.success) setSourceData(sourceRes.data);
      setLoading(false);
    });
  }, [range]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading booking data...
      </div>
    );
  }

  if (!data) return null;

  const statusConfig: ChartConfig = data.bookingsByStatus.reduce(
    (acc, item) => {
      acc[item.status] = { label: item.status.replace(/_/g, " "), color: chartFill(item.fill) };
      return acc;
    },
    {} as ChartConfig
  );

  return (
    <div className="space-y-6">
      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 lg:gap-4">
        <StatTile label="Bookings entered" value={data.totalBookings} sub="Booking records of every status, by the day they were typed in" />
        <StatTile label="Completion rate" value={`${data.completionRate}%`} sub="Completed, out of the bookings entered in this period" />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Bookings by Month */}
        <Card className="lg:col-span-8">
          <CardHeader className="pb-2">
            <CardTitle>Bookings entered over time</CardTitle>
            <p className="text-xs text-muted-foreground">Booking records by the month they were typed in, not the month the deal closed</p>
          </CardHeader>
          <CardContent className="px-2 pb-4">
            <ChartContainer config={{ count: { label: "Bookings entered", color: "#528ac8" } }} className="h-[300px] w-full">
              <AreaChart data={data.bookingsByMonth} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="bookingsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#528ac8" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#528ac8" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--look-rule, #ece8e6)" />
                <XAxis dataKey="month" tickFormatter={(v) => v.split(" ")[0]} fontSize={12} />
                <YAxis allowDecimals={false} fontSize={12} />
                <Tooltip content={<ChartTooltipContent />} />
                <Area type="monotone" dataKey="count" stroke="#528ac8" fill="url(#bookingsGrad)" strokeWidth={2} />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>

        {/* Bookings by Status */}
        <Card className="lg:col-span-4">
          <CardHeader className="pb-2">
            <CardTitle>Bookings by status</CardTitle>
            <p className="text-xs text-muted-foreground">Status now of the bookings entered in this period</p>
          </CardHeader>
          <CardContent className="pb-4">
            {data.bookingsByStatus.length > 0 ? (
              <>
                <ChartContainer config={statusConfig} className="mx-auto h-[220px] w-full">
                  <PieChart>
                    <Tooltip content={<ChartTooltipContent hideLabel />} />
                    <Pie
                      data={data.bookingsByStatus}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={85}
                      paddingAngle={2}
                      dataKey="count"
                      nameKey="status"
                      stroke="var(--card, white)"
                      strokeWidth={2}
                    >
                      {data.bookingsByStatus.map((entry, i) => (
                        <Cell key={i} fill={chartFill(entry.fill)} />
                      ))}
                    </Pie>
                  </PieChart>
                </ChartContainer>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 px-2">
                  {data.bookingsByStatus.map((item) => (
                    <div key={item.status} className="flex items-center gap-2">
                      <div className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: chartFill(item.fill) }} />
                      <span className="truncate text-xs text-muted-foreground">{item.status.replace(/_/g, " ")}</span>
                      <span className="ml-auto text-xs font-medium">{item.count}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">No booking data</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Bookings by Venue */}
      {data.bookingsByVenue.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Bookings by venue</CardTitle>
            <p className="text-xs text-muted-foreground">Booking records entered in this period</p>
          </CardHeader>
          <CardContent className="px-2 pb-4">
            <ChartContainer config={{ count: { label: "Bookings entered", color: "#4e9083" } }} className="h-[200px] w-full">
              <BarChart data={data.bookingsByVenue} layout="vertical" margin={{ top: 0, right: 24, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--look-rule, #ece8e6)" />
                <XAxis type="number" allowDecimals={false} fontSize={12} />
                <YAxis type="category" dataKey="venue" width={190} fontSize={12} />
                <Tooltip content={<ChartTooltipContent />} />
                <Bar dataKey="count" fill="#4e9083" radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {/* Deals Closed by Lead Source */}
      {sourceData && sourceData.sources.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Deals closed by lead source</CardTitle>
            <p className="text-xs text-muted-foreground">Won leads by the day they closed, whenever the lead came in</p>
          </CardHeader>
          <CardContent className="px-2 pb-4">
            <ChartContainer
              config={sourceData.sources.reduce((acc, item) => {
                acc[item.source] = { label: item.source.replace(/_/g, " "), color: chartFill(item.fill) };
                return acc;
              }, {} as ChartConfig)}
              className="h-[250px] w-full"
            >
              <BarChart data={sourceData.sources} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--look-rule, #ece8e6)" />
                <XAxis
                  dataKey="source"
                  tickFormatter={(v) => v.replace(/_/g, " ")}
                  fontSize={11}
                  angle={-20}
                  textAnchor="end"
                  height={50}
                />
                <YAxis allowDecimals={false} fontSize={12} />
                <Tooltip content={<ChartTooltipContent />} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={64}>
                  {sourceData.sources.map((entry, i) => (
                    <Cell key={i} fill={chartFill(entry.fill)} />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {/* Cancellation Stats */}
      {(() => {
        const cancelledEntry = data.bookingsByStatus.find((s) => s.status === "CANCELLED");
        if (!cancelledEntry || cancelledEntry.count === 0) return null;
        const cancelledCount = cancelledEntry.count;
        const cancelledPct =
          data.totalBookings > 0
            ? Math.round((cancelledCount / data.totalBookings) * 100)
            : 0;
        return (
          <Card>
            <CardContent className="p-4 sm:px-[22px]">
              <div className="flex items-center gap-3">
                <IconTile tone="red">
                  <CalendarCheck />
                </IconTile>
                <div className="min-w-0">
                  <p className="text-[14px] font-[650] text-foreground">
                    Cancelled bookings: {cancelledCount} ({cancelledPct}%)
                  </p>
                  <p className="text-[12.5px] text-muted-foreground">
                    Out of {data.totalBookings} bookings entered in the selected period
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })()}
    </div>
  );
}

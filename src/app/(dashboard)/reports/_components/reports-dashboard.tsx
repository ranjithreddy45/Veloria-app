"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { ViewTabs } from "@/components/ui/view-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { useRememberedState } from "@/hooks/use-remembered-state";
import type { DateRange } from "@/actions/report.actions";

// Each report tab pulls in recharts (~250KB). Load only the tab the user opens
// instead of bundling all 8 + recharts on first paint.
const tabLoading = () => <Skeleton className="h-[420px] w-full rounded-lg" />;
const RevenueReports = dynamic(() => import("./revenue-reports").then((m) => m.RevenueReports), { loading: tabLoading });
const BookingReports = dynamic(() => import("./booking-reports").then((m) => m.BookingReports), { loading: tabLoading });
const PipelineReports = dynamic(() => import("./pipeline-reports").then((m) => m.PipelineReports), { loading: tabLoading });
const FinancialReports = dynamic(() => import("./financial-reports").then((m) => m.FinancialReports), { loading: tabLoading });
const ClientReports = dynamic(() => import("./client-reports").then((m) => m.ClientReports), { loading: tabLoading });
const VendorReports = dynamic(() => import("./vendor-reports").then((m) => m.VendorReports), { loading: tabLoading });
const TaxReports = dynamic(() => import("./tax-reports").then((m) => m.TaxReports), { loading: tabLoading });
const OperationsReports = dynamic(() => import("./operations-reports").then((m) => m.OperationsReports), { loading: tabLoading });

// ============================================================
// Date Range Options
// ============================================================

const DATE_RANGES: { value: DateRange; label: string }[] = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "12m", label: "12 months" },
];

// ============================================================
// Reports Dashboard Component
// ============================================================

export function ReportsDashboard() {
  // A period, so it is kept for the day only.
  const [range, setRange] = useRememberedState<DateRange>("reports-dashboard:range", "12m", {
    keep: "today",
    accept: (v) => DATE_RANGES.some((dr) => dr.value === v),
  });

  return (
    <div className="space-y-6">
      {/* Report sections; the period switch sits at the right end of the tab row */}
      <Tabs defaultValue="revenue" className="space-y-6">
        <ListTabsList
          // On a phone the period switch drops under the tabs, so the eight tabs keep the full width to scroll in.
          className="max-sm:flex-col max-sm:items-stretch max-sm:gap-2 md:px-0"
          end={
            <ViewTabs
              variant="segment"
              label="Period"
              value={range}
              onValueChange={setRange}
              options={DATE_RANGES}
            />
          }
        >
          <ListTabsTrigger value="revenue">Revenue</ListTabsTrigger>
          <ListTabsTrigger value="bookings">Bookings</ListTabsTrigger>
          <ListTabsTrigger value="pipeline">Pipeline</ListTabsTrigger>
          <ListTabsTrigger value="financial">Financial</ListTabsTrigger>
          <ListTabsTrigger value="clients">Clients</ListTabsTrigger>
          <ListTabsTrigger value="vendors">Vendors</ListTabsTrigger>
          <ListTabsTrigger value="tax">Tax</ListTabsTrigger>
          <ListTabsTrigger value="operations">Operations</ListTabsTrigger>
        </ListTabsList>

        <TabsContent value="revenue">
          <RevenueReports range={range} />
        </TabsContent>
        <TabsContent value="bookings">
          <BookingReports range={range} />
        </TabsContent>
        <TabsContent value="pipeline">
          <PipelineReports range={range} />
        </TabsContent>
        <TabsContent value="financial">
          <FinancialReports range={range} />
        </TabsContent>
        <TabsContent value="clients">
          <ClientReports range={range} />
        </TabsContent>
        <TabsContent value="vendors">
          <VendorReports range={range} />
        </TabsContent>
        <TabsContent value="tax">
          <TaxReports range={range} />
        </TabsContent>
        <TabsContent value="operations">
          <OperationsReports range={range} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { CARDS_IN_LOOK } from "@/app/(dashboard)/contacts/_components/page-look";
import { SignalsSummaryCards } from "./_components/signals-summary-cards";
import { SalesSignalsFeed } from "./_components/sales-signals-feed";

export const metadata: Metadata = { title: "Sales Signals" };

export default function SalesSignalsPage() {
  return (
    <div className={`space-y-6 ${CARDS_IN_LOOK}`}>
      <PageHeader
        title="Sales signals"
        description="A live feed of CRM activity: every lead, deal, payment and task as it happens."
        help={<PageHelp id="sales-signals" />}
      />

      {/* Summary KPI Cards */}
      <SignalsSummaryCards />

      {/* Activity Feed */}
      <SalesSignalsFeed />
    </div>
  );
}

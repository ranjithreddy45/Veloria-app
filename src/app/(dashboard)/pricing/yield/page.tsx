import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { getPricingRules } from "@/actions/pricing.actions";
import { getVenueDemandSignals } from "@/actions/yield-pricing.actions";
import { getVenues } from "@/actions/booking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { TabsContent } from "@/components/ui/tabs";
import { ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { YieldRulesTable } from "./_components/yield-rules-table";
import { DemandSignalsTable } from "./_components/demand-signals-table";
import { PriceSimulator } from "./_components/price-simulator";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata: Metadata = { title: "Yield Pricing" };

// ============================================================
// Yield / Dynamic Pricing config page
// ------------------------------------------------------------
// Internal, gated by the /pricing route prefix (pricing:read). Lists yield
// rules (OCCUPANCY/DEMAND/LEAD_TIME), the per-venue/date/slot demand signals,
// and a live Price Simulator that previews the full applied-rule breakdown.
// ============================================================

export default async function YieldPricingPage() {
  const [occupancyRes, demandRes, leadTimeRes, signalsRes, venuesRes] =
    await Promise.all([
      getPricingRules({ ruleType: "OCCUPANCY", limit: 100 }),
      getPricingRules({ ruleType: "DEMAND", limit: 100 }),
      getPricingRules({ ruleType: "LEAD_TIME", limit: 100 }),
      getVenueDemandSignals({ limit: 100 }),
      getVenues(),
    ]);

  const rules = [
    ...(occupancyRes.success ? occupancyRes.data.data : []),
    ...(demandRes.success ? demandRes.data.data : []),
    ...(leadTimeRes.success ? leadTimeRes.data.data : []),
  ].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));

  const signals = signalsRes.success ? signalsRes.data.data : [];

  const venues = venuesRes.success
    ? venuesRes.data
        .filter((v) => v.isActive)
        .map((v) => ({ id: v.id, name: v.name }))
    : [];

  const tabs = (
    <ListTabsList aria-label="Yield rules and demand signals">
      <ListTabsTrigger value="rules" count={rules.length}>
        Yield rules
      </ListTabsTrigger>
      <ListTabsTrigger value="signals" count={signals.length}>
        Demand signals
      </ListTabsTrigger>
    </ListTabsList>
  );

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      <PageHeader
        title="Yield pricing"
        help={<PageHelp id="pricing" />}
        description="Dynamic occupancy-, demand-, and lead-time-based pricing on top of your base rules."
      >
        <Link
          href="/pricing"
          className={`${LOOK_BUTTON} pointer-coarse:min-h-11`}
        >
          <ArrowLeftIcon className="size-4" aria-hidden />
          Pricing
        </Link>
        <Link
          href="/pricing/yield/new"
          className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}
        >
          New yield rule
        </Link>
      </PageHeader>

      <PriceSimulator venues={venues} />

      <RememberedTabs
        name="yield-pricing:tab"
        defaultValue="rules"
        values={["rules", "signals"]}
      >
        <TabsContent value="rules">
          <YieldRulesTable data={rules} tabs={tabs} />
        </TabsContent>

        <TabsContent value="signals">
          <DemandSignalsTable data={signals} venues={venues} tabs={tabs} />
        </TabsContent>
      </RememberedTabs>
    </div>
  );
}

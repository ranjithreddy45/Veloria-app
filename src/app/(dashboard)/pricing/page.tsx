import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, ReceiptTextIcon } from "lucide-react";

import { getPricingRules, getRatePlans } from "@/actions/pricing.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { TabsContent } from "@/components/ui/tabs";
import { ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { PricingRulesTable } from "./_components/pricing-rules-table";
import { RatePlansTable } from "./_components/rate-plans-table";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata: Metadata = { title: "Pricing" };

// ============================================================
// Pricing Dashboard Page
// ============================================================

export default async function PricingPage() {
  const [rulesResult, plansResult] = await Promise.all([
    getPricingRules(),
    getRatePlans(),
  ]);

  const rules = rulesResult.success ? rulesResult.data.data : [];
  const plans = plansResult.success ? plansResult.data.data : [];

  const tabs = (
    <ListTabsList aria-label="Pricing rules and rate plans">
      <ListTabsTrigger value="rules" count={rules.length}>
        Pricing rules
      </ListTabsTrigger>
      <ListTabsTrigger value="rate-plans" count={plans.length}>
        Rate plans
      </ListTabsTrigger>
    </ListTabsList>
  );

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      <PageHeader
        title="Pricing engine"
        help={<PageHelp id="pricing" />}
        description="Manage dynamic pricing rules and rate plans for your venues."
      >
        <Link
          href="/pricing/rate-plans"
          className={`${LOOK_BUTTON} pointer-coarse:min-h-11`}
        >
          <ReceiptTextIcon className="size-4 text-primary" aria-hidden />
          Rate plans
        </Link>
        <Link
          href="/pricing/new"
          className={`${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`}
        >
          <PlusIcon className="size-4" strokeWidth={2.4} aria-hidden />
          New rule
        </Link>
      </PageHeader>

      {/* Each tab's table is the list card; the tab strip sits at its top. */}
      <RememberedTabs
        name="pricing:tab"
        defaultValue="rules"
        values={["rules", "rate-plans"]}
      >
        <TabsContent value="rules">
          <PricingRulesTable data={rules} tabs={tabs} />
        </TabsContent>

        <TabsContent value="rate-plans">
          <RatePlansTable data={plans} tabs={tabs} />
        </TabsContent>
      </RememberedTabs>
    </div>
  );
}

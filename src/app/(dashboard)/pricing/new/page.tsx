import type { Metadata } from "next";
import { getVenues } from "@/actions/booking.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PricingRuleForm } from "../_components/pricing-rule-form";
import { LOOK_CARDS_INSIDE } from "@/app/(dashboard)/quotations/_components/look-cards";

export const metadata: Metadata = { title: "New Pricing Rule" };

// ============================================================
// Create Pricing Rule Page
// ============================================================

export default async function NewPricingRulePage() {
  const venuesResult = await getVenues();

  const venues = venuesResult.success
    ? venuesResult.data.map((v) => ({
        id: v.id,
        name: v.name,
        isActive: v.isActive,
      }))
    : [];

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      <PageHeader
        title="New pricing rule"
        description="Create a dynamic pricing rule for a venue."
      />
      <div className="mx-auto max-w-3xl">
        <PricingRuleForm venues={venues} />
      </div>
    </div>
  );
}

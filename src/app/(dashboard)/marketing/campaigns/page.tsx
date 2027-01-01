import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PlusIcon } from "lucide-react";

import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { getMarketingCampaigns } from "@/actions/marketing-campaign.actions";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";

import { MarketingCampaignTable } from "./_components/marketing-campaign-table";

export const metadata: Metadata = { title: "Marketing Campaigns" };

// ============================================================
// Marketing Campaigns List (spend ledger for CAC / ROAS)
// Gated marketing:read.
// ============================================================

export default async function MarketingCampaignsPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/sign-in");
  }
  if (!hasPermission(session.user.role as string, "marketing:read")) {
    redirect("/not-authorized");
  }

  const result = await getMarketingCampaigns();
  const campaigns = result.success ? result.data : [];

  const canManage = hasPermission(
    session.user.role as string,
    "marketing:manage"
  );

  const active = campaigns.filter((c) => c.isActive).length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${campaigns.length} campaigns · ${active} active`}
        title="Marketing campaigns"
        description="Track ad spend per channel/campaign so the attribution cockpit can compute CAC and ROAS. One campaign should own a given utm_campaign string."
      >
        {canManage && (
          <Link href="/marketing/campaigns/new" className={LOOK_BUTTON_MAIN}>
            <PlusIcon className="size-4" aria-hidden />
            New campaign
          </Link>
        )}
      </PageHeader>

      <MarketingCampaignTable data={campaigns} canManage={canManage} />
    </div>
  );
}

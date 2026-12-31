import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getCampaigns } from "@/actions/campaign.actions";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { CampaignBoard } from "./_components/campaign-board";

export const metadata: Metadata = { title: "Campaigns" };

const ACTIVE_STATUSES = new Set(["DRAFT", "SCHEDULED", "SENDING"]);

// ============================================================
// Campaigns List Page
// ============================================================

export default async function CampaignsPage() {
  const result = await getCampaigns();

  const campaigns = result.success ? result.data : [];

  const total = campaigns.length;
  const active = campaigns.filter((c) => ACTIVE_STATUSES.has(c.status)).length;
  const eyebrow = `${total} ${
    total === 1 ? "campaign" : "campaigns"
  } · ${active} active`;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={eyebrow}
        title="Campaigns"
        help={<PageHelp id="campaigns" />}
        description="Create and manage automated email marketing campaigns."
      >
        <Link href="/campaigns/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New campaign
        </Link>
      </PageHeader>
      <CampaignBoard data={campaigns} />
    </div>
  );
}

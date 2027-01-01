import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { getReferrals, getReferralStats } from "@/actions/referral.actions";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { ReferralStats } from "./_components/referral-stats";
import { ReferralTable } from "./_components/referral-table";

export const metadata: Metadata = {
  title: "Referrals",
};

// ============================================================
// Referrals List Page
// ============================================================

export default async function ReferralsPage() {
  const [referralsResult, statsResult] = await Promise.all([
    getReferrals(),
    getReferralStats(),
  ]);

  const referrals = referralsResult.success ? referralsResult.data : [];
  const stats = statsResult.success
    ? statsResult.data
    : {
        total: 0,
        pending: 0,
        contacted: 0,
        converted: 0,
        expired: 0,
        conversionRate: 0,
      };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${stats.total} ${stats.total === 1 ? "referral" : "referrals"}`}
        title="Referrals"
        help={<PageHelp id="referrals" />}
        description="Track client referrals and reward loyal customers."
      >
        <Link href="/referrals/new" className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          New referral
        </Link>
      </PageHeader>

      {/* Stats Cards */}
      <ReferralStats stats={stats} />

      {/* Referrals Table */}
      <ReferralTable data={referrals} />
    </div>
  );
}

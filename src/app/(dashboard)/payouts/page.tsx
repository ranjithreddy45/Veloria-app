import Link from "next/link";
import { PlusIcon, WalletIcon, HandCoinsIcon } from "lucide-react";

import { getPayouts, getPayoutStats } from "@/actions/payout.actions";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { RunBanner } from "@/app/(dashboard)/finance/_components/run-banner";
import { Button } from "@/components/ui/button";
import { PayoutsView } from "./_components/payouts-view";
import { formatINR } from "@/lib/utils";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata = {
  title: "Payouts",
};

export default async function PayoutsPage() {
  const [payoutsResult, statsResult] = await Promise.all([
    getPayouts(),
    getPayoutStats(),
  ]);

  const payouts = payoutsResult.success ? payoutsResult.data ?? [] : [];
  const stats = statsResult.success
    ? statsResult.data
    : {
        totalPending: 0,
        pendingCount: 0,
        totalApproved: 0,
        approvedCount: 0,
        totalPaid: 0,
        paidCount: 0,
      };

  const totalPending = stats?.totalPending ?? 0;
  const totalApproved = stats?.totalApproved ?? 0;
  const totalPaid = stats?.totalPaid ?? 0;
  const pendingCount = stats?.pendingCount ?? 0;
  const approvedCount = stats?.approvedCount ?? 0;
  const paidCount = stats?.paidCount ?? 0;

  const totalAmount = totalPending + totalApproved + totalPaid;
  const totalCount = pendingCount + approvedCount + paidCount;

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        title="Payouts"
        help={<PageHelp id="payouts" />}
        description="Review payments to vendors, venue owners and commission recipients."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/payouts/vendor-payments">
                <HandCoinsIcon className="size-4" />
                Vendor payments
              </Link>
            </Button>
            <Button asChild>
              <Link href="/payouts/new">
                <PlusIcon className="size-4" />
                Create payout
              </Link>
            </Button>
          </>
        }
      />

      {/* The register's one line (the owner's design): how many, and how much in all. */}
      <RunBanner
        icon={<WalletIcon />}
        title={`Payout register · ${totalCount.toLocaleString("en-IN")} payout${totalCount === 1 ? "" : "s"}`}
        sub="Vendor payments, owner payouts and commissions, whatever their status."
        figure={<span className="numeric">{formatINR(totalAmount)}</span>}
        figureLabel="Total payouts"
      />

      <MetricStrip>
        <StatTile
          label="Pending"
          value={<span className="numeric">{formatINR(totalPending)}</span>}
          sub={`${pendingCount} payout${pendingCount === 1 ? "" : "s"}`}
        />
        <StatTile
          label="Approved"
          value={<span className="numeric">{formatINR(totalApproved)}</span>}
          sub={`${approvedCount} payout${approvedCount === 1 ? "" : "s"}`}
        />
        <StatTile
          label="Paid"
          value={<span className="numeric">{formatINR(totalPaid)}</span>}
          sub={`${paidCount} payout${paidCount === 1 ? "" : "s"}`}
        />
      </MetricStrip>

      <PayoutsView data={payouts} />
    </div>
  );
}

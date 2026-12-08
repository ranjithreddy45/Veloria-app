"use client";

import { WalletIcon, TargetIcon, SparklesIcon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MyWalletSummary } from "@/actions/incentive-calc.actions";

export function TargetIncentiveWalletCard({
  wallet,
}: {
  wallet: MyWalletSummary | null;
}) {
  if (!wallet) return null;

  const remaining = Math.max(0, wallet.monthlyTarget - wallet.achievedRevenue);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-sm font-medium">
            Monthly Target Progress ({wallet.period})
          </CardTitle>
          <TargetIcon className="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-bold">
              ₹{wallet.achievedRevenue.toLocaleString("en-IN")}
            </span>
            <span className="text-xs text-muted-foreground">
              of ₹{wallet.monthlyTarget.toLocaleString("en-IN")} ({wallet.progressPct}%)
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all"
              style={{ width: `${wallet.progressPct}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {remaining > 0
              ? `₹${remaining.toLocaleString("en-IN")} remaining to hit 100% target · ${wallet.confirmedBookings} confirmed booking(s)`
              : `Target achieved! ${wallet.confirmedBookings} confirmed booking(s) this month.`}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-sm font-medium">
            My Incentive Wallet
          </CardTitle>
          <WalletIcon className="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex items-baseline gap-3">
            <span className="text-2xl font-bold text-emerald-600">
              ₹{wallet.awardedIncentive.toLocaleString("en-IN")}
            </span>
            <span className="text-xs text-muted-foreground">Awarded</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-amber-600">
            <SparklesIcon className="size-3.5" />
            <span>
              ₹{wallet.pendingIncentive.toLocaleString("en-IN")} pending approval
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

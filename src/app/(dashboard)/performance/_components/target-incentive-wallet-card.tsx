"use client";

import { WalletIcon, SparklesIcon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TargetBoard } from "@/components/crm/target-board";
import type { MyWalletSummary } from "@/actions/incentive-calc.actions";
import type { TargetBoard as Board } from "@/lib/crm/sales-targets.server";

/** The month's target as set on the Leads page (the team's for a manager), and the viewer's incentives. */
export function TargetIncentiveWalletCard({
  wallet,
  board,
}: {
  wallet: MyWalletSummary | null;
  board: Board | null;
}) {
  if (!wallet && !board) return null;

  return (
    <div className="space-y-4">
      {board && <TargetBoard board={board} />}
      {wallet && (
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
      )}
    </div>
  );
}

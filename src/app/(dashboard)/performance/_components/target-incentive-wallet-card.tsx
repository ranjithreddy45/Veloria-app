"use client";

import { WalletIcon, SparklesIcon } from "lucide-react";
import { BigFigure } from "@/components/ui/bar-rows";
import { SectionCard } from "@/components/ui/list-card";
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
      <SectionCard title="My incentive wallet" icon={<WalletIcon className="text-muted-foreground" />}>
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <BigFigure
            value={`₹${wallet.awardedIncentive.toLocaleString("en-IN")}`}
            caption="Awarded"
          />
          <p className="flex items-center gap-1.5 text-[13px] text-[#88510e] dark:text-[#f0c987]">
            <SparklesIcon className="size-3.5" aria-hidden />
            <span>₹{wallet.pendingIncentive.toLocaleString("en-IN")} pending approval</span>
          </p>
        </div>
      </SectionCard>
      )}
    </div>
  );
}

// ============================================================
// The pale green line at the top of the payment pages (owner's design,
// 1 Jan 2027: Payment runs, Approve payments, Payouts): an icon, one bold
// line, one soft line, and the total on the right. Server-safe.
// ============================================================

import type React from "react";
import { IconTile } from "@/components/ui/list-card";

export function RunBanner({
  icon,
  title,
  sub,
  figure,
  figureLabel,
}: {
  icon: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  /** The total on the right, already formatted. */
  figure?: React.ReactNode;
  /** Said to screen readers before the figure, and shown under it on a phone. */
  figureLabel?: string;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-[11px] gap-y-2 rounded-[13px] border border-[#cfe5dc] bg-[#e9f4ef] px-[15px] py-4 sm:rounded-[15px] sm:px-[22px] dark:border-[#249a77]/30 dark:bg-[#249a77]/10">
      <IconTile tone="teal" className="bg-white/70 dark:bg-[#249a77]/20">
        {icon}
      </IconTile>
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-[13.7px] font-[650] leading-snug tracking-[-0.012em] text-[#1d3f34] dark:text-foreground">{title}</p>
        {sub != null && <p className="mt-0.5 text-[12px] leading-snug text-[#4c6b60] dark:text-muted-foreground">{sub}</p>}
      </div>
      {figure != null && (
        <p className="shrink-0 text-right">
          {figureLabel && <span className="sr-only">{figureLabel}: </span>}
          <span className="text-[21px] font-[680] leading-none tracking-[-0.035em] tabular-nums text-[#1d3f34] dark:text-foreground">{figure}</span>
        </p>
      )}
    </div>
  );
}

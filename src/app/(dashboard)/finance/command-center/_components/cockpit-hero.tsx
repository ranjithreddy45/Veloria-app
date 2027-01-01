// ============================================================
// CockpitHero: the page's one big number on the wine card (owner's design,
// 1 Jan 2027). Cash position, what it is read from, a small profitability
// ring (revenue share of revenue + expense) and the way to the forecast.
// Pure presentation; numbers are pre-derived server-side. The three
// month-to-date figures sit in the strip above (cockpit-stats.tsx).
// ============================================================

import Link from "next/link";
import { ArrowRight, Landmark } from "lucide-react";
import { Donut } from "@/components/ui/donut";
import { formatINR } from "@/lib/utils";
import { LOOK_HERO, LOOK_HERO_EYEBROW, LOOK_HERO_FIGURE } from "@/lib/ui/workspace-look";

interface CockpitHeroProps {
  fy: string;
  cashPosition: number | null;
  mtdRevenue: number;
  mtdExpense: number;
  mtdNet: number;
  className?: string;
}

export function CockpitHero({ fy, cashPosition, mtdRevenue, mtdExpense, mtdNet, className }: CockpitHeroProps) {
  const denom = mtdRevenue + mtdExpense;
  const revShare = denom > 0 ? Math.round((mtdRevenue / denom) * 100) : 0;
  const profitable = mtdNet >= 0;

  return (
    <div className={`${LOOK_HERO} ${className ?? ""}`}>
      <div>
        <div className="flex items-start justify-between gap-3">
          <p className={LOOK_HERO_EYEBROW}>Cash position · all bank accounts</p>
          <Landmark aria-hidden className="size-5 shrink-0 text-[#f5d5ab]" />
        </div>
        {/* A crore-scale balance is long: the figure steps down on a phone and
            may break as the last resort, so it is never clipped. */}
        {cashPosition == null ? (
          <p className="mt-3 text-[17px] font-[640] leading-snug tracking-[-0.02em]">MD and Finance only</p>
        ) : (
          <p className={`${LOOK_HERO_FIGURE} mt-2 break-words tabular-nums`}>{formatINR(cashPosition)}</p>
        )}
        <p className="mt-2 text-[12.5px] text-white/75">
          {cashPosition == null ? "The bank balance is shown to the MD and Finance" : "Live balance from posted ledger movements"}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          <Donut
            value={revShare}
            size={64}
            thickness={7}
            colorClass={profitable ? "text-emerald-300" : "text-rose-300"}
            trackClass="stroke-white/15"
            label={`${revShare}%`}
            ariaLabel={`Revenue is ${revShare}% of this month's gross flow`}
            className="shrink-0"
          />
          <p className="min-w-0 text-[12.5px] leading-snug text-white/75">
            Revenue share of this month&apos;s gross flow · FY {fy}
          </p>
        </div>
        <Link
          href="/finance/cash-flow"
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-[10px] border border-white/25 bg-white/10 px-[15px] text-[13px] font-[600] text-white outline-none transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/70"
        >
          Forecast
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
    </div>
  );
}

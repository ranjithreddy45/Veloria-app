"use client";

// ============================================================
// The four cards above the leads: total, hot or qualified, won, and what the
// open leads are worth, for every lead the filters match, whichever quick
// filter tab is open (counted on the server with the list itself). Pressing a
// card shows those leads and keeps the rest of the address.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, Flame, IndianRupee, Trophy, UsersRound, type LucideIcon } from "lucide-react";

import { cn, formatINR } from "@/lib/utils";
import { QUEUE_RULES } from "@/lib/crm/lead-queue";
import { OPEN_STATUSES } from "@/lib/crm/sales-dashboard";
import type { QueueLayout } from "@/lib/crm/lead-queue-params";
import type { LeadQueueStats } from "@/lib/crm/lead-queue.server";
import { useQueueNav } from "./queue/use-queue-nav";
import "./queue/lead-views.css";

/** Short Indian form: ₹12.3 Cr / ₹45.6 L. */
export function compactINR(n: number): string {
  const abs = Math.abs(n);
  const fmt = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 1 });
  if (abs >= 1e7) return `₹${fmt(n / 1e7)} Cr`;
  if (abs >= 1e5) return `₹${fmt(n / 1e5)} L`;
  return formatINR(n);
}

const num = (n: number) => n.toLocaleString("en-IN");

/** A smooth line over the last twelve steps. All zero draws a flat line at the bottom. */
function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const id = React.useId();
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const at = (i: number) => [(i * 106) / (values.length - 1), 39 - (34 * values[i]) / max] as const;
  const r = (n: number) => n.toFixed(1);
  let path = `M${at(0).map(r).join(",")}`;
  for (let i = 1; i < values.length; i++) {
    const [a, b] = at(i - 1);
    const [x, y] = at(i);
    const before = at(Math.max(i - 2, 0));
    const after = at(Math.min(i + 1, values.length - 1));
    path += ` C${r(a + (x - before[0]) / 6)},${r(b + (y - before[1]) / 6)} ${r(x - (after[0] - a) / 6)},${r(y - (after[1] - b) / 6)} ${r(x)},${r(y)}`;
  }
  return (
    <svg
      viewBox="0 0 108 46"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn("pointer-events-none absolute right-[6.5%] top-[39%] -z-10 h-[31%] w-[36%] overflow-visible @min-[720px]/stats:top-[37%] @min-[720px]/stats:h-[34%] @min-[720px]/stats:w-[min(42%,123px)]", className)}
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id})`} d={`${path} L106,46 L0,46 Z`} />
      <path d={path} fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  iconClass,
  trend,
  trendClass,
  says,
  set,
  palace,
}: {
  label: string;
  value: string;
  sub: string;
  icon: LucideIcon;
  iconClass?: string;
  trend?: number[];
  trendClass?: string;
  /** What the card counts and what its chart shows, for the tooltip and screen readers. */
  says: string;
  set: Record<string, string | null>;
  palace?: boolean;
}) {
  const pathname = usePathname();
  const { sp, go } = useQueueNav();
  const params = new URLSearchParams(sp);
  params.delete("page");
  for (const [k, v] of Object.entries(set)) {
    if (v === null) params.delete(k);
    else params.set(k, v);
  }
  const query = params.toString();
  return (
    <Link
      href={query ? `${pathname}?${query}` : pathname}
      prefetch={false}
      scroll={false}
      onClick={(e) => {
        // Through the page's own address keeper, so two quick taps both count. A new tab stays a plain link.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        go(set);
      }}
      title={says}
      aria-label={`${label}: ${value}, ${sub}. ${says}`}
      className={cn(
        "relative isolate flex min-h-[95px] min-w-0 flex-col items-start overflow-hidden rounded-[13px] px-3.5 py-3 text-foreground transition-[box-shadow,translate] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-safe:hover:-translate-y-0.5",
        "@min-[720px]/stats:rounded-2xl @min-[720px]/stats:p-[15px] @min-[1000px]/stats:px-[19px] @min-[1000px]/stats:py-[17px]",
        palace
          ? "leads-palace-card text-white"
          : "border border-border bg-card shadow-[0_1px_3px_rgba(50,37,30,0.05)] hover:shadow-[0_4px_9px_rgba(50,37,30,0.07)]",
      )}
    >
      <span className={cn("flex items-center gap-[7px] whitespace-nowrap text-[12px] font-semibold @min-[940px]/stats:text-[13px]", palace ? "text-[#ffe7be]" : "text-muted-foreground")}>
        <Icon className={cn("size-4 shrink-0", iconClass)} strokeWidth={2} aria-hidden />
        {label}
      </span>
      <strong className="mb-px mt-[3px] whitespace-nowrap text-[25px] font-[665] leading-[1.18] tracking-[-0.05em] @min-[720px]/stats:mb-1 @min-[720px]/stats:mt-2.5 @min-[720px]/stats:text-[27px] @min-[940px]/stats:mb-2 @min-[940px]/stats:text-[31px]">
        {value}
      </strong>
      <span className={cn("flex max-w-full items-center gap-1 text-[11.5px] font-medium leading-snug @min-[940px]/stats:text-[12px]", palace ? "text-[#ffe7be]" : "text-muted-foreground")}>
        <span className="truncate">{sub}</span>
        {palace && <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />}
      </span>
      {trend && <Sparkline values={trend} className={trendClass} />}
    </Link>
  );
}

const CHART = "The chart shows the last 36 days in 3-day steps";

/** Counts for the leads the filters match, across all pages. A quick filter tab does not change them. */
export function LeadsStatStrip({ stats, layout, dates, onlySome }: { stats: LeadQueueStats; /** The view that is open. */ layout: QueueLayout; dates?: "came" | "closed"; /** A filter leaves lost leads out, so a win rate would always read 100%. */ onlySome?: boolean }) {
  const { sp } = useQueueNav();
  // Win rate = won / closed. Open leads must not dilute it, and with no closed
  // leads there is no rate to show yet.
  const closed = stats.won + stats.lost;
  const winRate = closed > 0 && !onlySome ? Math.round((stats.won / closed) * 100) : null;

  // The Agenda shows one day, never all the leads a card counted, so a card leaves it for the list.
  const all = { show: null, ...(layout === "agenda" && { layout: "list", day: null, from: null }) };

  // A card opens the leads it counted. Where the filters in use leave it at 0,
  // they are dropped, so Won is still one tap from Hot.
  const openStatuses: readonly string[] = OPEN_STATUSES;
  const picked = (sp.get("status") ?? "").split(",").filter((s) => openStatuses.includes(s));
  const openOnly = (picked.length > 0 && stats.open > 0 ? picked : openStatuses).join(",");

  return (
    <div className="@container/stats">
      <div className="grid grid-cols-2 gap-[9px] @min-[720px]/stats:grid-cols-[1fr_1fr_1fr_1.18fr] @min-[720px]/stats:gap-3 @min-[1000px]/stats:gap-[15px]">
        <StatCard
          label="Total leads"
          value={num(stats.total)}
          sub={`${num(stats.newThisWeek)} new in 7 days`}
          icon={UsersRound}
          iconClass="text-[#15574a] dark:text-[#7fdac1]"
          trend={stats.trends.created}
          trendClass="text-[#18896f] dark:text-[#4fc7a8]"
          says={`${CHART}: leads that came in`}
          set={{ ...all, ...(stats.total === 0 && { status: null }) }}
        />
        <StatCard
          label="Hot & qualified"
          value={num(stats.hot)}
          sub={`${num(stats.hotDueToday)} due today`}
          icon={Flame}
          iconClass="fill-[#eb7539]/20 text-[#d55a32] dark:text-[#ff9a73]"
          trend={stats.trends.hot}
          trendClass="text-[#ea7747]"
          says={`Open leads that score ${QUEUE_RULES.hotScore} or more, or are qualified. ${CHART}: when these leads came in`}
          set={{ ...all, show: "hot", ...(stats.hot === 0 && { status: null }) }}
        />
        <StatCard
          label="Won"
          value={num(stats.won)}
          sub={dates === "closed" ? "Closed in these dates" : dates === "came" ? "Of these leads" : winRate !== null ? `${winRate}% win rate` : closed > 0 || onlySome ? "In this list" : "No closed leads yet"}
          icon={Trophy}
          iconClass="text-[#a36e23] dark:text-[#f1c37f]"
          trend={stats.trends.won}
          trendClass="text-[#ac8032] dark:text-[#d9ab5c]"
          says={`${winRate !== null && !dates ? "Win rate is won out of all closed leads. " : ""}${CHART}: leads that closed`}
          set={{ ...all, status: "WON" }}
        />
        <StatCard
          label="Pipeline value"
          value={compactINR(stats.pipelineValue)}
          sub={`${num(stats.open)} open ${stats.open === 1 ? "lead" : "leads"}`}
          icon={IndianRupee}
          says={`${formatINR(stats.pipelineValue)}: the estimated value of every open lead, without Won and Lost`}
          set={{ ...all, status: openOnly }}
          palace
        />
      </div>
    </div>
  );
}

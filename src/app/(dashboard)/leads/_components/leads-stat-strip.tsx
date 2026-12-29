"use client";

// ============================================================
// LeadsStatStrip — colorful KPI strip for the Leads list: total, hot or
// qualified, won, and open pipeline value for every lead the filters match
// (counted on the server with the list itself). Visual-only.
//
// Compact by design: the four full-size StatTiles stood ~125px tall, which with
// the header, filters and tabs pushed the first lead row below the fold on a
// laptop. Same four numbers, same meanings, same tinted chips and hover edge —
// one ~56px band instead. Built locally (not a StatTile variant) so no other
// page's KPI tiles change.
// ============================================================

import * as React from "react";
import { LayersIcon, FlameIcon, TrophyIcon, BanknoteIcon } from "lucide-react";

import { IconChip } from "@/components/ui/icon-chip";
import { Donut } from "@/components/ui/donut";
import { HOVER_EDGE, RING_TEXT, type Hue } from "@/lib/ui/hues";
import { cn, formatINR } from "@/lib/utils";
import { QUEUE_RULES } from "@/lib/crm/lead-queue";
import type { LeadQueueStats } from "@/lib/crm/lead-queue.server";

/** Short Indian form for a narrow phone tile: ₹12.3 Cr / ₹45.6 L. */
export function compactINR(n: number): string {
  const abs = Math.abs(n);
  const fmt = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 1 });
  if (abs >= 1e7) return `₹${fmt(n / 1e7)} Cr`;
  if (abs >= 1e5) return `₹${fmt(n / 1e5)} L`;
  return formatINR(n);
}

function CompactStat({
  label,
  value,
  compactValue,
  sub,
  hue,
  icon,
  pct,
}: {
  label: string;
  value: string;
  /** Shorter form shown on a phone tile (full figure still read out / on hover). */
  compactValue?: string;
  sub: string;
  hue: Hue;
  icon: React.ReactElement;
  /** Optional 0–100 ring, drawn small at the right (the Won tile's win rate). */
  pct?: number;
}) {
  return (
    <div
      className={cn(
        "group relative flex min-w-0 items-center gap-2.5 overflow-hidden surface-glass rounded-2xl border border-border px-3 py-2 transition-[box-shadow,border-color] duration-200 hover:shadow-card-hover",
        HOVER_EDGE[hue]
      )}
    >
      {/* With a ring, the ring stands in for the icon chip on a phone tile
          (room for one round mark, not two). */}
      <span className={cn("shrink-0", typeof pct === "number" && "hidden sm:inline-flex")}>
        <IconChip icon={icon} hue={hue} size="sm" tone="soft" />
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="break-words text-meta font-semibold uppercase leading-snug tracking-[0.06em] text-muted-foreground">
          {label}
        </p>
        {/* The value never truncates (a clipped figure is a wrong figure): on a
            narrow phone tile it wraps instead, and the sub-line drops to its
            own line. From `sm` up the sub-line is the one that gives way
            (truncated, full text as tooltip). */}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          {/* Never split a figure across lines: on a phone a long amount
              shows in short form (₹12.3 Cr), the exact figure on hover and
              for screen readers. */}
          <span
            className="whitespace-nowrap text-lede font-bold tabular-nums leading-tight tracking-[-0.03em] text-foreground sm:text-title"
            title={compactValue ? value : undefined}
          >
            {compactValue ? (
              <>
                <span className="sm:hidden" aria-hidden>{compactValue}</span>
                <span className="sr-only sm:not-sr-only">{value}</span>
              </>
            ) : (
              value
            )}
          </span>
          <span className="min-w-0 max-w-full text-meta leading-snug text-muted-foreground sm:truncate" title={sub}>
            {sub}
          </span>
        </div>
      </div>
      {/* Win-rate ring with its % in the middle (a bare ring read as an empty
          circle). Shown on every screen; on a phone it replaces the icon chip. */}
      {typeof pct === "number" && (
        <Donut
          value={pct}
          size={38}
          thickness={3.5}
          colorClass={RING_TEXT[hue]}
          ariaLabel={`${pct}% ${label}`}
          className="order-first sm:order-none"
        />
      )}
    </div>
  );
}

/** Counts for exactly the leads the list shows, across all its pages. */
export function LeadsStatStrip({ stats, dates, onlySome }: { stats: LeadQueueStats; dates?: "came" | "closed"; /** A filter leaves lost leads out, so a win rate would always read 100%. */ onlySome?: boolean }) {
  // Win rate = won / closed. Open leads must not dilute it, and with no closed
  // leads there is no rate to show yet.
  const closed = stats.won + stats.lost;
  const winRate = closed > 0 && !onlySome ? Math.round((stats.won / closed) * 100) : null;

  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <CompactStat
        label="Total leads"
        value={stats.total.toLocaleString("en-IN")}
        hue="indigo"
        icon={<LayersIcon className="size-4" />}
        sub="In the pipeline"
      />
      <CompactStat
        label="Hot & qualified"
        value={stats.hot.toLocaleString("en-IN")}
        hue="amber"
        icon={<FlameIcon className="size-4" />}
        sub={`Open, score ≥ ${QUEUE_RULES.hotScore} or qualified`}
      />
      <CompactStat
        label="Won"
        value={stats.won.toLocaleString("en-IN")}
        hue="emerald"
        icon={<TrophyIcon className="size-4" />}
        pct={winRate ?? undefined}
        sub={dates === "closed" ? "Closed in these dates" : dates === "came" ? "Of these leads" : winRate !== null ? `${winRate}% win rate` : closed > 0 ? "In this list" : "No closed leads yet"}
      />
      <CompactStat
        label="Pipeline value"
        value={formatINR(stats.pipelineValue)}
        compactValue={compactINR(stats.pipelineValue)}
        hue="gold"
        icon={<BanknoteIcon className="size-4" />}
        sub="Open (excl. won/lost)"
      />
    </div>
  );
}

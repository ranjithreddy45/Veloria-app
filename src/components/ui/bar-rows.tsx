// ============================================================
// BarRows and MicroBars: the two small charts of the owner's design
// (1 Jan 2027) that are drawn with plain boxes, no chart library.
// ------------------------------------------------------------
//   BarRows     a label, a track with a filled bar, the number. One row per
//               thing being compared ("Open leads by team", "Booking funnel").
//               A row with `href` is a link.
//   MicroBars   a row of small columns under one big figure; the chosen one
//               is wine, the rest pale rose.
//
// Widths are the values' share of the largest value (or of `max`). Nothing is
// estimated here: pass real numbers. No "use client": works in a server page.
// ============================================================

import * as React from "react";
import Link from "next/link";

import { cn } from "@/lib/utils";

// The design's three bar colours, in its order: wine, rose on every second
// row, teal on every third.
const FILL = {
  wine: "bg-[#853453] dark:bg-[#c0587f]",
  rose: "bg-[#bf718c] dark:bg-[#d690aa]",
  teal: "bg-[#4e9083] dark:bg-[#62b3a2]",
} as const;
const fillAt = (i: number) => ((i + 1) % 3 === 0 ? FILL.teal : (i + 1) % 2 === 0 ? FILL.rose : FILL.wine);

export interface BarRowSpec {
  key: string;
  label: React.ReactNode;
  /** The number the bar is drawn from. */
  value: number;
  /** What is written at the row's end. Defaults to the value, with Indian digit grouping. */
  display?: React.ReactNode;
  /** Makes the row a link. */
  href?: string;
  /** A tooltip for the row. */
  title?: string;
}

export function BarRows({
  rows,
  max,
  label,
  className,
}: {
  rows: BarRowSpec[];
  /** The value a full bar stands for. Defaults to the largest value in `rows`. */
  max?: number;
  /** What the bars compare, for screen readers. */
  label?: string;
  className?: string;
}) {
  const top = Math.max(max ?? 0, ...rows.map((r) => r.value), 0);
  return (
    <ul data-slot="bar-rows" aria-label={label} className={cn("grid min-w-0 gap-3", className)}>
      {rows.map((r, i) => {
        const pct = top > 0 ? Math.max(0, Math.min(100, (r.value / top) * 100)) : 0;
        const inner = (
          <>
            <span className="min-w-0 flex-[0_0_32%] truncate font-[570] text-foreground sm:flex-[0_0_28%]">{r.label}</span>
            <span aria-hidden className="h-[15px] min-w-0 flex-1 overflow-hidden rounded-[6px] bg-[#f6f4f2] dark:bg-muted">
              <span className={cn("block h-full rounded-[6px]", fillAt(i))} style={{ width: `${pct}%` }} />
            </span>
            <b className="min-w-[14%] shrink-0 text-right font-[650] tabular-nums text-foreground">
              {r.display ?? r.value.toLocaleString("en-IN")}
            </b>
          </>
        );
        const row = "flex min-h-8 w-full min-w-0 items-center gap-3 rounded-[7px] text-left text-[13px]";
        return (
          <li key={r.key} title={r.title} className="min-w-0">
            {r.href !== undefined ? (
              <Link
                href={r.href}
                className={cn(
                  row,
                  "-mx-1.5 px-1.5 outline-none transition-colors hover:bg-[color:var(--look-hover,transparent)] focus-visible:ring-2 focus-visible:ring-ring/60 max-sm:min-h-10",
                )}
                style={{ width: "calc(100% + 12px)" }}
              >
                {inner}
              </Link>
            ) : (
              <div className={row}>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function MicroBars({
  values,
  active = 0,
  className,
}: {
  /** One column per value, in order. */
  values: { key: string; label: string; value: number }[];
  /** The index of the wine column. */
  active?: number;
  className?: string;
}) {
  const top = Math.max(...values.map((v) => v.value), 0);
  return (
    <div
      data-slot="micro-bars"
      role="img"
      aria-label={values.map((v) => `${v.label} ${v.value.toLocaleString("en-IN")}`).join(", ")}
      className={cn("flex h-20 items-end gap-[7px]", className)}
    >
      {values.map((v, i) => (
        <span
          key={v.key}
          title={`${v.label}: ${v.value.toLocaleString("en-IN")}`}
          className={cn(
            "min-h-[3px] flex-1 rounded-t-[5px]",
            i === active ? "bg-[#862e55] dark:bg-[#c0587f]" : "bg-[#f3dfe7] dark:bg-[#c0587f]/25",
          )}
          style={{ height: `${top > 0 ? Math.max(4, (v.value / top) * 100) : 4}%` }}
        />
      ))}
    </div>
  );
}

/** The big wine figure of a figure card (30px serif), with one quiet line under it. */
export function BigFigure({ value, caption, className }: { value: React.ReactNode; caption?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="font-serif text-[30px] font-[550] leading-[1.25] tracking-[-0.04em] text-primary tabular-nums">{value}</p>
      {caption != null && <p className="text-[13px] leading-[1.6] text-muted-foreground">{caption}</p>}
    </div>
  );
}

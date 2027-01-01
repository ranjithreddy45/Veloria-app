// ============================================================
// MetricStrip: several metrics joined into ONE card.
// ------------------------------------------------------------
// The owner's design (1 Jan 2027) shows a page's headline numbers in one of
// two ways:
//
//   a row of tiles    four separate cards (Invoices, Payments). Use a grid of
//                     <StatTile>s.
//   a joined strip    one card, the numbers side by side with a hairline
//                     between them (Leads, Finance today). Use this.
//
// Put the same <StatTile>s inside it; each one loses its own box and becomes
// a cell. A tile with `href`, or a tile wrapped in a <Link> or a <button>,
// still opens what it opened before, and gets the small arrow.
//
//   <MetricStrip>
//     <StatTile label="Billed" value="₹1.56 Cr" sub="All confirmed events" href="/invoices" />
//     <StatTile label="Received" value="₹54.38L" sub="View receipts" href="/payments" />
//   </MetricStrip>
//
// On a phone the cells go two per row. Up to five cells sit on one row from a
// tablet up; with more, pass `className="sm:grid-flow-row sm:grid-cols-3"` (or
// use tiles). The hairlines follow whatever columns you set: each cell draws
// one on its right and the strip clips the one that lands on its own edge, so
// a page never needs an nth-child rule for them.
//
// The cell look is CSS on `[data-slot="metric-strip"]` in src/app/globals.css
// ("Interactive design"), so this only works inside the staff app's content
// area. No "use client": it works in a server page and a client component.
// ============================================================

import * as React from "react";

import { cn } from "@/lib/utils";

export function MetricStrip({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="metric-strip"
      className={cn(
        // One card. Phone: two columns, 16px between the rows. From sm: one
        // row of equal cells.
        "grid min-w-0 grid-cols-2 gap-y-4 rounded-[13px] border border-border bg-card py-[15px] shadow-[0_3px_5px_-3px_#4e35430b,0_1px_2px_#30212d04] sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none sm:rounded-[15px] sm:py-[18px]",
        // The hairline between the cells is drawn in globals.css, beside the
        // rule that takes each tile's own box away.
        "[&>*]:min-w-0",
        className,
      )}
      {...props}
    />
  );
}

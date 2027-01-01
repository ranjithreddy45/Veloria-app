import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

// ============================================================
// Pieces shared by the report tabs
// ------------------------------------------------------------
// A figure inside a report card is a quiet label over a bold number in ink,
// in a hairline box: the same look on every tab, in light and in dark. A tone
// only marks a number that is good, still waiting, or owed.
// ============================================================

export type ReportTone = "good" | "wait" | "owed";

/** Words in a tone, readable on a white card and on a dark one (4.5:1 or more). */
export const REPORT_TONE_TEXT: Record<ReportTone, string> = {
  good: "text-[#166650] dark:text-[#8fdcc3]",
  wait: "text-[#88510e] dark:text-[#f0c987]",
  owed: "text-[#a92c3d] dark:text-[#f5a9b4]",
};

export function ReportFigure({
  label,
  value,
  sub,
  tone,
  icon,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: ReportTone;
  /** A small icon at the right of the box (decoration only). */
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-start justify-between gap-3 rounded-[10px] border border-[color:var(--look-rule,var(--border))] px-3.5 py-3",
        className,
      )}
    >
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-muted-foreground">{label}</p>
        <p
          className={cn(
            "mt-1 text-[19px] font-[700] leading-tight tracking-[-0.03em] tabular-nums",
            tone ? REPORT_TONE_TEXT[tone] : "text-foreground",
          )}
        >
          {value}
        </p>
        {sub ? <p className="mt-0.5 text-[12px] text-muted-foreground">{sub}</p> : null}
      </div>
      {icon ? (
        <span aria-hidden className="mt-0.5 shrink-0 text-muted-foreground [&>svg]:size-4">
          {icon}
        </span>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------
// A status in a report table: the shared pastel badge with a dot.
// ------------------------------------------------------------
type BadgeTone = "teal" | "purple" | "blue" | "gold" | "pink" | "red" | "grey";

const STATUS_TONE: Record<string, BadgeTone> = {
  // invoices
  PAID: "teal",
  PARTIALLY_PAID: "gold",
  SENT: "blue",
  OVERDUE: "red",
  DRAFT: "grey",
  // bookings
  CONFIRMED: "teal",
  HOLD: "gold",
  TENTATIVE: "blue",
  IN_PROGRESS: "purple",
  COMPLETED: "grey",
  CANCELLED: "grey",
};

/** "PARTIALLY_PAID" -> "Partially paid" */
export function statusWords(status: string): string {
  const words = status.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function ReportStatus({ status }: { status: string }) {
  return (
    <Badge variant={STATUS_TONE[status] ?? "grey"} dot>
      {statusWords(status)}
    </Badge>
  );
}

// ------------------------------------------------------------
// Chart colours
// ------------------------------------------------------------
// The report data carries a bright colour for each slice (it is set where the
// numbers are worked out). On the page each one is drawn in the matching
// colour of the staff design, so a chart reads as part of the page. A colour
// that is not in this list (a pipeline stage's own colour) is kept as it is.
const DESIGN_FILL: Record<string, string> = {
  "hsl(262,83%,58%)": "#853453", // violet -> wine
  "hsl(221,83%,53%)": "#528ac8", // blue
  "hsl(217,91%,60%)": "#528ac8", // blue
  "hsl(199,89%,48%)": "#6aa3d6", // sky
  "hsl(142,71%,45%)": "#4e9083", // green
  "hsl(172,66%,50%)": "#249a77", // teal
  "hsl(25,95%,53%)": "#d99225", // orange
  "hsl(47,100%,50%)": "#c9954b", // yellow
  "hsl(45,93%,47%)": "#c9954b", // yellow
  "hsl(330,81%,60%)": "#bf718c", // pink
  "hsl(0,84%,60%)": "#df596e", // red
  "hsl(215,14%,55%)": "#a09499", // grey
};

export function chartFill(fill: string | null | undefined): string {
  if (!fill) return "#a09499";
  return DESIGN_FILL[fill.replace(/\s+/g, "")] ?? fill;
}

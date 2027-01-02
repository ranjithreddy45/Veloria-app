// ============================================================
// Shared presentational primitives for the BD Reports page.
// Pure/server-safe (no client hooks) — used to keep the page tidy.
// ============================================================

import * as React from "react";
import { SectionCard } from "@/components/ui/list-card";
import { cn } from "@/lib/utils";
import { INDIA_TZ } from "@/lib/india-time";

export function inr(n: number): string {
  return "₹" + Math.round(n || 0).toLocaleString("en-IN");
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

export function pct(fraction: number): string {
  return `${Math.round((fraction || 0) * 100)}%`;
}

/** A report section: the app's section card with a heading + optional description. */
export function ReportSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <SectionCard title={title} description={description} bodyClassName="space-y-4">
      {children}
    </SectionCard>
  );
}

export function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="text-body text-muted-foreground">{children}</p>;
}

/** A scroll-x wrapper for tables on mobile: a quiet box inside the section card. */
export function TableScroll({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto rounded-[12px] border border-[color:var(--look-rule,var(--border))]">{children}</div>;
}

export function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th
      className={cn(
        // The app's table heading (owner's design, 1 Jan 2027): small capitals on a faint band.
        "h-[41px] whitespace-nowrap border-b border-[color:var(--look-rule,var(--border))] bg-[color:var(--look-band,transparent)] px-3.5 text-left text-[11.25px] font-[650] uppercase tracking-[0.038em] text-[#756972] dark:text-muted-foreground",
        className
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("h-[46px] whitespace-nowrap px-3.5 py-2 text-[13px] text-[color:var(--look-cell,var(--foreground))]", className)}>{children}</td>;
}

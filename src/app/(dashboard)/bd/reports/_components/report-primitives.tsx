// ============================================================
// Shared presentational primitives for the BD Reports page.
// Pure/server-safe (no client hooks) — used to keep the page tidy.
// ============================================================

import * as React from "react";
import { SectionCard } from "@/components/ui/list-card";
import { cn } from "@/lib/utils";

export function inr(n: number): string {
  return "₹" + Math.round(n || 0).toLocaleString("en-IN");
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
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

/** A scroll-x wrapper for tables on mobile. */
export function TableScroll({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto rounded-[12px] border border-border">{children}</div>;
}

export function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th
      className={cn(
        "h-[39px] whitespace-nowrap border-b border-border bg-muted/30 px-3 text-left text-[12px] font-semibold text-muted-foreground",
        className
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("whitespace-nowrap px-3 py-2 text-body text-foreground", className)}>{children}</td>;
}

"use client";

import type React from "react";
import { cn } from "@/lib/utils";

// ============================================================
// Types
// ============================================================

export interface KPI {
  label: string;
  value: string | number;
  change?: number;
  icon?: React.ReactNode;
  /** What the figure counts, in a few plain words. */
  note?: string;
}

interface KPIGridProps {
  items: KPI[];
  columns?: 2 | 3 | 4 | 5;
  className?: string;
}

// ============================================================
// KPI Grid Component
// ============================================================

export function KPIGrid({ items, columns = 4, className }: KPIGridProps) {
  const gridCols: Record<number, string> = {
    2: "sm:grid-cols-2",
    3: "sm:grid-cols-3",
    4: "sm:grid-cols-2 lg:grid-cols-4",
    5: "sm:grid-cols-2 lg:grid-cols-5",
  };

  return (
    <div className={cn("grid gap-3", gridCols[columns], className)}>
      {items.map((kpi) => (
        <div
          key={kpi.label}
          className="rounded-[17px] border border-border bg-card shadow-[0_3px_9px_#462b3605,0_1px_2px_#44233304] p-5 transition-shadow hover:shadow-card-hover"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] font-semibold text-muted-foreground">
              {kpi.label}
            </p>
            {kpi.icon && (
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                {kpi.icon}
              </span>
            )}
          </div>
          <div className="numeric mt-3 truncate text-h2 font-semibold leading-none text-foreground">
            {typeof kpi.value === "number"
              ? kpi.value.toLocaleString("en-IN")
              : kpi.value}
          </div>
          {kpi.note && (
            <p className="mt-2.5 text-detail text-muted-foreground">{kpi.note}</p>
          )}
          {kpi.change !== undefined && (
            <p
              className={cn(
                "numeric mt-2.5 text-detail font-medium",
                kpi.change > 0
                  ? "text-success"
                  : kpi.change < 0
                    ? "text-destructive"
                    : "text-muted-foreground"
              )}
            >
              {kpi.change > 0 ? "+" : ""}
              {kpi.change.toFixed(1)}%{" "}
              <span className="font-normal text-muted-foreground">
                from last period
              </span>
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

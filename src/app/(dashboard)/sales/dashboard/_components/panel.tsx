import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { IconChip } from "@/components/ui/icon-chip";
import type { Hue } from "@/lib/ui/hues";
import { cn } from "@/lib/utils";

// ============================================================
// Panel: one card of the Sales dashboard. A coloured chip, a title, an
// optional note on the right (the period, a "See all" link), then the body.
// Server component; the chip's colours come only from src/lib/ui/hues.ts.
// ============================================================

export function Panel({
  icon,
  hue,
  title,
  note,
  children,
  className,
  id,
  ariaLabel,
}: {
  icon: LucideIcon;
  hue: Hue;
  title: string;
  note?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
  ariaLabel?: string;
}) {
  return (
    <Card id={id} className={cn("min-w-0 gap-0 border border-border py-0", className)} aria-label={ariaLabel ?? title}>
      <CardContent className="flex min-w-0 flex-col gap-4 px-4 py-4 sm:px-5 sm:py-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 className="flex min-w-0 items-center gap-2.5 text-copy font-bold tracking-[-0.01em] text-foreground">
            <IconChip icon={icon} hue={hue} size="md" tone="soft" />
            <span className="truncate">{title}</span>
          </h2>
          {note && <div className="text-detail text-muted-foreground">{note}</div>}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

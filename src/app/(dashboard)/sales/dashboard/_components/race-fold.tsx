"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

// ============================================================
// The race on a phone: a lane is a third of a screen, so only the first three
// and the viewer's own lane show until "Show everyone" is pressed. From 640px
// up every lane shows and the button is not drawn.
// ============================================================

/** A lane that waits behind "Show everyone" on a phone. */
export const RACE_FOLDED_ROW = "max-sm:hidden max-sm:group-data-[open]/race:block";

export function RaceFold({ more, children }: { more: number; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="group/race flex flex-col gap-2" data-open={open ? "" : undefined}>
      {children}
      {more > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-card text-detail font-semibold text-foreground hover:bg-muted/40 sm:hidden"
        >
          {open ? "Show the first three only" : `Show everyone · ${more} more`}
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      )}
    </div>
  );
}

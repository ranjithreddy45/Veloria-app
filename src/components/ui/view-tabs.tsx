"use client";

import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  LOOK_COUNT,
  LOOK_COUNT_OFF,
  LOOK_COUNT_ON,
  LOOK_TAB,
  LOOK_TAB_OFF,
  LOOK_TAB_ON,
  LOOK_TAB_ROW,
} from "@/lib/ui/workspace-look";

// ============================================================
// ViewTabs: a small controlled switcher (List / Board / Calendar, or a set of
// teams). Three looks, one behaviour:
//
//   variant="pill"       the default, unchanged: a pill group with a tinted
//                        active pill. The Leads page's team switcher uses it,
//                        so its pixels must not move.
//   variant="segment"    the "List | Board" switch at the right end of the
//                        Leads tab row: a white active segment in a quiet
//                        tray. Use it for view switches on every other page
//                        (put it in <ListTabs end={…}>).
//   variant="underline"  the list card's own tab row (plain words, plum
//                        underline, optional count). It is meant to be the
//                        first thing inside a <ListCard>.
// ============================================================

export interface ViewTabOption<V extends string = string> {
  value: V;
  label: string;
  icon?: LucideIcon;
  /** The number beside the word (underline variant). */
  count?: number;
}

interface ViewTabsProps<V extends string> {
  value: V;
  onValueChange: (value: V) => void;
  options: ViewTabOption<V>[];
  variant?: "pill" | "segment" | "underline";
  /** What the tabs choose between, for screen readers. Defaults to "View". */
  label?: string;
  className?: string;
}

export function ViewTabs<V extends string>({
  value,
  onValueChange,
  options,
  variant = "pill",
  label = "View",
  className,
}: ViewTabsProps<V>) {
  if (variant === "underline") {
    return (
      <div role="tablist" aria-label={label} className={cn(LOOK_TAB_ROW, className)}>
        {options.map((opt) => {
          const active = opt.value === value;
          const Icon = opt.icon;
          return (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onValueChange(opt.value)}
              className={cn(LOOK_TAB, active ? LOOK_TAB_ON : LOOK_TAB_OFF)}
            >
              {Icon && <Icon className="size-[15px]" aria-hidden />}
              {opt.label}
              {opt.count !== undefined && (
                <span className={cn(LOOK_COUNT, active ? LOOK_COUNT_ON : LOOK_COUNT_OFF)}>
                  {opt.count.toLocaleString("en-IN")}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  if (variant === "segment") {
    return (
      <div
        role="tablist"
        aria-label={label}
        className={cn(
          "flex max-w-full shrink-0 items-center gap-px overflow-x-auto overscroll-x-contain rounded-[10px] bg-border/70 p-0.5 [scrollbar-width:none] md:border md:border-border md:bg-muted/45 md:p-[3px] [&::-webkit-scrollbar]:hidden",
          "sm:inline-flex",
          className
        )}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          const Icon = opt.icon;
          return (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onValueChange(opt.value)}
              className={cn(
                // 36px tall on a phone with a taller tap area drawn around
                // it; 28px on a laptop, as on Leads.
                "tap-exempt relative inline-flex h-9 min-w-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[12px] outline-none transition-colors before:absolute before:-inset-y-1 before:inset-x-0 focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-7",
                active
                  ? "bg-card font-bold text-primary shadow-[0_1px_3px_#31202b1c] dark:bg-primary/15"
                  : "font-medium text-muted-foreground hover:text-primary"
              )}
            >
              {Icon && <Icon className="size-4" aria-hidden />}
              {opt.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        // Four or five segments run to ~450px, which is wider than a 375px
        // phone — as a plain `inline-flex` that overflowed the body and made
        // the whole page scroll sideways. On mobile the group becomes its own
        // horizontal scroller (scrollbar hidden, it's a 2-3 item nudge, not a
        // list); from `sm` up it goes back to the shrink-wrapped pill group.
        "flex max-w-full items-center gap-0.5 overflow-x-auto overscroll-x-contain rounded-xl border border-border/70 bg-muted/40 p-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "sm:inline-flex sm:max-w-none sm:overflow-visible",
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              // shrink-0 + nowrap: inside the mobile scroller a flex child
              // would otherwise squash and wrap its label to two lines.
              "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-2.5 py-1.5 text-detail font-medium transition-all duration-150 active:scale-[0.97]",
              active
                ? "bg-primary/[0.12] text-primary shadow-[inset_0_0_0_1px_oklch(0.45_0.11_352/0.18)] dark:bg-primary/20"
                : "text-muted-foreground hover:bg-background/70 hover:text-foreground"
            )}
          >
            {Icon && <Icon className="size-3.5" strokeWidth={active ? 2.4 : 2} />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

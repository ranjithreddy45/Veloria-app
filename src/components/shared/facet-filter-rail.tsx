"use client";

// ============================================================
// FacetFilterRail — a Zoho-style "Filter by" sidebar. Generic over the row
// type: you pass the items + a list of facet definitions, and it derives the
// options (with live counts), manages multi-select state, and calls back with
// the filtered rows. Selections within a facet are OR'd; across facets AND'd.
// Reusable across every list view (Contacts, Leads, Bookings, …).
//
// It draws as ONE toolbar button, "Filter by", in the list card's look
// (LOOK_TOOL; plum while a filter is on), so it sits in a list toolbar beside
// the search box: hand it to DataTable's `toolbarStart`, or put it in a
// <ListToolbar>. The choices open in a popover on a laptop and in a bottom
// sheet on a phone.
// ============================================================

import * as React from "react";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { LOOK_LABEL, LOOK_TOOL, LOOK_TOOL_ON } from "@/lib/ui/workspace-look";

/** The count of ticked values, on the "Filter by" button. */
const COUNT_BADGE =
  "min-w-5 rounded-[6px] bg-primary px-[5px] py-0.5 text-center text-[11px] font-semibold leading-[1.35] tabular-nums text-primary-foreground";
/** "Clear": a quiet text button the same height as the tool beside it. */
const CLEAR =
  "inline-flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-[10px] px-2 text-[12.7px] font-semibold text-muted-foreground outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-[38px]";

export interface FacetDef<T> {
  key: string;
  label: string;
  /** Pull the facet value(s) off a row. Return null/empty to exclude. */
  get: (item: T) => string | string[] | null | undefined;
  /** Pretty-print a raw value (e.g. INDIVIDUAL → Individual). */
  format?: (value: string) => string;
  /** Max options to show before "show more". */
  max?: number;
}

interface Option { value: string; label: string; count: number }

function optionsFor<T>(items: T[], facet: FacetDef<T>): Option[] {
  const counts = new Map<string, number>();
  for (const it of items) {
    const raw = facet.get(it);
    const vals = raw == null ? [] : Array.isArray(raw) ? raw : [raw];
    for (const v of vals) {
      if (v === null || v === undefined || v === "") continue;
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, label: facet.format ? facet.format(value) : value, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function FacetSection<T>({
  facet, items, selected, onToggle,
}: {
  facet: FacetDef<T>;
  items: T[];
  selected: Set<string>;
  onToggle: (value: string) => void;
}) {
  const [open, setOpen] = React.useState(true);
  const [showAll, setShowAll] = React.useState(false);
  const options = React.useMemo(() => {
    const live = optionsFor(items, facet);
    // A ticked value with no rows left (remembered from an earlier visit, or
    // narrowed away by another filter) still filters the list, so it must stay
    // on show, at 0, where it can be un-ticked. Hiding it would leave an empty
    // list with nothing to explain why.
    const seen = new Set(live.map((o) => o.value));
    const orphans = [...selected]
      .filter((v) => !seen.has(v))
      .map((value) => ({ value, label: facet.format ? facet.format(value) : value, count: 0 }));
    return [...orphans, ...live];
  }, [items, facet, selected]);
  if (options.length === 0) return null;
  const max = facet.max ?? 6;
  const shown = showAll ? options : options.slice(0, max);

  return (
    <div className="border-b border-border py-2 last:border-0 lg:py-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-10 w-full items-center justify-between rounded text-left focus-ring lg:min-h-7"
        aria-expanded={open}
      >
        <span className={LOOK_LABEL}>{facet.label}</span>
        <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", !open && "-rotate-90")} />
      </button>
      {open && (
        <div className="mt-1 space-y-0.5">
          {shown.map((o) => {
            const checked = selected.has(o.value);
            return (
              <label key={o.value} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 text-[13px] transition-premium hover:bg-muted/50 lg:min-h-0 lg:gap-2">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(o.value)}
                  className="size-4 shrink-0 accent-primary lg:size-3.5"
                />
                <span className={cn("min-w-0 flex-1 truncate", checked ? "font-medium text-foreground" : "text-foreground/80")}>{o.label}</span>
                <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{o.count}</span>
              </label>
            );
          })}
          {options.length > max && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="min-h-10 px-1.5 text-[12px] font-semibold text-primary hover:underline lg:min-h-7">
              {showAll ? "Show less" : `Show ${options.length - max} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function FacetFilterRail<T>({
  items, facets, onChange, className, memoryKey,
}: {
  items: T[];
  facets: FacetDef<T>[];
  onChange: (filtered: T[]) => void;
  className?: string;
  /**
   * The ticked values are remembered per person and per page, so the list
   * reopens the way it was left until "Clear" (see use-remembered-state).
   * Give a name only if one page ever shows two rails; pass `false` to always
   * start with nothing ticked.
   */
  memoryKey?: string | false;
}) {
  const [selected, setSelected] = useRememberedState<Record<string, Set<string>>>(
    `facets:${typeof memoryKey === "string" && memoryKey ? memoryKey : "main"}`,
    () => ({}),
    {
      enabled: memoryKey !== false,
      // Sets are stored as arrays; empty groups are dropped so "nothing
      // ticked" always reads as the starting state and is forgotten.
      toStored: (value) =>
        Object.fromEntries(
          Object.entries(value)
            .filter(([, set]) => set.size > 0)
            .map(([key, set]) => [key, [...set].sort()])
        ),
      fromStored: (raw) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
        const known = new Set(facets.map((f) => f.key));
        const out: Record<string, Set<string>> = {};
        for (const [key, values] of Object.entries(raw as Record<string, unknown>)) {
          // A group this page no longer offers cannot be shown or un-ticked.
          if (!known.has(key) || !Array.isArray(values)) continue;
          const set = new Set(values.filter((v): v is string => typeof v === "string" && v !== ""));
          if (set.size > 0) out[key] = set;
        }
        return Object.keys(out).length > 0 ? out : undefined;
      },
    }
  );
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const activeCount = React.useMemo(
    () => Object.values(selected).reduce((s, set) => s + set.size, 0),
    [selected],
  );

  // Apply facets (OR within a facet, AND across facets) and notify the parent.
  const filtered = React.useMemo(() => {
    if (activeCount === 0) return items;
    return items.filter((it) =>
      facets.every((f) => {
        const sel = selected[f.key];
        if (!sel || sel.size === 0) return true;
        const raw = f.get(it);
        const vals = raw == null ? [] : Array.isArray(raw) ? raw : [raw];
        return vals.some((v) => sel.has(v));
      }),
    );
  }, [items, facets, selected, activeCount]);

  React.useEffect(() => { onChange(filtered); }, [filtered, onChange]);

  function toggle(key: string, value: string) {
    setSelected((prev) => {
      const next = { ...prev };
      const set = new Set(next[key] ?? []);
      if (set.has(value)) set.delete(value); else set.add(value);
      next[key] = set;
      return next;
    });
  }

  // The facet list, declared ONCE and rendered into either the desktop aside or
  // the mobile sheet. Both containers belong to this single component instance,
  // so they share `selected` — mounting the rail twice (once per breakpoint) at
  // the call sites would give each copy its own state and both would fire
  // onChange, fighting over the filtered result.
  const body = (
    <div className="-mt-1">
      {facets.map((f) => (
        <FacetSection key={f.key} facet={f} items={items} selected={selected[f.key] ?? new Set()} onToggle={(v) => toggle(f.key, v)} />
      ))}
    </div>
  );

  const clearButton =
    activeCount > 0 ? (
      <button type="button" className={CLEAR} onClick={() => setSelected({})}>
        <X className="size-3.5" aria-hidden /> Clear ({activeCount})
      </button>
    ) : null;

  const trigger = cn(LOOK_TOOL, activeCount > 0 && LOOK_TOOL_ON);
  const triggerInner = (
    <>
      <SlidersHorizontal className="size-4" aria-hidden />
      Filter by
      {activeCount > 0 && <span className={COUNT_BADGE}>{activeCount}</span>}
    </>
  );

  return (
    <>
      {/* Desktop — Apple edit: the always-open 224px rail is retired. The same
          facet list now lives behind ONE "Filter by" button (count-badged) in a
          popover, so the list gets the full width and the page opens with
          content. Same single component instance ⇒ same shared state. */}
      <div className={cn("hidden lg:block", className)}>
        <div className="flex items-center gap-1.5">
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className={trigger}>
                {triggerInner}
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={8}
              className="max-h-[70vh] w-64 overflow-y-auto p-3"
            >
              {body}
            </PopoverContent>
          </Popover>
          {clearButton}
        </div>
      </div>

      {/* Below lg the rail was simply `hidden`, so these lists had NO faceted
          filtering on a phone or tablet at all. Same state, shown in a sheet. */}
      {/* Full width on a phone (its own line under the search box); from a
          tablet up it is as wide as its words, like the tools beside it. */}
      <div className="max-md:w-full lg:hidden">
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <div className="flex items-center gap-2">
            <SheetTrigger asChild>
              <button type="button" className={cn(trigger, "max-md:flex-1")}>
                {triggerInner}
              </button>
            </SheetTrigger>
            {/* One-tap clear without opening the sheet. */}
            {activeCount > 0 && (
              <button type="button" className={cn(CLEAR, "w-10 justify-center px-0")} onClick={() => setSelected({})} aria-label="Clear filters">
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <SheetContent
            side="bottom"
            className="max-h-[85dvh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2 text-[15.5px] font-bold">
                <SlidersHorizontal className="size-4" /> Filter by
              </SheetTitle>
            </SheetHeader>
            {body}
            <div className="mt-3 flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setSelected({})} disabled={activeCount === 0}>
                Clear all
              </Button>
              <Button className="flex-1" onClick={() => setSheetOpen(false)}>
                Show results
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}

"use client";

import { useMemo } from "react";
import { LayoutGrid, List as ListIcon } from "lucide-react";
import { ListBody, ListCard, ListSearch, ListToolbar } from "@/components/ui/list-card";
import { cn } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { LOOK_CARD_HEAD, LOOK_CARD_TITLE, LOOK_SWITCH, LOOK_SWITCH_ITEM, LOOK_SWITCH_ON } from "@/lib/ui/workspace-look";
import { DealBoard, type AcqDealCard } from "./deal-board";
import { DealList } from "./deal-list";

// ============================================================
// Deals workspace: the acquisition pipeline as one card (owner's design,
// 1 Jan 2027). Its heading holds the List | Board switch, then the search,
// then the rows or the board. The chosen view and the search are remembered.
// ============================================================

export function DealsWorkspace({ deals }: { deals: AcqDealCard[] }) {
  const [view, setView] = useRememberedState<"board" | "list">("deals-workspace:view", "list", {
    accept: (v) => v === "board" || v === "list",
  });
  const [query, setQuery] = useRememberedState("deals-workspace:search", "");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return deals;
    return deals.filter((d) => {
      const haystack = [
        d.name,
        d.ownerName,
        d.propertyName,
        d.locality,
        d.city,
        d.bdExecutive?.name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [deals, query]);

  return (
    <ListCard>
      <header className={cn(LOOK_CARD_HEAD, "sm:pb-0")}>
        <h2 className={LOOK_CARD_TITLE}>
          Acquisition pipeline
          <span className="ml-2 text-[12.5px] font-[480] tracking-normal text-muted-foreground">
            {filtered.length.toLocaleString("en-IN")} {filtered.length === 1 ? "deal" : "deals"}
          </span>
        </h2>
        {/* View switch */}
        <div role="group" aria-label="Deal view" className={LOOK_SWITCH}>
          {(
            [
              { key: "list", label: "List", Icon: ListIcon },
              { key: "board", label: "Board", Icon: LayoutGrid },
            ] as const
          ).map(({ key, label, Icon }) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={cn(LOOK_SWITCH_ITEM, "max-sm:h-10", view === key && LOOK_SWITCH_ON)}>
              <Icon className="size-3.5" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </header>

      <ListToolbar>
        <ListSearch value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search deal, owner, property, city" aria-label="Search deals" />
      </ListToolbar>

      {view === "board" ? (
        <div className="border-t border-[color:var(--look-rule,var(--border))] p-3 sm:p-[14px]">
          <DealBoard deals={filtered} />
        </div>
      ) : (
        <ListBody>
          <DealList deals={filtered} searching={query.trim().length > 0} />
        </ListBody>
      )}
    </ListCard>
  );
}

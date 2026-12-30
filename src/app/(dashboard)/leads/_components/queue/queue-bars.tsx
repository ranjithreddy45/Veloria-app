"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useCancelTimerOnLeave } from "@/hooks/use-cancel-timer-on-leave";
import { useIsMobile } from "@/hooks/use-mobile";
import { isQueueView, QUEUE_CHIPS, QUEUE_VIEW_LABEL } from "@/lib/crm/lead-queue";
import { QUEUE_FILTER_KEYS } from "@/lib/crm/lead-queue-params";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { STATUS_TABS } from "./labels";
import { useQueueNav } from "./use-queue-nav";

const STRIP =
  "-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:gap-1";

/** Searches every lead you may see, by name, phone or email. */
export function QueueSearch({ className }: { className?: string }) {
  const { sp, go } = useQueueNav();
  const applied = sp.get("q") ?? "";
  const [draft, setDraft] = React.useState(applied);
  const phone = useIsMobile();
  // The search can be changed from elsewhere (Clear filters, the back button).
  // Our own search coming back must not overwrite what is being typed.
  const sent = React.useRef(applied);
  React.useEffect(() => {
    if (applied === sent.current) return;
    sent.current = applied;
    setDraft(applied);
  }, [applied]);
  const timer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  // Opening a lead right after typing must not be undone by the late search.
  useCancelTimerOnLeave(timer);

  function apply(value: string) {
    window.clearTimeout(timer.current);
    const q = value.trim();
    if (q === sent.current) return;
    sent.current = q;
    go({ q: q || null }, "replace");
  }

  return (
    <form
      role="search"
      className={cn("relative", className)}
      onSubmit={(e) => {
        e.preventDefault();
        apply(draft);
      }}
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        value={draft}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => apply(v), 400);
        }}
        // A phone has room for two words beside Filters and the view button.
        placeholder={phone ? "Search leads" : "Search name, phone or email"}
        aria-label="Search leads by name, phone or email"
        enterKeyHint="search"
        // The right padding is the clear button's room; an empty box gives it to the hint.
        className={draft ? "h-9 pl-9 pr-9" : "h-9 pl-9 pr-3"}
      />
      {draft && (
        <button
          type="button"
          onClick={() => {
            setDraft("");
            apply("");
          }}
          className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center text-muted-foreground"
          aria-label="Clear search"
        >
          <X className="size-4" />
        </button>
      )}
    </form>
  );
}

function Chip({
  label,
  count,
  active,
  alarm,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  alarm?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-detail font-medium transition-colors md:h-8 md:px-2.5",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : alarm && count > 0
            ? "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15"
            : "border-border bg-card text-foreground/85 hover:bg-muted",
      )}
    >
      {label}
      <span className={cn("tabular-nums", !active && !(alarm && count > 0) && "text-muted-foreground")}>{count.toLocaleString("en-IN")}</span>
    </button>
  );
}

/** One tap to the work that matters. Each number is exactly the rows it opens. */
export function QuickFilters({ data, unassignedCount }: { data: LeadQueueData; unassignedCount: number }) {
  const { sp, go, pending } = useQueueNav();
  const show = sp.get("show");
  return (
    <div className={cn(STRIP, pending && "opacity-70")} role="group" aria-label="Quick filters">
      {data.manages && (unassignedCount > 0 || data.scope === "unassigned") && (
        <Chip
          label="Unassigned"
          count={unassignedCount}
          active={data.scope === "unassigned"}
          alarm
          // A clean look at the unassigned leads: leftover filters could hide some.
          onClick={() =>
            data.scope === "unassigned"
              ? go({ scope: "all" })
              : go({ ...Object.fromEntries(QUEUE_FILTER_KEYS.map((k) => [k, null])), team: null, scope: "unassigned" })
          }
        />
      )}
      <Chip label="All" count={data.viewTotal} active={!show} onClick={() => go({ show: null })} />
      {/* A view opened from the team numbers has no button, so it shows here while it is on. */}
      {isQueueView(show) && !QUEUE_CHIPS.includes(show) && (
        <Chip label={QUEUE_VIEW_LABEL[show]} count={data.viewCounts[show]} active onClick={() => go({ show: null })} />
      )}
      {QUEUE_CHIPS.map((v) => (
        <Chip
          key={v}
          label={QUEUE_VIEW_LABEL[v]}
          count={data.viewCounts[v]}
          active={show === v}
          alarm={v === "overdue" || v === "uncontacted"}
          onClick={() => go({ show: show === v ? null : v })}
        />
      ))}
    </div>
  );
}

/** Status tabs with counts. On a phone the same choice is under Filters. */
export function StatusTabs({ data }: { data: LeadQueueData }) {
  const { sp, go } = useQueueNav();
  const chosen = (sp.get("status") ?? "").split(",").filter(Boolean);
  const all = Object.values(data.statusCounts).reduce<number>((s, n) => s + (n ?? 0), 0);
  const tabs = [{ value: "", label: "Any status", count: all }, ...STATUS_TABS.map((t) => ({ ...t, count: data.statusCounts[t.value] ?? 0 }))];
  return (
    <div className="surface-glass hidden items-center justify-between overflow-x-auto rounded-xl p-0.5 [scrollbar-width:none] md:flex [&::-webkit-scrollbar]:hidden" role="group" aria-label="Lead status">
      {tabs.map((t) => {
        const active = t.value ? chosen.includes(t.value) : chosen.length === 0;
        return (
          <button
            key={t.value || "all"}
            type="button"
            aria-pressed={active}
            onClick={() => go({ status: t.value || null })}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-meta font-medium 2xl:px-2 transition-colors",
              active ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {t.label}
            <span className="text-meta tabular-nums">{t.count.toLocaleString("en-IN")}</span>
          </button>
        );
      })}
    </div>
  );
}

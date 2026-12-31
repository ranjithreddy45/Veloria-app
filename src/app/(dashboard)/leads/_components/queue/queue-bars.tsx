"use client";

import * as React from "react";
import { Archive, BadgeCheck, CalendarOff, Check, ChevronDown, Clock, Columns3, Flame, List, Loader2, Search, UserRoundX, X, type LucideIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useCancelTimerOnLeave } from "@/hooks/use-cancel-timer-on-leave";
import { isQueueView, QUEUE_CHIPS, QUEUE_VIEW_LABEL, type QueueView } from "@/lib/crm/lead-queue";
import { QUEUE_FILTER_KEYS, type QueueLayout } from "@/lib/crm/lead-queue-params";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { STATUS_TABS, statusLabel } from "./labels";
import { useQueueNav } from "./use-queue-nav";

/** The look of a button in the row above the list. Taller under a thumb. */
export const TOOL_BUTTON =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-border bg-card px-3 text-[12.7px] font-semibold text-foreground shadow-[0_1px_2px_#34202808] outline-none transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-[38px]";
/** The same button while its choice is narrowing the list. */
export const TOOL_CHOSEN = "border-primary bg-primary/5 text-primary";

const COUNT = "min-w-5 rounded-[6px] px-[5px] py-0.5 text-center text-[11px] font-semibold leading-[1.35] tabular-nums";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

/** Searches every lead you may see, by name, phone or email. "/" jumps to it. */
export function QueueSearch({ className }: { className?: string }) {
  const { sp, go, pending } = useQueueNav();
  const applied = sp.get("q") ?? "";
  const [draft, setDraft] = React.useState(applied);
  // The search can be changed from elsewhere (Clear all, the back button).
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

  const box = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      e.preventDefault();
      box.current?.focus();
      box.current?.select();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
      {pending ? (
        <Loader2 className="pointer-events-none absolute left-3 top-1/2 -mt-[8.5px] size-[17px] animate-spin text-muted-foreground" aria-hidden />
      ) : (
        <Search className="pointer-events-none absolute left-3 top-1/2 size-[17px] -translate-y-1/2 text-muted-foreground" aria-hidden />
      )}
      <Input
        ref={box}
        value={draft}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => apply(v), 400);
        }}
        placeholder="Search name, phone or email"
        aria-label="Search leads by name, phone or email"
        aria-keyshortcuts="/"
        enterKeyHint="search"
        // Text stays 16px on a phone, or the page zooms in when the box is tapped.
        className={cn(
          "h-10 text-ellipsis rounded-[10px] border-border bg-card pl-9 shadow-none placeholder:text-[12.5px] placeholder:text-muted-foreground md:h-[38px] md:bg-muted/45 md:pl-[39px] md:text-[13px] md:placeholder:text-[13px]",
          draft ? "pr-10" : "pr-2 md:pr-10",
        )}
      />
      {draft ? (
        <button
          type="button"
          onClick={() => {
            setDraft("");
            apply("");
          }}
          className="absolute right-0 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-[10px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 md:right-0.5 md:size-8"
          aria-label="Clear search"
        >
          <X className="size-4" />
        </button>
      ) : (
        <kbd
          aria-hidden
          className="pointer-events-none absolute right-3 top-1/2 hidden h-[21px] w-[19px] -translate-y-1/2 place-items-center rounded-[5px] border border-border bg-card font-sans text-[11.5px] font-medium text-muted-foreground md:grid"
        >
          /
        </kbd>
      )}
    </form>
  );
}

const TAB =
  "relative inline-flex h-12 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md text-[13px] outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 md:h-[60px] md:gap-[7px]";
const TAB_ON = "font-bold text-primary after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-t-md after:bg-current";
const TAB_OFF = "font-medium text-muted-foreground";

function CountBadge({ n, active, alarm }: { n: number; active: boolean; alarm?: boolean }) {
  return (
    <span
      className={cn(
        COUNT,
        alarm && n > 0
          ? "bg-[#e33d51]/10 text-[#bb3541] dark:bg-[#ff97a8]/15 dark:text-[#ff97a8]"
          : active
            ? "bg-primary/10 text-primary"
            : "bg-card text-muted-foreground md:bg-muted/60",
      )}
    >
      {n.toLocaleString("en-IN")}
    </span>
  );
}

function Tab({
  label,
  icon: Icon,
  count,
  active,
  alarm,
  onClick,
}: {
  label: string;
  icon?: LucideIcon;
  /** Left out where the number would not be the rows the tab opens. */
  count?: number;
  active: boolean;
  alarm?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn(TAB, active ? TAB_ON : TAB_OFF)}>
      {Icon && <Icon className="-mr-0.5 size-[15px] text-[#d9693c]" aria-hidden />}
      {label}
      {count !== undefined && <CountBadge n={count} active={active} alarm={alarm} />}
    </button>
  );
}

/** The queues with a tab of their own. The rest of QUEUE_CHIPS is under More. */
const MAIN_VIEWS = QUEUE_CHIPS.slice(0, 5);
const MORE_VIEWS = QUEUE_CHIPS.slice(5);
const MORE_ICON: Partial<Record<QueueView, LucideIcon>> = { fit: BadgeCheck, stale: Clock, nostep: CalendarOff, backlog: Archive };

/** True when the queue in use has its own tab, so nothing else needs to name it. */
export function hasOwnTab(show: string | null): boolean {
  return !show || (MAIN_VIEWS as readonly string[]).includes(show);
}

/** One tap to the work that matters. Each number is exactly the rows it opens. */
export function QueueTabs({ data, unassignedCount }: { data: LeadQueueData; unassignedCount: number }) {
  const { sp, go } = useQueueNav();
  const asked = sp.get("show");
  const show = isQueueView(asked) ? asked : null;
  const unassigned = data.scope === "unassigned";
  const inMore = show && !hasOwnTab(show) ? show : null;
  const extra = inMore && !MORE_VIEWS.includes(inMore) ? inMore : null;

  // On a phone the tabs run off the screen: bring the one in use into sight.
  // Only the row itself is moved, never the page.
  const row = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const list = row.current;
    const on = [...(list?.querySelectorAll<HTMLElement>("[data-current]") ?? [])].at(-1);
    if (!list || !on) return;
    const start = on.offsetLeft;
    const end = start + on.offsetWidth;
    if (start < list.scrollLeft || end > list.scrollLeft + list.clientWidth) list.scrollLeft = start - (list.clientWidth - on.offsetWidth) / 2;
  }, [show, unassigned]);

  // A clean look at the unassigned leads: leftover filters could hide some.
  const openUnassigned = () => {
    if (!unassigned) go({ ...Object.fromEntries(QUEUE_FILTER_KEYS.map((k) => [k, null])), team: null, scope: "unassigned" });
    else if (show) go({ show: null });
    else go({ scope: "all" });
  };

  const tabs: { key: string; on: boolean; node: React.ReactNode }[] = [
    {
      key: "all",
      on: !show && !unassigned,
      node: (
        <Tab
          label="All"
          count={unassigned ? undefined : data.viewTotal}
          active={!show && !unassigned}
          onClick={() => go(unassigned ? { scope: "all", show: null } : { show: null })}
        />
      ),
    },
    ...(data.manages && (unassignedCount > 0 || unassigned)
      ? [{ key: "unassigned", on: unassigned, node: <Tab label="Unassigned" count={unassignedCount} active={unassigned} alarm onClick={openUnassigned} /> }]
      : []),
    ...MAIN_VIEWS.map((v) => ({
      key: v,
      on: show === v,
      node: (
        <Tab
          label={QUEUE_VIEW_LABEL[v]}
          icon={v === "hot" ? Flame : undefined}
          count={data.viewCounts[v]}
          active={show === v}
          alarm={v === "overdue"}
          onClick={() => go({ show: show === v ? null : v })}
        />
      ),
    })),
  ];

  return (
    <div
      ref={row}
      role="group"
      aria-label="Quick filters"
      className="relative flex min-w-0 flex-1 items-center gap-[17px] overflow-x-auto overscroll-x-contain [scrollbar-width:none] md:gap-[clamp(13px,1.9cqw,30px)] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((t) => (
        <span key={t.key} className="flex shrink-0" data-current={t.on || undefined}>
          {t.node}
        </span>
      ))}
      {/* Kept in sight from md up: it is the only way to the queues inside it. */}
      <span className="flex shrink-0 max-md:pr-3 md:sticky md:right-0 md:bg-card md:pl-2 md:shadow-[-10px_0_8px_-4px_var(--card)]" data-current={inMore ? "" : undefined}>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(TAB, inMore ? TAB_ON : TAB_OFF)}
            aria-label={inMore ? `More quick filters. Showing ${QUEUE_VIEW_LABEL[inMore]}, ${data.viewCounts[inMore]}` : "More quick filters"}
          >
            <span className="max-w-44 truncate">{inMore ? QUEUE_VIEW_LABEL[inMore] : "More"}</span>
            {inMore && <CountBadge n={data.viewCounts[inMore]} active />}
            <ChevronDown className="size-[15px]" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="leads-menu w-56">
            {/* A queue opened from the team numbers has no place of its own, so it is listed while it is on. */}
            {[...(extra ? [extra] : []), ...MORE_VIEWS].map((v) => {
              const Icon = MORE_ICON[v] ?? Check;
              return (
                <DropdownMenuItem key={v} className={cn("min-h-10 md:min-h-9", show === v && "text-primary")} onSelect={() => go({ show: show === v ? null : v })}>
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">{QUEUE_VIEW_LABEL[v]}</span>
                  {show === v && <span className="sr-only">, on. Choose again to turn it off</span>}
                  <CountBadge n={data.viewCounts[v]} active={show === v} />
                </DropdownMenuItem>
              );
            })}
            {data.manages && unassignedCount === 0 && !unassigned && (
              <DropdownMenuItem className="min-h-10 md:min-h-9" onSelect={openUnassigned}>
                <UserRoundX className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">Unassigned</span>
                <CountBadge n={0} active={false} />
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  );
}

const SWITCH: { value: QueueLayout; label: string; icon: LucideIcon }[] = [
  { value: "list", label: "List", icon: List },
  { value: "board", label: "Board", icon: Columns3 },
];

/** List or Board. A view picked from the list tools joins as a third choice while it is open. */
export function ViewSwitch({
  layout,
  other,
  onView,
}: {
  layout: QueueLayout;
  other?: { value: QueueLayout; label: string; icon: LucideIcon };
  onView: (next: QueueLayout) => void;
}) {
  return (
    <div role="group" aria-label="View" className="flex shrink-0 items-center gap-px rounded-[10px] bg-border/70 p-0.5 md:border md:border-border md:bg-muted/45 md:p-[3px]">
      {[...SWITCH, ...(other ? [other] : [])].map((v) => {
        const on = v.value === layout;
        return (
          <button
            key={v.value}
            type="button"
            aria-pressed={on}
            aria-label={`${v.label} view`}
            title={`${v.label} view`}
            onClick={() => !on && onView(v.value)}
            className={cn(
              "tap-exempt relative inline-flex h-9 min-w-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12px] before:absolute before:-inset-y-1 before:inset-x-0 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-7 md:px-2.5",
              on ? "bg-card font-bold text-primary shadow-[0_1px_3px_#31202b1c] dark:bg-primary/15" : "font-medium text-muted-foreground hover:text-primary",
            )}
          >
            <v.icon className="size-4" aria-hidden />
            <span className="@max-[700px]:hidden">{v.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Lead status with counts. On a phone the same choice is under Filters, which can also take several at once. */
export function StatusFilter({ data, className }: { data: Pick<LeadQueueData, "statusCounts">; className?: string }) {
  const { sp, go } = useQueueNav();
  const chosen = (sp.get("status") ?? "").split(",").filter(Boolean);
  const all = Object.values(data.statusCounts).reduce<number>((s, n) => s + (n ?? 0), 0);
  const options = [{ value: "", label: "Any status", count: all }, ...STATUS_TABS.map((t) => ({ ...t, count: data.statusCounts[t.value] ?? 0 }))];
  const label = chosen.length === 0 ? "Status" : chosen.length === 1 ? statusLabel(chosen[0]) : `${chosen.length} statuses`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(TOOL_BUTTON, chosen.length > 0 && TOOL_CHOSEN, className)} aria-label={chosen.length ? `Lead status: ${chosen.map(statusLabel).join(", ")}` : "Lead status"}>
        <span className="max-w-[150px] truncate">{label}</span>
        <ChevronDown className="size-[15px]" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="leads-menu w-60">
        {options.map((o) => {
          const on = o.value ? chosen.includes(o.value) : chosen.length === 0;
          return (
            <DropdownMenuItem key={o.value || "any"} role="menuitemcheckbox" aria-checked={on} className={cn("min-h-9", on && "text-primary")} onSelect={() => go({ status: o.value || null })}>
              <Check className={cn("size-4 shrink-0", !on && "opacity-0")} aria-hidden />
              <span className="min-w-0 flex-1">{o.label}</span>
              <span className="text-[12px] tabular-nums text-muted-foreground">{o.count.toLocaleString("en-IN")}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

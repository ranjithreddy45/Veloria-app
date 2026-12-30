"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";

import { DotAvatar } from "@/components/shared/dot-avatar";
import { LeadStatusPill } from "@/components/shared/status-pill";
import { Button } from "@/components/ui/button";
import { formatIstTime, istDateKeyOf } from "@/lib/crm/follow-up-time";
import { dayParts } from "@/lib/crm/lead-agenda";
import { QUEUE_GROUP_LABEL, responseClock } from "@/lib/crm/lead-queue";
import type { LeadQueueData, LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { LeadDetail } from "./lead-detail";
import { displayFor, eventDay, propertyText } from "./lead-row-parts";
import { useNow } from "./now-context";
import { useQueueNav } from "./use-queue-nav";
import "./lead-views.css";

// ============================================================
// Focus: the queue on the left, the chosen lead beside it. A salesperson logs
// the call, sets the next step and moves on, without opening and closing a
// page per lead.
//
// The rows, their order and their group headings are the list's own.
// ============================================================

/** When the next step is due, short enough for a narrow row. */
function useDueText(lead: LeadQueueRow): { text: string; late: boolean } | null {
  const now = useNow();
  const a = lead.action;
  if (!a) return null;
  if (lead.group === "NEW" && a.dueAt) {
    const clock = responseClock(new Date(lead.createdAt), new Date(a.dueAt), now);
    return { text: clock.late ? "Call now · late" : "Call now", late: clock.late };
  }
  if (!a.dueAt) return { text: "No next step", late: false };
  const due = new Date(a.dueAt);
  const day = istDateKeyOf(due);
  const parts = dayParts(day);
  // "29 Dec", with the year only when it is not this one.
  const when = day === istDateKeyOf(now) ? formatIstTime(due) : `${parts.date} ${day.slice(0, 4) === istDateKeyOf(now).slice(0, 4) ? parts.month.split(" ")[0] : parts.month}`;
  const late = a.tone === "late";
  return { text: late ? `${when} · late` : when, late };
}

function FocusRow({ lead, on, onPick }: { lead: LeadQueueRow; on: boolean; onPick: () => void }) {
  const { display, fullName } = displayFor(lead);
  const due = useDueText(lead);
  const wants = [display.eventType, eventDay(lead), propertyText(lead).main].filter(Boolean);
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        aria-current={on ? "true" : undefined}
        className={cn(
          "flex w-full items-center gap-3 border-l-[3px] px-3 py-3 text-left transition-colors",
          on ? "border-primary bg-primary/[0.07]" : "border-transparent hover:bg-muted/60",
        )}
      >
        <DotAvatar seed={lead.contact.id} name={fullName || display.primary} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold text-foreground" title={lead.title}>
            {display.primary}
          </span>
          <span className="block truncate text-detail text-muted-foreground">{wants.length ? wants.join(" · ") : "No event details yet"}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          {due ? (
            <span className={cn("whitespace-nowrap text-meta font-medium tabular-nums", due.late ? "text-destructive" : "text-muted-foreground")}>{due.text}</span>
          ) : null}
          <LeadStatusPill status={lead.status} size="xs" />
        </span>
      </button>
    </li>
  );
}

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export function LeadFocus({ data, groupCounts }: { data: LeadQueueData; /** Set when the list is in its to-do order: the headings and their counts. */ groupCounts: LeadQueueData["groupCounts"] | null }) {
  const { go, pending } = useQueueNav();
  const rows = data.rows;
  // The lead stays chosen by its id. When it leaves the page (a logged call
  // moves it down the queue), the lead now in its place is chosen, which is
  // the next one to work.
  const [picked, setPicked] = React.useState<{ id: string | null; index: number }>({ id: null, index: 0 });
  const found = picked.id ? rows.findIndex((r) => r.id === picked.id) : -1;
  const index = found >= 0 ? found : Math.max(0, Math.min(picked.index, rows.length - 1));
  const lead = rows[index];

  const first = (data.page - 1) * data.rowsPerPage;
  const position = first + index + 1;
  const hasPrev = index > 0 || data.page > 1;
  const hasNext = index < rows.length - 1 || data.page < data.pageCount;

  const step = React.useCallback(
    (by: 1 | -1) => {
      const next = index + by;
      if (next >= 0 && next < rows.length) return setPicked({ id: rows[next].id, index: next });
      // Off the end of the page: turn it, and land on the nearest lead.
      const page = data.page + by;
      if (page < 1 || page > data.pageCount) return;
      setPicked({ id: null, index: by === 1 ? 0 : Number.MAX_SAFE_INTEGER });
      go({ page: page > 1 ? String(page) : null });
    },
    [index, rows, data.page, data.pageCount, go],
  );

  // J / K or the arrow keys move through the queue, unless something is being typed or a window is open.
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        step(1);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        step(-1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  // Keep the chosen row in view when the keys move it.
  const listRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [lead?.id]);

  if (!lead) return null;

  const stepper = (
    <div className="flex items-center gap-1">
      <span className="mr-1 whitespace-nowrap text-detail tabular-nums text-muted-foreground">
        {position.toLocaleString("en-IN")} of {data.listed.toLocaleString("en-IN")}
      </span>
      <Button variant="outline" size="icon" className="size-9" disabled={!hasPrev || pending} onClick={() => step(-1)} aria-label="Previous lead" title="Previous lead (K)">
        <ChevronLeft className="size-4" />
      </Button>
      <Button variant="outline" size="icon" className="size-9" disabled={!hasNext || pending} onClick={() => step(1)} aria-label="Next lead" title="Next lead (J)">
        <ChevronRight className="size-4" />
      </Button>
      <Button asChild variant="outline" size="sm" className="ml-1 h-9">
        <Link href={`/leads/${lead.id}`} title="Open the lead's own page">
          <span className="hidden sm:inline">Open lead</span> <ArrowUpRight className="size-4" />
        </Link>
      </Button>
    </div>
  );

  return (
    <div className="surface-glass overflow-hidden rounded-[22px] border border-border lg:grid lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]">
      <div ref={listRef} className="lead-focus-list hidden border-r border-border lg:block">
        <ul className="divide-y divide-border/70">
          {rows.map((r, i) => (
            <React.Fragment key={r.id}>
              {groupCounts && r.group !== rows[i - 1]?.group && (
                <li className="bg-muted/40 px-3 py-1.5 text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  {QUEUE_GROUP_LABEL[r.group]} <span className="font-normal tabular-nums">{groupCounts[r.group]}</span>
                </li>
              )}
              <FocusRow lead={r} on={r.id === lead.id} onPick={() => setPicked({ id: r.id, index: i })} />
            </React.Fragment>
          ))}
        </ul>
      </div>
      <section aria-label="Lead details" className="lead-focus-panel min-w-0 p-3 sm:p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-detail font-semibold text-foreground/85">
            Lead details <span className="hidden font-normal text-muted-foreground xl:inline">· J and K move through the list</span>
          </p>
          {stepper}
        </div>
        {/* Keyed by the lead: an open note or tab belongs to the lead it was opened on. */}
        <LeadDetail key={lead.id} lead={lead} />
      </section>
    </div>
  );
}

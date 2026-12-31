"use client";

import * as React from "react";
import Link from "next/link";
import { AlarmClock, CalendarClock, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, PhoneCall } from "lucide-react";

import { Button } from "@/components/ui/button";
import { addDays, AGENDA_STRIP_DAYS, dayParts } from "@/lib/crm/lead-agenda";
import { formatIstTime } from "@/lib/crm/follow-up-time";
import type { LeadQueueData, LeadQueueRow } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { LeadDetail } from "./lead-detail";
import { CallLink, displayFor, eventDay, Owner, propertyText, RowMenu, StatusPicker, WhatsAppButton } from "./lead-row-parts";
import { useNow } from "./now-context";
import { useQueueNav } from "./use-queue-nav";
import "./lead-views.css";

// ============================================================
// Agenda: the leads by the day and time of their next step.
//
// A lead sits on the day the list says its next step is due (a new lead on
// the day its first call was due), so the two views never disagree. Leads
// with nothing planned, and steps due before or after the days shown, have no
// row here; they are counted under the strip with a way to reach them.
// ============================================================

function AgendaRow({ lead, open, onToggle }: { lead: LeadQueueRow; open: boolean; onToggle: () => void }) {
  const now = useNow();
  const { display, fullName } = displayFor(lead);
  const a = lead.action;
  const due = a?.dueAt ? new Date(a.dueAt) : null;
  const late = !!due && due < now;
  const isNew = lead.group === "NEW";
  const Icon = isNew ? PhoneCall : late ? AlarmClock : CalendarClock;
  const wants = [display.eventType, eventDay(lead)].filter(Boolean).join(" · ");
  const property = propertyText(lead).main;

  return (
    <li className={cn("border-b border-border/70 last:border-b-0", open && "bg-primary/[0.03]")}>
      <div className="grid grid-cols-[4.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-3 md:grid-cols-[4.75rem_minmax(0,1.3fr)_minmax(0,1fr)_10.5rem_5.5rem_10.5rem] md:px-4">
        <div className="leading-tight">
          <p className={cn("whitespace-nowrap text-body font-semibold tabular-nums", late ? "text-destructive" : "text-foreground")}>{due ? formatIstTime(due) : "–"}</p>
          {late && <p className="text-meta font-medium text-destructive">Overdue</p>}
        </div>

        <div className="flex min-w-0 items-center gap-2.5">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-full", late ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <Link href={`/leads/${lead.id}`} title={lead.title} className="block truncate text-body font-semibold text-foreground hover:underline">
              {display.primary}
            </Link>
            <p className="truncate text-detail text-muted-foreground">
              {isNew ? "First call" : (a?.verb ?? "Follow up")}
              {display.secondaryName ? ` · ${display.secondaryName}` : ""}
            </p>
          </div>
        </div>

        <div className="col-start-2 min-w-0 md:col-start-auto">
          <p className="truncate text-detail text-foreground/90">{wants || "No event details yet"}</p>
          {property && <p className="truncate text-meta text-muted-foreground">{property}</p>}
        </div>

        <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 md:col-start-auto">
          <StatusPicker lead={lead} variant="soft" />
          <span className="md:hidden">
            <Owner lead={lead} variant="row" />
          </span>
        </div>
        <div className="hidden md:block">
          <Owner lead={lead} variant="row" />
        </div>

        <div className="col-start-3 row-span-3 row-start-1 flex flex-col items-center gap-1.5 self-start sm:flex-row sm:justify-end sm:gap-1 md:col-start-auto md:row-span-1 md:row-start-auto md:self-center">
          {/* On a phone the call button matters most: it stays on the row, at the thumb's edge. */}
          <span className="flex flex-col items-center gap-1.5 sm:flex-row sm:gap-1">
            <CallLink lead={lead} className="size-10 p-0 sm:size-9" />
            <WhatsAppButton lead={lead} className="size-10 p-0 sm:size-9" />
          </span>
          <span className="hidden sm:inline-flex">
            <RowMenu lead={lead} />
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="size-9 text-muted-foreground"
            onClick={onToggle}
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} details for ${fullName || display.primary}`}
          >
            <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
          </Button>
        </div>
      </div>
      {open && (
        <div className="border-t border-border/70 px-3 py-3 md:px-4 md:pl-[5.75rem]">
          <LeadDetail lead={lead} bare />
        </div>
      )}
    </li>
  );
}

function NowLine() {
  const now = useNow();
  return (
    <li aria-hidden className="flex items-center gap-2 overflow-hidden px-3 md:px-4">
      <span className="min-w-[4.25rem] shrink-0 whitespace-nowrap text-meta font-semibold text-primary md:min-w-[4.75rem]">Now · {formatIstTime(now)}</span>
      <span className="size-1.5 shrink-0 rounded-full bg-primary" />
      <span className="h-px flex-1 bg-primary/50" />
    </li>
  );
}

export function LeadAgenda({ data }: { data: LeadQueueData }) {
  const { go, pending } = useQueueNav();
  const now = useNow();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const strip = data.agenda;
  if (!strip) return null;

  const { day, today, from, days } = strip;
  const pick = (d: string, start: string | null) => go({ day: d === today ? null : d, from: d === today && start === null ? null : start });
  const shift = (by: 1 | -1) => pick(addDays(day, by * AGENDA_STRIP_DAYS), addDays(from, by * AGENDA_STRIP_DAYS));
  const chosen = dayParts(day);
  const last = dayParts(days[days.length - 1].day);
  const firstDay = dayParts(from);
  const rows = data.rows;
  // The line sits before the first step still to come, on today's first page only.
  const nowAt = day === today && data.page === 1 ? rows.findIndex((r) => r.action?.dueAt && new Date(r.action.dueAt) > now) : -1;

  return (
    <div className="space-y-3">
      <div className="surface-glass rounded-[22px] border border-border p-2 sm:p-3">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="hidden shrink-0 items-center gap-2 pr-1 md:flex">
            <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
            <span className="whitespace-nowrap text-body font-semibold">{chosen.month}</span>
          </div>
          <Button variant="ghost" size="icon" className="size-9 shrink-0" onClick={() => shift(-1)} disabled={pending} aria-label="Earlier days" title="Earlier days">
            <ChevronLeft className="size-4" />
          </Button>
          <div role="tablist" aria-label="Day" className="grid min-w-0 flex-1 grid-cols-7 gap-1">
            {days.map((d) => {
              const p = dayParts(d.day);
              const on = d.day === day;
              const isToday = d.day === today;
              return (
                <button
                  key={d.day}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  aria-label={`${p.weekday} ${p.date}, ${d.count} lead${d.count === 1 ? "" : "s"}`}
                  onClick={() => pick(d.day, from)}
                  className={cn(
                    "flex min-w-0 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 transition-colors sm:flex-row sm:justify-between sm:px-2.5",
                    on ? "bg-primary/[0.1] text-primary shadow-[inset_0_0_0_1px_oklch(0.45_0.11_352/0.25)]" : "hover:bg-muted/70",
                  )}
                >
                  <span className="flex flex-col items-center leading-tight sm:items-start">
                    <span className={cn("text-meta", on ? "font-semibold" : "text-muted-foreground")}>{isToday ? "Today" : p.weekday}</span>
                    <span className="text-copy font-semibold tabular-nums">{p.date}</span>
                  </span>
                  <span
                    className={cn(
                      "min-w-6 rounded-md px-1 text-center text-meta font-semibold tabular-nums",
                      d.count === 0 ? "text-muted-foreground/60" : d.day < today ? "bg-destructive/10 text-destructive" : on ? "bg-primary/15 text-primary" : "bg-muted text-foreground/80",
                    )}
                  >
                    {d.count}
                  </span>
                </button>
              );
            })}
          </div>
          <Button variant="ghost" size="icon" className="size-9 shrink-0" onClick={() => shift(1)} disabled={pending} aria-label="Later days" title="Later days">
            <ChevronRight className="size-4" />
          </Button>
          <Button variant="outline" size="sm" className="hidden h-9 shrink-0 sm:inline-flex" onClick={() => go({ day: null, from: null })} disabled={pending || (day === today && from === addDays(today, -3))}>
            Today
          </Button>
        </div>

        {(strip.earlier > 0 || strip.later > 0 || strip.noStep > 0) && (
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-1 pt-2 text-detail text-muted-foreground">
            <span>Not on these days:</span>
            {strip.earlier > 0 && (
              <button type="button" className="font-medium text-destructive hover:underline" onClick={() => shift(-1)}>
                {strip.earlier.toLocaleString("en-IN")} due before {firstDay.weekday} {firstDay.date}
              </button>
            )}
            {strip.later > 0 && (
              <button type="button" className="font-medium text-foreground/85 hover:underline" onClick={() => shift(1)}>
                {strip.later.toLocaleString("en-IN")} after {last.weekday} {last.date}
              </button>
            )}
            {strip.noStep > 0 && (
              <button type="button" className="font-medium text-amber-700 hover:underline dark:text-amber-300" onClick={() => go({ layout: null, day: null, from: null, show: "nostep" })}>
                {strip.noStep.toLocaleString("en-IN")} with no next step (open in the list)
              </button>
            )}
          </p>
        )}
      </div>

      <div className="surface-glass overflow-hidden rounded-[22px] border border-border">
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 md:px-4">
          <p className="text-body font-semibold">
            {day === today ? "Today" : chosen.weekday} <span className="font-normal text-muted-foreground">{chosen.weekday} {chosen.date} {chosen.month.split(" ")[0]}</span>{" "}
            <span className="ml-1 rounded-md bg-background px-1.5 py-0.5 text-meta font-semibold tabular-nums">{data.listed.toLocaleString("en-IN")}</span>
          </p>
          <p className="text-meta text-muted-foreground">Earliest first</p>
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-body text-muted-foreground">
            {day < today ? "No missed steps left from this day." : "Nothing is due on this day."}
          </p>
        ) : (
          <ul>
            {rows.map((lead, i) => (
              <React.Fragment key={lead.id}>
                {i === nowAt && <NowLine />}
                <AgendaRow lead={lead} open={openId === lead.id} onToggle={() => setOpenId(openId === lead.id ? null : lead.id)} />
              </React.Fragment>
            ))}
            {/* Everything on today's page is already past: the line closes the list. */}
            {day === today && data.page === 1 && nowAt === -1 && data.pageCount === 1 && <NowLine />}
          </ul>
        )}
      </div>
    </div>
  );
}

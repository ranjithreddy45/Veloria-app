"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarRange, Flame, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { closingStreak, streakText } from "@/lib/crm/dashboard-game";
import { shiftDayKey } from "@/lib/crm/ist-month";
import type { WeeklyClosures as Data } from "@/lib/crm/weekly-closures";
import { cn } from "@/lib/utils";

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const label = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));
const span = (week: string) => `${label(week)} – ${label(shiftDayKey(week, 6))}`;
const count = (n: number) => `${n} ${n === 1 ? "closure" : "closures"}`;

/** Stronger colour for a better week. */
const TINT = ["", "bg-primary/10 text-primary", "bg-primary/20 text-primary", "bg-primary/30 text-primary", "bg-primary text-primary-foreground"];
const tint = (n: number) => TINT[Math.min(n, TINT.length - 1)];

/** null = everyone, or every week. */
interface Pick {
  row: string | null;
  week: string | null;
}

/** Who closed how many leads, week by week. Every number opens the customers behind it. */
export function WeeklyClosures({ data, viewerId }: { data: Data; viewerId: string }) {
  const [pick, setPick] = React.useState<Pick | null>(null);
  const { weeks, rows, totals, total, closures } = data;

  const cell = (n: number, p: Pick, who: string, plain?: boolean) => {
    const when = p.week ? span(p.week) : "past 3 months";
    if (n === 0) return <span className="text-muted-foreground/60" aria-label={`${who}, ${when}: 0`}>0</span>;
    const open = pick?.row === p.row && pick.week === p.week;
    return (
      <button
        type="button"
        onClick={() => setPick(open ? null : p)}
        aria-expanded={open}
        aria-label={`${who}, ${when}: ${count(n)}`}
        className={cn("inline-flex h-8 min-w-9 items-center justify-center rounded-lg px-2 font-semibold tabular-nums outline-none hover:ring-2 hover:ring-primary/40 focus-visible:ring-2 focus-visible:ring-primary/60", !plain && tint(n), open && "ring-2 ring-primary")}
      >
        {n}
      </button>
    );
  };

  const shown = pick ? closures.filter((c) => (!pick.row || c.rowId === pick.row) && (!pick.week || c.week === pick.week)) : [];
  const nameOf = new Map(rows.map((r) => [r.id, r.name]));
  const name = "sticky left-0 z-10 bg-card py-1.5 pr-3 text-left";

  return (
    <section aria-label="Closures by week" className="min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
          <CalendarRange className="size-4.5 text-primary" aria-hidden />
          Closures by week
        </h2>
        <p className="text-detail text-muted-foreground">Past 3 months</p>
      </div>

      <div className="mt-3 overflow-x-auto pb-1">
        <table className="w-full text-body">
          <thead>
            <tr className="text-meta text-muted-foreground">
              <th scope="col" className={cn(name, "font-medium")}>Person</th>
              <th scope="col" className="px-1.5 py-1.5 text-center font-medium">Total</th>
              {weeks.map((w, i) => (
                <th key={w} scope="col" title={span(w)} className="whitespace-nowrap px-1.5 py-1.5 text-center font-medium">
                  {i === 0 ? "This week" : label(w)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-border/60">
                <th scope="row" className={cn(name, "max-w-32 font-medium sm:max-w-56")}>
                  <span className="block truncate" title={r.name}>{r.name}</span>
                  {(r.left || r.id === viewerId) && <span className="block text-meta font-normal text-muted-foreground">{r.left ? "Left" : "You"}</span>}
                  {!r.left && streakText(closingStreak(r.counts)) && (
                    <span className="mt-0.5 inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-orange-500/12 px-1.5 py-0.5 text-meta font-semibold text-orange-700 dark:text-orange-300">
                      <Flame className="size-3" aria-hidden />
                      {streakText(closingStreak(r.counts))}
                    </span>
                  )}
                </th>
                <td className="px-1.5 py-1.5 text-center">{cell(r.total, { row: r.id, week: null }, r.name, true)}</td>
                {weeks.map((w, i) => (
                  <td key={w} className="px-1.5 py-1.5 text-center tabular-nums">{cell(r.counts[i]!, { row: r.id, week: w }, r.name)}</td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border">
              <th scope="row" className={cn(name, "font-bold")}>Everyone</th>
              <td className="px-1.5 py-1.5 text-center">{cell(total, { row: null, week: null }, "Everyone", true)}</td>
              {weeks.map((w, i) => (
                <td key={w} className="px-1.5 py-1.5 text-center tabular-nums">{cell(totals[i]!, { row: null, week: w }, "Everyone", true)}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      {pick && (
        <div className="mt-3 rounded-xl border border-border bg-muted/30 p-3" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-body font-semibold">
              {pick.row ? nameOf.get(pick.row) : "Everyone"}, {pick.week ? span(pick.week) : "past 3 months"}: {count(shown.length)}
            </h3>
            <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={() => setPick(null)} aria-label="Close the list">
              <X className="size-4" aria-hidden />
            </Button>
          </div>
          <ul className="mt-1 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((c, i) => (
              <li key={c.leadId ?? `none-${i}`} className="flex min-w-0 items-baseline justify-between gap-3 py-1.5 text-body">
                <span className="min-w-0 truncate">
                  {c.leadId ? <Link href={`/leads/${c.leadId}`} className="font-medium text-primary hover:underline">{c.customer}</Link> : c.customer}
                  {!pick.row && <span className="text-muted-foreground"> · {nameOf.get(c.rowId)}</span>}
                </span>
                <span className="shrink-0 text-detail tabular-nums text-muted-foreground">{label(c.day)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-3 text-detail text-muted-foreground">
        A lead counts once, in the week of its first payment, for whoever had the lead then. Weeks start on Monday. Won leads with no payment recorded are not counted.
      </p>
    </section>
  );
}

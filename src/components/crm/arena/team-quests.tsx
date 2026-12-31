import Link from "next/link";
import { CalendarHeart, Check, Flame, Medal, PartyPopper, Swords, Zap } from "lucide-react";

import { Panel } from "@/app/(dashboard)/sales/dashboard/_components/panel";
import { PROSE_TAP } from "@/components/crm/arena/race-arena";
import { Donut } from "@/components/ui/donut";
import type { Quest, TeamRecord } from "@/lib/crm/dashboard-game";
import { firstName } from "@/lib/crm/sales-dashboard";
import { cn } from "@/lib/utils";

// ============================================================
// Team quests: three goals everyone shares, each read off figures the page
// already shows (lib/crm/dashboard-game). And the newest closures, so a win is
// seen by the whole team the day it happens. No points or pay hang on either.
// ============================================================

export function TeamQuests({ quests }: { quests: Quest[] }) {
  if (quests.length === 0) return null;
  const done = quests.filter((q) => q.complete).length;
  return (
    <Panel icon={Swords} hue="indigo" title="Team quests" note={`${done} of ${quests.length} done`}>
      <ul className="flex flex-col gap-2.5">
        {quests.map((q) => {
          const pct = q.goal > 0 ? Math.min(100, Math.round((q.done / q.goal) * 100)) : 0;
          return (
            <li key={q.key} className={cn("flex items-center gap-3 rounded-xl border px-3 py-2.5", q.complete ? "border-gold/40 bg-gold/8" : "border-border/70 bg-muted/30")}>
              {q.complete ? (
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-gold-bright text-gold-foreground" role="img" aria-label="Done">
                  <Check className="size-5" strokeWidth={3} aria-hidden />
                </span>
              ) : (
                <Donut value={pct} size={44} thickness={5} colorClass="text-indigo-500 dark:text-indigo-300" trackClass="stroke-foreground/10" label={`${pct}%`} ariaLabel={`${pct}% of the way`} className="text-[11px] font-bold" />
              )}
              <div className="min-w-0">
                <p className="text-body font-semibold leading-snug text-foreground">{q.title}</p>
                <p className={cn("numeric text-detail", q.complete ? "font-medium text-amber-800 dark:text-gold-bright" : "text-muted-foreground")}>{q.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export interface Win {
  leadId: string | null;
  customer: string;
  /** "2026-12-29" */
  day: string;
  closer: string | null;
}

export function LatestWins({ wins, today }: { wins: Win[]; /** "2026-12-30", India time */ today: string }) {
  if (wins.length === 0) return null;
  return (
    <Panel icon={PartyPopper} hue="pink" title="Latest wins" note="By first payment">
      <ol className="flex flex-col divide-y divide-border/60">
        {wins.map((w, i) => (
          <li key={w.leadId ?? `none-${i}`} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0 pointer-coarse:py-3">
            <p className="min-w-0 text-body">
              <span className="font-semibold text-foreground">{w.closer ? firstName(w.closer) : "Someone"}</span> <span className="text-muted-foreground">closed</span>{" "}
              {w.leadId ? (
                <Link href={`/leads/${w.leadId}`} className={`font-medium text-primary hover:underline ${PROSE_TAP}`}>
                  {w.customer}
                </Link>
              ) : (
                <span className="font-medium text-foreground">{w.customer}</span>
              )}
            </p>
            <span className={cn("shrink-0 whitespace-nowrap text-detail tabular-nums", w.day === today ? "rounded-md bg-emerald-500/12 px-1.5 py-0.5 font-semibold text-emerald-800 dark:text-emerald-200" : "text-muted-foreground")}>
              {w.day === today ? "Today" : DAY.format(new Date(`${w.day}T00:00:00Z`))}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

const RECORD_ICON = { streak: Flame, month: CalendarHeart, week: Zap } as const;
const RECORD_TINT = {
  streak: "bg-orange-500/14 text-orange-700 dark:text-orange-300",
  month: "bg-pink-500/14 text-pink-700 dark:text-pink-300",
  week: "bg-amber-500/16 text-amber-800 dark:text-amber-300",
} as const;

/** Records to beat: who holds each, and the number that takes it. */
export function TeamRecords({ records, viewerName }: { records: TeamRecord[]; viewerName?: string | null }) {
  if (records.length === 0) return null;
  return (
    <Panel icon={Medal} hue="amber" title="Records to beat" note="Closures, by first payment">
      <ul className="flex flex-col gap-2.5">
        {records.map((r) => {
          const Icon = RECORD_ICON[r.key];
          return (
            <li key={r.key} className="flex items-center gap-3">
              <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", RECORD_TINT[r.key])} aria-hidden>
                <Icon className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">{r.title}</p>
                <p className="truncate text-body font-bold text-foreground">
                  {r.holder ?? "Open"}
                  {r.holder && viewerName && r.holder === viewerName && <span className="ml-1.5 text-meta font-semibold text-primary">You</span>}
                </p>
                <p className="numeric text-detail text-muted-foreground">{r.stat}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

import Link from "next/link";
import { Check, FileText, Phone, Sun, Target, Trophy, UserPlus, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { IconChip } from "@/components/ui/icon-chip";
import { shortRupees } from "@/components/finance/collections-parts";
import type { ReportToday } from "@/lib/crm/daily-sales-report";
import { gameMoney } from "@/lib/crm/dashboard-game";
import { createdHref, plural, soldHref, type DayGoal } from "@/lib/crm/sales-dashboard";
import type { Hue } from "@/lib/ui/hues";
import { cn } from "@/lib/utils";
import { Panel } from "./panel";

// ============================================================
// Today so far: the 7 PM report's "today" line, live. New leads, calls,
// quotations approved, bookings closed and cash received since midnight.
// On top, the day's goal: what the team's target needed from today (what was
// left this morning, shared over the days left) against what closed today.
// ============================================================

export function TodayPanel({ today, dayLabel, todayKey, collectedToday, canOpenLeads, canOpenPayments, goal }: { today: ReportToday; dayLabel: string; todayKey: string; collectedToday: number | null; canOpenLeads: boolean; canOpenPayments: boolean; /** The team's target for today. Null = no target, or the month is done. */ goal: DayGoal | null }) {
  const items: { icon: LucideIcon; hue: Hue; value: string; label: string; href?: string; quiet: boolean }[] = [
    { icon: UserPlus, hue: "emerald", value: String(today.newLeads), label: today.newLeads === 1 ? "new lead" : "new leads", href: canOpenLeads ? createdHref(todayKey, todayKey) : undefined, quiet: today.newLeads === 0 },
    { icon: Phone, hue: "blue", value: String(today.calls), label: `${today.calls === 1 ? "call" : "calls"} · ${today.connected} connected`, href: "/crm/calls", quiet: today.calls === 0 },
    { icon: FileText, hue: "indigo", value: String(today.quotes), label: today.quotes === 1 ? "quotation approved" : "quotations approved", href: "/quotations", quiet: today.quotes === 0 },
    { icon: Trophy, hue: "gold", value: String(today.advances), label: `${today.advances === 1 ? "booking" : "bookings"} closed · ${shortRupees(today.advanceValue)}`, href: canOpenLeads ? soldHref(todayKey, todayKey) : undefined, quiet: today.advances === 0 },
  ];
  if (collectedToday !== null) items.push({ icon: Wallet, hue: "cyan", value: shortRupees(collectedToday), label: "received today", href: canOpenPayments ? `/payments?from=${todayKey}&to=${todayKey}` : undefined, quiet: collectedToday === 0 });

  return (
    <Panel icon={Sun} hue="amber" title="Today so far" note={dayLabel} id="today">
      {goal && <GoalBar goal={goal} href={canOpenLeads ? soldHref(todayKey, todayKey) : null} />}
      <ul className="grid grid-cols-2 gap-2">
        {items.map((i) => {
          const inner = (
            <>
              <IconChip icon={i.icon} hue={i.hue} size="md" tone={i.quiet ? "soft" : "solid"} />
              <span className="min-w-0">
                <span className={cn("numeric block text-title font-bold leading-none tabular-nums", i.quiet ? "text-muted-foreground" : "text-foreground")}>{i.value}</span>
                <span className="block text-meta leading-snug text-muted-foreground">{i.label}</span>
              </span>
            </>
          );
          const cls = "flex items-center gap-2.5 rounded-xl border border-border/70 bg-card/60 px-2.5 py-2";
          return (
            <li key={i.label} className="min-w-0">
              {i.href ? (
                <Link href={i.href} className={cn(cls, "outline-none transition-colors hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-primary/60")}>{inner}</Link>
              ) : (
                <span className={cls}>{inner}</span>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function GoalBar({ goal, href }: { goal: DayGoal; href: string | null }) {
  const show = (n: number) => (goal.unit === "value" ? gameMoney(n) : plural(Math.ceil(n), "booking"));
  const pct = Math.min(100, Math.round((goal.done / goal.need) * 100));
  const hit = goal.done >= goal.need;
  const inner = (
    <>
      <span className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          {hit ? <Check className="size-3.5 text-emerald-600 dark:text-emerald-300" aria-hidden /> : <Target className="size-3.5 text-gold" aria-hidden />}
          Team goal today
        </span>
        <span className="numeric text-detail tabular-nums text-muted-foreground">
          <b className="text-body font-bold text-foreground">{show(goal.done)}</b> of {show(goal.need)}
        </span>
      </span>
      <span className="relative mt-2 block h-2.5 overflow-hidden rounded-full bg-foreground/8" role="img" aria-label={`${pct}% of the team's goal today`}>
        <span className={cn("absolute inset-y-0 left-0 origin-left rounded-full animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both]", hit ? "bg-[linear-gradient(90deg,oklch(0.66_0.14_78),oklch(0.86_0.14_88))]" : "bg-[linear-gradient(90deg,oklch(0.55_0.13_160),oklch(0.72_0.16_160))]")} style={{ width: `${pct}%` }} />
      </span>
      <span className="mt-1.5 block text-meta leading-snug text-muted-foreground">
        {hit ? "The team's share of the target for today is in. Everything more today pulls the month forward." : `${show(goal.need - goal.done)} more in advance-paid bookings today, across the team, keeps the month on course.`}
      </span>
    </>
  );
  const cls = "block rounded-xl border border-border/70 bg-card/60 px-3 py-2.5";
  return href ? (
    <Link href={href} className={cn(cls, "outline-none transition-colors hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-primary/60")}>{inner}</Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

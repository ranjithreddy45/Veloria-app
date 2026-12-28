import Link from "next/link";
import { Users } from "lucide-react";
import type { SalesMonth, SalesMonthPerson } from "@/lib/crm/daily-sales-report.server";
import { pace as paceOfPerson } from "@/lib/crm/daily-sales-report";
import { shortRupees } from "@/components/finance/collections-parts";
import { coldHref, overdueHref, quotedHref, soldHref, wonHref } from "@/lib/crm/sales-dashboard";
import { cn, formatINR } from "@/lib/utils";
import { Panel } from "./panel";

// ============================================================
// Who is doing what: one row a salesperson, in the 7 PM report's order
// (share of their own target first). Left, the name and their progress
// against target; right, what they closed, what they did today and what is
// slipping, as chips. No table, so it fits a laptop and a phone without
// scrolling sideways. Every chip opens the list it was counted from.
// ============================================================

const MEDAL: Record<number, string> = {
  0: "bg-amber-100 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200",
  1: "bg-slate-200 text-slate-800 dark:bg-slate-400/20 dark:text-slate-200",
  2: "bg-orange-100 text-orange-900 dark:bg-orange-400/20 dark:text-orange-200",
};

export function TeamRows({ month, headId, from, to, viewerId }: { month: SalesMonth; headId: string | null; from: string; to: string; viewerId: string }) {
  const people = month.people;
  const expected = month.whole?.expectedPct ?? null;
  const sum = (k: keyof SalesMonthPerson) => people.reduce((n, p) => n + Number(p[k] ?? 0), 0);
  const soldValue = month.closes.reduce((n, a) => n + a.value, 0);
  return (
    <Panel icon={Users} hue="indigo" title="Who is doing what" note="Each lead once, by its first payment" id="team">
      {people.length === 0 ? (
        <p className="text-body text-muted-foreground">Nobody has a target this month. Set them on the Leads page.</p>
      ) : (
        <ol className="divide-y divide-border/60">
          {people.map((p, i) => {
            const pace = paceOfPerson(p, expected);
            const me = p.id === viewerId;
            const slipping = p.overdue + p.cold + p.wonNoPay;
            return (
              <li key={p.id} className={cn("grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1.15fr)] sm:items-center sm:gap-x-4", me && "-mx-2 rounded-xl bg-primary/6 px-2")}>
                <span className={cn("flex size-9 items-center justify-center rounded-full text-detail font-bold tabular-nums", p.achieved > 0 && MEDAL[i] ? MEDAL[i] : "bg-muted text-muted-foreground")} aria-label={`Rank ${i + 1}`}>
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <Link href={soldHref(from, to, p.id)} className="truncate text-body font-semibold text-foreground hover:underline">{p.name}</Link>
                    <span className="shrink-0 text-meta text-muted-foreground">{p.id === headId ? "Head of Sales" : me ? "You" : `${p.leadsMonth} leads`}</span>
                  </div>
                  <Link href={soldHref(from, to, p.id)} className="mt-1 block" title={`${p.unit === "value" ? formatINR(Math.round(p.achieved)) : p.achieved} of ${p.unit === "value" ? formatINR(p.target) : p.target}`}>
                    <span className="flex items-center justify-between gap-2 text-meta tabular-nums">
                      <span className="font-semibold text-foreground">
                        {p.pct}% <span className="font-normal text-muted-foreground">of {p.unit === "value" ? shortRupees(p.target) : `${p.target} bookings`}</span>
                      </span>
                      <span className={cn("font-semibold", pace === "behind" ? "text-rose-600 dark:text-rose-300" : pace === "ahead" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>
                        {p.toGo === 0 ? "Done" : pace === "behind" ? `${p.unit === "value" ? shortRupees(p.toGo) : p.toGo} to go` : pace === "ahead" ? "On track" : "Nothing yet"}
                      </span>
                    </span>
                    <span className="relative mt-1 block h-2 rounded-full bg-foreground/8">
                      <span className={cn("absolute inset-y-0 left-0 rounded-full", pace === "behind" ? "bg-rose-500" : p.toGo === 0 ? "bg-gold" : "bg-emerald-500")} style={{ width: `${Math.min(100, p.pct)}%` }} />
                      {expected !== null && expected > 0 && p.toGo > 0 && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground/50" style={{ left: `${Math.min(100, expected)}%` }} title="Where an even month would be today" />}
                    </span>
                  </Link>
                </div>
                <div className="col-start-2 flex flex-wrap gap-1.5 sm:col-start-3 sm:justify-end">
                  <Chip href={soldHref(from, to, p.id)} tone="gold" title={p.unit === "value" ? formatINR(Math.round(p.achieved)) : undefined}>
                    <b>{p.bookedMonth}</b> closed{p.unit === "value" && p.achieved > 0 ? ` · ${shortRupees(p.achieved)}` : ""}
                  </Chip>
                  <Chip tone={p.engagedToday > 0 ? "neutral" : "quiet"} title={`${p.engagedToday} leads called or noted today · ${p.calls} calls, ${p.connected} connected`}>
                    <b>{p.engagedToday}</b> worked today · {p.calls} {p.calls === 1 ? "call" : "calls"}
                  </Chip>
                  {p.quotesMonth > 0 && (
                    <Chip href={quotedHref(p.id)} tone="indigo" title="Quotations approved this month; opens their leads waiting for an answer">
                      <b>{p.quotesMonth}</b> quoted
                    </Chip>
                  )}
                  {p.overdue > 0 && <Chip href={overdueHref(p.id)} tone="bad" title="Open leads whose follow-up time has passed"><b>{p.overdue}</b> overdue</Chip>}
                  {p.cold > 0 && <Chip href={coldHref(p.id)} tone="bad" title="Open leads nobody has called or noted in 7 days"><b>{p.cold}</b> going cold</Chip>}
                  {p.wonNoPay > 0 && <Chip href={wonHref(from, to, p.id)} tone="bad" title="Marked Won this month with no payment recorded"><b>{p.wonNoPay}</b> won, unpaid</Chip>}
                  {slipping === 0 && <Chip tone="good">Nothing slipping</Chip>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {people.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="text-body font-bold text-foreground">
            Everyone{" "}
            <span className="font-normal text-muted-foreground">
              · {month.whole ? `${month.whole.pct}% of ${month.whole.unit === "value" ? shortRupees(month.whole.target) : `${month.whole.target} bookings`}` : ""}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Chip href={soldHref(from, to)} tone="gold"><b>{month.closes.length}</b> closed · {shortRupees(soldValue)}</Chip>
            <Chip tone="neutral"><b>{sum("engagedToday")}</b> worked today · {sum("calls")} calls</Chip>
            {sum("overdue") > 0 && <Chip href={overdueHref()} tone="bad"><b>{sum("overdue")}</b> overdue</Chip>}
            {sum("cold") > 0 && <Chip href={coldHref()} tone="bad"><b>{sum("cold")}</b> going cold</Chip>}
            {sum("wonNoPay") > 0 && <Chip href={wonHref(from, to)} tone="bad"><b>{sum("wonNoPay")}</b> won, unpaid</Chip>}
          </div>
        </div>
      )}
      <p className="text-meta text-muted-foreground">Ranked by share of each person&apos;s own target, as in the 7 PM report. The tick on each bar is where an even month would be today. Worked today = different leads called or noted.</p>
    </Panel>
  );
}

const TONE = {
  gold: "bg-gold/15 text-amber-900 dark:text-amber-200",
  indigo: "bg-indigo-500/12 text-indigo-800 dark:text-indigo-200",
  bad: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  good: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-200",
  neutral: "bg-muted text-foreground",
  quiet: "bg-muted text-muted-foreground",
} as const;

function Chip({ href, tone, title, children }: { href?: string; tone: keyof typeof TONE; title?: string; children: React.ReactNode }) {
  const cls = cn("inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-meta font-medium [&>b]:font-bold", TONE[tone]);
  return href ? (
    <Link href={href} title={title} className={cn(cls, "outline-none hover:ring-2 hover:ring-primary/40 focus-visible:ring-2 focus-visible:ring-primary/60")}>{children}</Link>
  ) : (
    <span title={title} className={cls}>{children}</span>
  );
}

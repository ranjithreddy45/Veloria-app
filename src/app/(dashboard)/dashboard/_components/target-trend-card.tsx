"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Info } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import { GameCount } from "@/components/crm/arena/game-count";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { achievedHref, gameMoney, levelOf, MILESTONES } from "@/lib/crm/dashboard-game";
import { cn, formatINR } from "@/lib/utils";
import { leadsHref, monthDays, type DashboardLinks } from "./links";
import { FOCUS, TEXT_LINK, TextLink } from "./parts";
import type { TargetSummary } from "./target-card";

// ============================================================
// The month's target beside the work (owner's Combined layout, 31 Dec 2026):
// a ring for how far, the figure, how long is left, and sold against collected
// for the last six or twelve months. Counted exactly as the target hero was
// (lib/crm/target-plan); the chart is the Finance tab's, smaller. A person with
// no target gets the chart alone.
// ============================================================

const SOLD = "var(--primary)";
const CASH = "#0f9b82";
const SPANS = [6, 12] as const;
type Span = (typeof SPANS)[number];
const axis = (v: number) => (v === 0 ? "0" : `₹${Math.round(v / 100000)}L`);

// The ring: 64px across, the stroke inside the box.
const RING = 64;
const STROKE = 7;
const RADIUS = (RING - STROKE) / 2;
const AROUND = 2 * Math.PI * RADIUS;

export function TargetTrendCard({ target, data, canOpen, onPlan, className }: { target: TargetSummary | null; data: DashboardFullData; canOpen: DashboardLinks; /** Opens the game plan; no button without it. */ onPlan?: () => void; className?: string }) {
  const router = useRouter();
  const today = data.days.today;
  const [span, setSpan] = React.useState<Span>(6);
  const months = React.useMemo(() => data.revenueTrend.slice(-span), [data.revenueTrend, span]);

  const soldHref = (from: string, to: string) => (canOpen.leads ? leadsHref({ soldFrom: from, soldTo: to }) : null);
  const cashHref = (from: string, to: string) => (canOpen.payments ? `/payments?from=${from}&to=${to}` : null);
  /** recharts passes the hovered point as the second argument. */
  const open = (make: typeof soldHref) => (_: unknown, point: unknown) => {
    const key = (point as { payload?: { monthKey?: string } } | undefined)?.payload?.monthKey;
    if (!key) return;
    const d = monthDays(key, today);
    const to = make(d.from, d.to);
    if (to) router.push(to);
  };

  const title = target ? "Gross sales target" : "Sold and collected";

  return (
    <section id="target" aria-label={title} className={cn("flex min-w-0 scroll-mt-24 flex-col rounded-[22px] border border-border bg-card p-4 shadow-card sm:p-6", className)}>
      {target ? (
        <TargetHead target={target} title={title} canOpenLeads={canOpen.leads} onPlan={onPlan} />
      ) : (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lede font-bold tracking-[-0.015em] text-foreground">{title}</h2>
            <p className="mt-0.5 text-body text-muted-foreground">By month</p>
          </div>
          {onPlan && (
            <button type="button" onClick={onPlan} className={`${TEXT_LINK} shrink-0 whitespace-nowrap`}>
              Game plan
              <ArrowUpRight className="size-4" aria-hidden />
            </button>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-body font-medium text-muted-foreground">
          <TextLink href={soldHref(months.length > 0 ? monthDays(months[0]!.monthKey, today).from : data.days.monthStart, today)} className="inline-flex min-h-9 items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: SOLD }} aria-hidden />
            Sold
          </TextLink>
          <TextLink href={cashHref(data.days.monthStart, today)} className="inline-flex min-h-9 items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: CASH }} aria-hidden />
            <span>
              Collected <b className="numeric font-semibold text-foreground">{gameMoney(data.kpis.cashCollected.amount)}</b>
            </span>
          </TextLink>
        </div>
        <div role="group" aria-label="Months to show" className="flex shrink-0 gap-0.5 rounded-xl border border-border bg-muted/50 p-0.5">
          {SPANS.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={span === s}
              aria-label={`Last ${s} months`}
              onClick={() => setSpan(s)}
              className={`numeric inline-flex min-h-9 min-w-11 items-center justify-center rounded-[10px] px-2.5 text-detail font-semibold transition-colors ${FOCUS} ${span === s ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {s}M
            </button>
          ))}
        </div>
      </div>

      {/* A salesperson's target is their own; the chart is not. */}
      {target && !target.team && <p className="text-detail text-muted-foreground">Sold and collected are the whole company&apos;s, by month.</p>}
      {months.length === 0 ? (
        <p className="py-8 text-center text-body text-muted-foreground">Nothing sold or collected in these months yet.</p>
      ) : (
        <div className="mt-1 h-[150px] w-full min-w-0 lg:h-[124px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={months} margin={{ top: 8, right: 10, left: -8, bottom: 0 }}>
              <defs>
                {[["ov-sold", SOLD], ["ov-cash", CASH]].map(([id, color]) => (
                  <linearGradient key={id} id={id} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={0.18} />
                    <stop offset="100%" stopColor={color} stopOpacity={0} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid stroke="var(--border)" strokeDasharray="4 4" vertical={false} />
              <XAxis dataKey="month" stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} dy={6} interval="preserveStartEnd" minTickGap={12} />
              <YAxis stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={axis} width={48} tickCount={4} />
              <Tooltip
                cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
                content={({ active, payload }) => {
                  const m = active ? (payload?.[0]?.payload as DashboardFullData["revenueTrend"][number] | undefined) : undefined;
                  if (!m) return null;
                  return (
                    <div className="numeric min-w-44 rounded-xl border border-border bg-popover p-3 text-body text-popover-foreground shadow-premium">
                      <p className="mb-1 font-semibold">{m.month} {m.monthKey.slice(0, 4)}</p>
                      <p className="flex justify-between gap-5"><span className="text-muted-foreground">Sold</span><b>{formatINR(m.sold)}</b></p>
                      <p className="flex justify-between gap-5"><span className="text-muted-foreground">Collected</span><b>{formatINR(m.collected)}</b></p>
                    </div>
                  );
                }}
              />
              {([["sold", "Sold", SOLD, "ov-sold", canOpen.leads, soldHref], ["collected", "Cash collected", CASH, "ov-cash", canOpen.payments, cashHref]] as const).map(([key, name, color, fill, can, make]) => (
                <Area key={key} type="monotone" dataKey={key} name={name} stroke={color} strokeWidth={2.5} fill={`url(#${fill})`} dot={{ r: 2.5, fill: "var(--card)", stroke: color, strokeWidth: 2 }} activeDot={{ r: 6, fill: color, stroke: "var(--card)", strokeWidth: 2, cursor: can ? "pointer" : undefined, onClick: open(make) }} />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

/** The ring, the figure, the game plan and how long is left. */
function TargetHead({ target, title, canOpenLeads, onPlan }: { target: TargetSummary; title: string; canOpenLeads: boolean; onPlan?: () => void }) {
  const { plan, team } = target;
  const amount = (n: number) => (plan.unit === "value" ? gameMoney(n) : Math.ceil(n).toLocaleString("en-IN"));
  const exact = (n: number) => (plan.unit === "value" ? formatINR(Math.round(n)) : `${Math.ceil(n)} bookings`);
  const pct = Math.min(100, Math.max(0, plan.pct));
  const level = levelOf(plan.achieved, plan.target);
  const tick = plan.toGo > 0 && plan.expectedPct > 0 ? Math.min(100, plan.expectedPct) : null;
  const daysLeft = plan.daysLeft === 1 ? "Last day" : `${plan.daysLeft} days left`;
  const figure = (
    <>
      <span className="text-[30px] font-bold leading-none tracking-[-0.03em] text-foreground sm:text-[34px]">{plan.unit === "value" ? <GameCount value={plan.achieved} /> : amount(plan.achieved)}</span>
      <span className="text-body font-medium text-muted-foreground">of {amount(plan.target)}</span>
    </>
  );

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-3.5">
          <div role="img" aria-label={`${plan.pct}% of the target, level ${level.reached} of ${MILESTONES.length}${tick !== null ? `; an even month would be at ${plan.expectedPct}%` : ""}`} className="relative size-16 shrink-0">
            <svg viewBox={`0 0 ${RING} ${RING}`} className="size-16 -rotate-90" aria-hidden>
              <circle cx={RING / 2} cy={RING / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-foreground/10" />
              <circle cx={RING / 2} cy={RING / 2} r={RADIUS} fill="none" strokeWidth={STROKE} strokeLinecap="round" strokeDasharray={AROUND} strokeDashoffset={AROUND * (1 - pct / 100)} className="stroke-primary transition-[stroke-dashoffset] duration-1000 ease-out" />
            </svg>
            <span className="numeric absolute inset-0 flex items-center justify-center text-body font-bold text-primary" aria-hidden>
              {plan.pct}%
            </span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-0.5">
              <h2 className="truncate text-body font-medium text-muted-foreground">{team ? title : "Your sales target"}</h2>
              <Popover>
                <PopoverTrigger aria-label="How the target is counted" className={`-my-2 flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground ${FOCUS}`}>
                  <Info className="size-4" aria-hidden />
                </PopoverTrigger>
                <PopoverContent align="start" className="w-80 text-body leading-relaxed">
                  <p>A booking counts once, in the month its first advance comes in. GST is not counted.</p>
                  <ul className="mt-2 flex flex-col gap-1">
                    {MILESTONES.map((m, i) => (
                      <li key={m} className="numeric flex justify-between gap-3">
                        <span className={cn(i < level.reached ? "font-semibold text-foreground" : "text-muted-foreground")}>{m === 100 ? "Target" : `Level ${i + 1}`}{i < level.reached ? " · reached" : ""}</span>
                        <span>{amount((plan.target * m) / 100)}</span>
                      </li>
                    ))}
                  </ul>
                  {tick !== null && <p className="mt-2 text-muted-foreground">An even month would be at {plan.expectedPct}% today: {amount(plan.expected)}.</p>}
                </PopoverContent>
              </Popover>
            </div>
            {canOpenLeads ? (
              <Link href={achievedHref(team ? "team" : "mine")} title={`${exact(plan.achieved)} of ${exact(plan.target)}`} className={`numeric mt-1 flex w-fit flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-lg hover:underline ${FOCUS}`}>
                {figure}
              </Link>
            ) : (
              <p className="numeric mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">{figure}</p>
            )}
            {/* On a phone the days left sit under the figure; from a tablet up, at the right. */}
            <p className="numeric text-body text-muted-foreground sm:hidden">{daysLeft}</p>
          </div>
        </div>
        {/* On a phone these two sit in the line below, not on rows of their own. */}
        <div className="ml-auto flex shrink-0 flex-col items-end max-sm:hidden">
          {onPlan && (
            <button type="button" onClick={onPlan} className={TEXT_LINK}>
              Game plan
              <ArrowUpRight className="size-4" aria-hidden />
            </button>
          )}
          <p className="numeric text-body text-muted-foreground">{daysLeft}</p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 max-sm:mt-2">
        <p className="numeric min-w-0 text-body text-muted-foreground">
          {plan.toGo > 0 ? (
            <>
              <b className="font-semibold text-foreground">{amount(plan.toGo)}</b> to go
              {plan.daysLeft > 1 && (
                <>
                  <span aria-hidden className="mx-1.5">·</span>
                  {amount(plan.perDay)} a day
                </>
              )}
              {target.bookingsLeft !== null && (
                <>
                  <span aria-hidden className="mx-1.5">·</span>
                  about {target.bookingsLeft} {target.bookingsLeft === 1 ? "booking" : "bookings"}
                </>
              )}
            </>
          ) : (
            <b className="font-semibold text-emerald-700 dark:text-emerald-300">Target done</b>
          )}
        </p>
        {onPlan && (
          <button type="button" onClick={onPlan} className={`${TEXT_LINK} shrink-0 whitespace-nowrap sm:hidden`}>
            Game plan
            <ArrowUpRight className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {target.chase && <p className="mt-0.5 text-body font-medium text-primary">{target.chase}</p>}
    </>
  );
}

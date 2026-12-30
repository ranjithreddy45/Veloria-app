"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { formatINR } from "@/lib/utils";
import { leadsHref, monthDays, SOLD_FROM_ALL, stageHref, type DashboardLinks } from "./links";
import { Empty, MaybeLink, PeriodSelect, Sheet, TextLink } from "./parts";

const PERIODS = ["This Month", "This Quarter", "This Year", "All Time"] as const;
type Period = (typeof PERIODS)[number];
const isPeriod = (v: string) => (PERIODS as readonly string[]).includes(v);

/** How far this period's enquiries got. Won is counted by the day it was won. */
export function PipelineCard({ data, canOpen }: { data: DashboardFullData; canOpen: DashboardLinks }) {
  const [period, setPeriod] = useRememberedState<Period>("full-dashboard:pipeline-period", "This Month", { keep: "today", accept: isPeriod });
  const { stages, from, lost, notReached } = data.leadPipeline[period];
  const today = data.days.today;
  const most = Math.max(1, ...stages.map((s) => s.count));
  const cohort = { createdFrom: from, createdTo: from ? today : null };
  return (
    <Sheet id="pipeline" title="Lead pipeline" aside={<PeriodSelect label="Period for the lead pipeline" value={period} options={PERIODS} onChange={setPeriod} />}>
      <ul className="mt-4 flex flex-col gap-0.5">
        {stages.map((s) => (
          <li key={s.stage}>
            <MaybeLink href={canOpen.leads ? stageHref(s.stage, from, today) : null} className="-mx-2 grid min-h-11 grid-cols-[104px_minmax(0,1fr)_minmax(44px,auto)_44px] items-center gap-3 rounded-xl px-2 transition-colors hover:bg-muted/60">
              <span className="text-body font-medium text-foreground">{s.label}</span>
              <span className="h-4 overflow-hidden rounded-md bg-muted" aria-hidden>
                <span className="block h-full origin-left animate-[race-grow_0.7s_ease-out] rounded-md" style={{ width: `${(s.count / most) * 100}%`, backgroundColor: s.color }} />
              </span>
              <span className="numeric text-right text-body font-bold text-foreground">{s.count.toLocaleString("en-IN")}</span>
              {/* Won is not a share of these new leads: many came in earlier. */}
              <span className="numeric text-right text-detail text-muted-foreground">{s.stage === "WON" ? "" : `${s.percentage}%`}</span>
            </MaybeLink>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <TextLink href={canOpen.leads ? leadsHref({ ...cohort, status: "LOST" }) : null} className="numeric inline-flex min-h-10 items-center rounded-full bg-rose-500/12 px-3.5 text-body font-semibold text-rose-800 dark:text-rose-300">
          {lost.toLocaleString("en-IN")} lost
        </TextLink>
        <TextLink href={canOpen.leads ? leadsHref({ ...cohort, status: "NOT_CONNECTED,CONTACT_NOT_CONNECTED" }) : null} className="numeric inline-flex min-h-10 items-center rounded-full bg-amber-500/16 px-3.5 text-body font-semibold text-amber-900 dark:text-amber-300">
          {notReached.toLocaleString("en-IN")} not reached
        </TextLink>
      </div>
      <p className="mt-3 text-detail leading-relaxed text-muted-foreground">Each row counts this period&apos;s new leads that got at least that far. Won counts leads won in the period, whenever they came in.</p>
    </Sheet>
  );
}

/** Sold bookings by occasion. */
export function EventTypesCard({ data, canOpen }: { data: DashboardFullData; canOpen: DashboardLinks }) {
  const router = useRouter();
  const [period, setPeriod] = useRememberedState<Period>("full-dashboard:event-type-period", "This Month", { keep: "today", accept: isPeriod });
  const { total, from, types } = data.bookingsByType[period];
  const href = (key: string) => (canOpen.leads ? leadsHref({ soldFrom: from ?? SOLD_FROM_ALL, soldTo: data.days.today, occasion: key }) : null);
  return (
    <Sheet id="event-types" title="Sold by event type" aside={<PeriodSelect label="Period for sold by event type" value={period} options={PERIODS} onChange={setPeriod} />}>
      {total === 0 ? (
        <Empty>Nothing sold in this period yet.</Empty>
      ) : (
        <div className="mt-4 flex flex-1 flex-col items-center gap-6 sm:flex-row">
          <div className="relative size-48 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={types} dataKey="count" nameKey="type" cx="50%" cy="50%" innerRadius={62} outerRadius={92} paddingAngle={2} cornerRadius={3} stroke="none">
                  {types.map((t) => {
                    const to = href(t.key);
                    return <Cell key={t.key} fill={t.fill} cursor={to ? "pointer" : undefined} onClick={to ? () => router.push(to) : undefined} />;
                  })}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="numeric text-[32px] font-bold leading-none tracking-[-0.02em] text-foreground">{total.toLocaleString("en-IN")}</span>
              <span className="mt-1 text-detail text-muted-foreground">sold</span>
            </div>
          </div>
          <ul className="max-h-72 w-full min-w-0 flex-1 overflow-y-auto">
            {types.map((t) => (
              <li key={t.key}>
                <MaybeLink href={href(t.key)} className="flex min-h-9 items-center gap-2.5 rounded-lg px-2 text-body transition-colors hover:bg-muted/60">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: t.fill }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">{t.type}</span>
                  <span className="numeric font-bold text-foreground">{t.count}</span>
                  <span className="numeric w-10 text-right text-detail text-muted-foreground">{t.percentage}%</span>
                </MaybeLink>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

const RANGES = ["Last 12 Months", "This Year", "Last 6 Months"] as const;
type Range = (typeof RANGES)[number];
const SOLD = "var(--primary)";
const CASH = "#0f9b82";
const axis = (v: number) => (v === 0 ? "0" : `₹${Math.round(v / 100000)}L`);

/** Sold and collected by month. A point opens that month's list. */
export function TrendCard({ data, canOpen }: { data: DashboardFullData; canOpen: DashboardLinks }) {
  const router = useRouter();
  const today = data.days.today;
  const [range, setRange] = useRememberedState<Range>("full-dashboard:revenue-range", "Last 12 Months", { keep: "today", accept: (v) => (RANGES as readonly string[]).includes(v) });
  const months = React.useMemo(() => {
    if (range === "Last 6 Months") return data.revenueTrend.slice(-6);
    if (range === "This Year") return data.revenueTrend.filter((m) => m.monthKey.startsWith(today.slice(0, 4)));
    return data.revenueTrend;
  }, [data.revenueTrend, range, today]);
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
  const start = months.length > 0 ? monthDays(months[0]!.monthKey, today).from : today;
  return (
    <Sheet id="trend" title="Sold and collected" note="By month" aside={<PeriodSelect label="Months to show" value={range} options={RANGES} onChange={setRange} />}>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-body font-medium text-muted-foreground">
        <TextLink href={soldHref(start, today)} className="inline-flex min-h-9 items-center gap-2">
          <span className="size-2.5 rounded-full" style={{ background: SOLD }} aria-hidden />
          Sold, without GST
        </TextLink>
        <TextLink href={cashHref(start, today)} className="inline-flex min-h-9 items-center gap-2">
          <span className="size-2.5 rounded-full" style={{ background: CASH }} aria-hidden />
          Cash collected
        </TextLink>
      </div>
      <div className="mt-2 h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={months} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
            <defs>
              {[["dash-sold", SOLD], ["dash-cash", CASH]].map(([id, color]) => (
                <linearGradient key={id} id={id} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.2} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid stroke="var(--border)" strokeDasharray="4 4" vertical={false} />
            <XAxis dataKey="month" stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} dy={6} />
            <YAxis stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={axis} width={52} />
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
            {([["sold", "Sold", SOLD, "dash-sold", canOpen.leads, soldHref], ["collected", "Cash collected", CASH, "dash-cash", canOpen.payments, cashHref]] as const).map(([key, name, color, fill, can, make]) => (
              <Area key={key} type="linear" dataKey={key} name={name} stroke={color} strokeWidth={2.5} fill={`url(#${fill})`} dot={{ r: 4, fill: "var(--card)", stroke: color, strokeWidth: 2 }} activeDot={{ r: 7, fill: color, stroke: "var(--card)", strokeWidth: 2, cursor: can ? "pointer" : undefined, onClick: open(make) }} />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {(canOpen.leads || canOpen.payments) && <p className="mt-2 text-detail text-muted-foreground">Click a point to open that month&apos;s list.</p>}
    </Sheet>
  );
}

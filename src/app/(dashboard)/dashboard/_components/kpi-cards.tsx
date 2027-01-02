import { AlarmClock, BadgeIndianRupee, CalendarDays, ChartNoAxesCombined, TrendingDown, TrendingUp, UsersRound, Wallet, type LucideIcon } from "lucide-react";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { gameMoney } from "@/lib/crm/dashboard-game";
import type { MarginSummary } from "@/lib/finance/sales-margin";
import { cn, formatINR } from "@/lib/utils";
import { leadsHref, OPEN_STATUSES, type DashboardLinks } from "./links";
import { MaybeLink, TextLink } from "./parts";

// ============================================================
// The company's month in up to five cards under the target (owner's Targets
// design, 2 Jan 2027). A figure this person may not see is left out, not shown
// empty. Only sold and collected have a line: they are the two with a history
// behind them, the last six months.
// ============================================================

interface Card {
  key: string;
  icon: LucideIcon;
  /** The chip's and the line's colour, so the cards are told apart at a glance. */
  chip: string;
  stroke: string;
  label: string;
  value: string;
  /** The whole figure, in the tooltip. */
  exact?: string;
  href: string | null;
  /** Change on the same days of last month, in percent; null = nothing then to compare with. */
  change?: number | null;
  line?: number[];
  foot: string;
  footHref?: string | null;
  footTone?: string;
}

const count = (n: number) => n.toLocaleString("en-IN");
const plural = (n: number, one: string) => `${count(n)} ${n === 1 ? one : `${one}s`}`;

/** By how many cards: on a phone two across, then the other three; on a laptop one row. */
const GRID: Readonly<Record<number, string>> = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5" };

export function KpiCards({ data, collections, margin, canOpen, className }: { data: DashboardFullData; collections: CollectionsData | null; /** Only for someone without the target card, which carries the margin otherwise. */ margin: MarginSummary | null; canOpen: DashboardLinks; className?: string }) {
  const { kpis, days } = data;
  const waiting = kpis.openLeads.breachedCount;
  const overdue = collections?.summary ?? null;
  const half = data.revenueTrend.slice(-6);
  // "1–2 Dec": the days the change is measured against.
  const day = Math.min(Number(days.today.slice(8)), Number(days.lastMonthEnd.slice(8)));
  const before = `${day > 1 ? `1–${day}` : "1"} ${data.revenueTrend.at(-2)?.month ?? "last month"}`;
  const cards: Card[] = [
    {
      key: "cash",
      icon: Wallet,
      chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
      stroke: "#0fa779",
      label: "Cash collected",
      value: gameMoney(kpis.cashCollected.amount),
      exact: formatINR(Math.round(kpis.cashCollected.amount)),
      href: canOpen.payments ? `/payments?from=${days.monthStart}&to=${days.today}` : null,
      change: kpis.cashCollected.changePercent,
      line: half.map((m) => m.collected),
      foot: kpis.cashCollected.changePercent === null ? `Nothing in ${before}` : `vs ${before}`,
    },
    // Each booking once, in the month of its first advance, without GST: the 7 PM report's "closed" rule.
    {
      key: "sold",
      icon: BadgeIndianRupee,
      chip: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
      stroke: "#c0407a",
      label: "Sold this month",
      value: gameMoney(kpis.sold.amount),
      exact: `${formatINR(Math.round(kpis.sold.amount))} without GST${kpis.sold.noLead ? `; ${kpis.sold.noLead} without a lead` : ""}`,
      href: canOpen.leads ? leadsHref({ soldFrom: days.monthStart, soldTo: days.today }) : null,
      change: kpis.sold.changePercent,
      line: half.map((m) => m.sold),
      foot: plural(kpis.sold.count, "booking"),
    },
  ];
  if (overdue) {
    cards.push({
      key: "overdue",
      icon: AlarmClock,
      chip: "bg-red-500/12 text-red-600 dark:text-red-300",
      stroke: "",
      label: collections?.scope === "own" ? "My overdue" : "Overdue",
      value: gameMoney(overdue.overdue),
      exact: formatINR(Math.round(overdue.overdue)),
      href: canOpen.collections ? "/collections#overdue" : null,
      foot: plural(overdue.overdueSteps, "payment"),
      footTone: overdue.overdueSteps > 0 ? "font-semibold text-red-700 dark:text-red-300" : undefined,
    });
  }
  cards.push(
    {
      key: "leads",
      icon: UsersRound,
      chip: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
      stroke: "",
      label: "Open leads",
      value: count(kpis.openLeads.count),
      href: canOpen.leads ? leadsHref({ status: OPEN_STATUSES }) : null,
      foot: waiting > 0 ? `${count(waiting)} waiting for a first reply` : "No first reply is late",
      footHref: canOpen.leads && waiting > 0 ? leadsHref({ due: "late" }) : null,
      footTone: waiting > 0 ? "font-semibold text-primary" : undefined,
    },
    {
      key: "events",
      icon: CalendarDays,
      chip: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
      stroke: "",
      label: "Events this week",
      value: count(kpis.eventsThisWeek.total),
      href: canOpen.bookings ? `/bookings/calendar?date=${days.today}` : null,
      foot: `${kpis.eventsThisWeek.todayCount} today · ${kpis.eventsThisWeek.upcomingCount} upcoming`,
    },
  );
  if (margin && cards.length < 5) {
    cards.push({
      key: "margin",
      icon: ChartNoAxesCombined,
      chip: "bg-teal-500/12 text-teal-700 dark:text-teal-300",
      stroke: "",
      label: "Margin",
      value: margin.costed === 0 ? "—" : gameMoney(margin.margin),
      exact: margin.costed === 0 ? undefined : `${formatINR(Math.round(margin.margin))} on ${formatINR(Math.round(margin.revenue))}, before GST`,
      href: `/finance/costs?month=${days.monthStart.slice(0, 7)}`,
      foot: margin.bookings === 0 ? "Nothing closed yet" : `${margin.costed} of ${plural(margin.bookings, "booking")} costed`,
    });
  }
  const five = cards.length === 5;

  return (
    <section id="figures" aria-label="Company overview, this month" className={cn("scroll-mt-24", className)}>
      {/* The target above may be one person's or one venue's; these never are. */}
      <h2 className="mb-2.5 text-copy font-semibold text-foreground">Company overview</h2>
      <ul className={cn("grid gap-3 sm:gap-4", five ? "grid-cols-6" : "grid-cols-2", GRID[cards.length])}>
        {cards.map((c, i) => {
          const small = five && i > 1;
          return (
            <li key={c.key} className={cn("flex min-w-0 flex-col gap-2 rounded-[18px] border border-border bg-card shadow-card lg:col-span-1", small ? "col-span-2 p-3 sm:p-4" : "p-4", five && !small && "col-span-3")}>
              <MaybeLink href={c.href} title={c.exact} className="group flex flex-col gap-2 rounded-lg">
                <span className={`flex items-center gap-2 font-medium text-muted-foreground ${small ? "text-detail leading-tight sm:text-body" : "text-body"}`}>
                  <span className={`flex size-8 shrink-0 items-center justify-center rounded-[10px] ${c.chip} ${small ? "max-sm:hidden" : ""}`}>
                    <c.icon className="size-[17px]" aria-hidden />
                  </span>
                  {c.label}
                </span>
                <span className="flex items-center justify-between gap-2">
                  <span className={`numeric whitespace-nowrap font-bold leading-none tracking-[-0.04em] text-foreground ${small ? "text-[21px] sm:text-[28px]" : "text-[26px] sm:text-[28px]"} 2xl:text-[32px] ${c.href ? "group-hover:text-primary" : ""}`}>{c.value}</span>
                  {c.line && <Spark points={c.line} color={c.stroke} />}
                </span>
              </MaybeLink>
              <span className="numeric flex flex-wrap items-center gap-x-1.5 gap-y-1 text-detail leading-snug text-muted-foreground">
                {c.change != null && <Change pct={c.change} />}
                <TextLink href={c.footHref ?? null} className={c.footTone ?? ""}>
                  {c.foot}
                </TextLink>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Change({ pct }: { pct: number }) {
  const n = Math.round(pct);
  if (n === 0) return <span className="rounded-full bg-muted px-2 py-0.5 font-semibold">0%</span>;
  const Icon = n > 0 ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold ${n > 0 ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/12 text-rose-700 dark:text-rose-300"}`}>
      <Icon className="size-3" aria-hidden />
      {n > 0 ? "+" : "−"}
      {count(Math.abs(n))}%
    </span>
  );
}

/** The last six months, drawn to the card's own scale. Nothing to draw without two different months. */
function Spark({ points, color }: { points: readonly number[]; color: string }) {
  const top = Math.max(...points);
  const low = Math.min(...points);
  if (points.length < 2 || top === low) return null;
  const at = points.map((p, i) => `${((i / (points.length - 1)) * 68 + 1).toFixed(1)},${(25 - ((p - low) / (top - low)) * 22).toFixed(1)}`);
  return (
    <svg viewBox="0 0 70 28" className="h-7 w-[70px] max-w-[38%] shrink" aria-hidden>
      <polygon points={`1,28 ${at.join(" ")} 69,28`} fill={color} opacity={0.1} />
      <polyline points={at.join(" ")} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

import { AlarmClock, CalendarCheck, CalendarDays, ChartNoAxesCombined, ContactRound, Wallet, type LucideIcon } from "lucide-react";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { gameMoney } from "@/lib/crm/dashboard-game";
import type { MarginSummary } from "@/lib/finance/sales-margin";
import { cn, formatINR } from "@/lib/utils";
import { leadsHref, OPEN_STATUSES, type DashboardLinks } from "./links";
import { MaybeLink, TextLink } from "./parts";

type Tone = "plain" | "good" | "warn" | "bad";
const TONE: Readonly<Record<Tone, string>> = {
  plain: "text-muted-foreground",
  good: "font-semibold text-emerald-700 dark:text-emerald-300",
  warn: "font-semibold text-amber-800 dark:text-amber-300",
  bad: "font-semibold text-rose-700 dark:text-rose-300",
};

interface Figure {
  key: string;
  icon: LucideIcon;
  /** The glyph's own colour, so six figures are told apart at a glance. */
  ink: string;
  label: string;
  value: string;
  /** The whole figure in rupees, in the tooltip. */
  exact?: string;
  href: string | null;
  foot: string;
  footHref?: string | null;
  /** A second small line. */
  extra?: string;
  tone: Tone;
}

/** How many across in the one-strip layout, by how many figures this person sees. */
const ROW: Readonly<Record<number, string>> = { 4: "lg:grid-cols-4", 5: "xl:grid-cols-5", 6: "xl:grid-cols-6" };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

const changeText = (pct: number) => (pct === 0 ? "Same as last month" : `${pct > 0 ? "+" : "−"}${Math.round(Math.abs(pct)).toLocaleString("en-IN")}% on last month`);

/** The month in up to six figures. A figure this person may not see is left out, not shown empty. */
export function Figures({ data, collections, margin, canOpen, row, className }: { data: DashboardFullData; collections: CollectionsData | null; margin: MarginSummary | null; canOpen: DashboardLinks; /** One strip across the page on a wide screen. */ row?: boolean; className?: string }) {
  const { kpis, days } = data;
  const breached = kpis.openLeads.breachedCount;
  const change = kpis.cashCollected.changePercent;
  const overdue = collections?.summary ?? null;
  const figures: Figure[] = [
    {
      key: "leads",
      icon: ContactRound,
      ink: "text-blue-600 dark:text-blue-300",
      label: "Open leads",
      value: kpis.openLeads.count.toLocaleString("en-IN"),
      href: canOpen.leads ? leadsHref({ status: OPEN_STATUSES }) : null,
      foot: breached > 0 ? `${breached.toLocaleString("en-IN")} waiting for a first reply` : "No first reply is late",
      footHref: canOpen.leads && breached > 0 ? leadsHref({ due: "late" }) : null,
      tone: breached > 0 ? "warn" : "good",
    },
    // Bookings whose first advance came in this month, each lead once, without
    // GST: the 7 PM report's "closed" rule.
    {
      key: "sold",
      icon: CalendarCheck,
      ink: "text-primary",
      label: "Bookings",
      value: kpis.sold.count.toLocaleString("en-IN"),
      exact: `${formatINR(Math.round(kpis.sold.amount))} without GST${kpis.sold.noLead ? `; ${kpis.sold.noLead} without a lead` : ""}`,
      href: canOpen.leads ? leadsHref({ soldFrom: days.monthStart, soldTo: days.today }) : null,
      foot: `${gameMoney(kpis.sold.amount)} without GST`,
      extra: changeText(kpis.sold.changePercent),
      tone: "plain",
    },
    {
      key: "events",
      icon: CalendarDays,
      ink: "text-indigo-600 dark:text-indigo-300",
      label: "Events this week",
      value: kpis.eventsThisWeek.total.toLocaleString("en-IN"),
      href: canOpen.bookings ? `/bookings/calendar?date=${days.today}` : null,
      foot: `${kpis.eventsThisWeek.todayCount} today`,
      tone: "plain",
    },
    {
      key: "cash",
      icon: Wallet,
      ink: "text-emerald-700 dark:text-emerald-300",
      label: "Collected",
      value: gameMoney(kpis.cashCollected.amount),
      exact: formatINR(Math.round(kpis.cashCollected.amount)),
      href: canOpen.payments ? `/payments?from=${days.monthStart}&to=${days.today}` : null,
      foot: changeText(change),
      tone: change > 0 ? "good" : change < 0 ? "bad" : "plain",
    },
  ];
  // Margin (owner, 19 Dec 2026: margin, not revenue), over the bookings whose
  // cost is fully known. The Sales dashboard's figure.
  if (margin) {
    const missing = margin.bookings - margin.costed;
    figures.push({
      key: "margin",
      icon: ChartNoAxesCombined,
      ink: "text-teal-700 dark:text-teal-300",
      label: "Margin",
      value: margin.costed === 0 ? "—" : gameMoney(margin.margin),
      exact: margin.costed === 0 ? undefined : `${formatINR(Math.round(margin.margin))} on ${formatINR(Math.round(margin.revenue))}, before GST`,
      href: `/finance/costs?month=${days.monthStart.slice(0, 7)}`,
      foot: margin.bookings === 0 ? "Nothing closed yet" : margin.costed === 0 ? "No booking has its full cost" : `${margin.pct ?? 0}% of sales${missing > 0 ? ` · ${missing} without cost` : ""}`,
      tone: missing > 0 ? "warn" : "plain",
    });
  }
  // Overdue: payment steps past their due day, the Collections figures.
  if (overdue) {
    figures.push({
      key: "overdue",
      icon: AlarmClock,
      ink: "text-rose-600 dark:text-rose-300",
      label: collections?.scope === "own" ? "My overdue" : "Overdue",
      value: gameMoney(overdue.overdue),
      exact: formatINR(Math.round(overdue.overdue)),
      href: canOpen.collections ? "/collections#overdue" : null,
      foot: plural(overdue.overdueSteps, "payment"),
      tone: overdue.overdueSteps > 0 ? "bad" : "good",
    });
  }

  return (
    <section id="figures" aria-label="This month in figures" className={cn("flex scroll-mt-24 flex-col overflow-hidden rounded-[22px] border border-border bg-card shadow-card", className)}>
      {/* A salesperson's target above is their own; these are not, so the strip says whose they are. */}
      <p className="border-b border-border px-4 py-2.5 text-detail font-medium text-muted-foreground sm:px-6 xl:px-4 2xl:px-6">Whole company, this month</p>
      {/* The hairlines are the gap between cells, so they stay right however the grid wraps. */}
      <ul className={cn("grid flex-1 grid-cols-2 gap-px bg-border", figures.length === 4 ? "" : "sm:grid-cols-3", row && ROW[figures.length])}>
        {figures.map((f) => (
          <li key={f.key} className={cn("flex min-w-0 flex-col gap-1.5 bg-card p-4 sm:px-6 sm:pt-[22px]", figures.length === 5 && "last:max-sm:col-span-2", row && "xl:px-4 2xl:px-6")}>
            <MaybeLink href={f.href} title={f.exact} className="group flex flex-col gap-1.5 rounded-lg">
              <span className="flex items-center gap-2 text-body font-medium text-muted-foreground">
                <f.icon className={cn("size-[18px] shrink-0", f.ink)} aria-hidden />
                {f.label}
              </span>
              <span className={cn("numeric whitespace-nowrap text-[26px] font-bold leading-none tracking-[-0.025em] text-foreground sm:text-[28px]", f.href && "group-hover:text-primary")}>{f.value}</span>
            </MaybeLink>
            <TextLink href={f.footHref ?? null} className={`numeric block py-0.5 text-detail leading-snug ${TONE[f.tone]}`}>
              {f.foot}
            </TextLink>
            {f.extra && <span className="numeric -mt-1 block text-detail leading-snug text-muted-foreground">{f.extra}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  TrendingUp,
  Wallet,
  Globe,
  AlertCircle,
  Users,
  CalendarCheck,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import { getHallOccupancyForDate, getEventsForDate } from "@/actions/dashboard-full.actions";
import { format, addDays, parseISO } from "date-fns";
import { QuickActions, type HubActionSpec } from "@/components/ui/quick-actions";
import { StatTile, type StatTileTrend } from "@/components/ui/stat-tile";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { useRouter } from "next/navigation";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { formatINR } from "@/lib/utils";

// ============================================================
// Every number on this page opens the list it was counted from, already
// filtered (owner, 22 Dec 2026: "everything has to be clickable and connect
// to the right information"). The addresses are built here from the same
// rules the numbers use; each target page reads them (leads ?status/
// ?createdFrom/?wonFrom/?soldFrom/?occasion/?due, payments ?from&to,
// /collections anchors, booking calendar ?date&venue).
// ============================================================

/** The open statuses (everything but Won and Lost), as the Open leads tile counts them. */
const OPEN_STATUSES = "NEW,NOT_CONNECTED,CONTACT_NOT_CONNECTED,CONTACTED,QUALIFIED,PROPOSAL_SENT,NEGOTIATION";
/** Each funnel row counts leads at that stage or beyond (and still open or won). */
const STAGE_STATUSES: Readonly<Record<string, string>> = {
  CONTACTED: "CONTACTED,QUALIFIED,PROPOSAL_SENT,NEGOTIATION,WON",
  QUALIFIED: "QUALIFIED,PROPOSAL_SENT,NEGOTIATION,WON",
  PROPOSAL_SENT: "PROPOSAL_SENT,NEGOTIATION,WON",
  NEGOTIATION: "NEGOTIATION,WON",
};
/** "All time" for the sold filter starts before the first sale. */
const SOLD_FROM_ALL = "2020-01-01";

/** /leads over every lead (scope=all), with these filters. Empty values are left out. */
function leadsHref(filters: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams({ scope: "all" });
  for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
  return `/leads?${q.toString()}`;
}

/** First and last India day of a "yyyy-MM" month, the last capped at today. */
function monthDays(monthKey: string, today: string): { from: string; to: string } {
  const [y, m] = monthKey.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const to = `${monthKey}-${String(last).padStart(2, "0")}`;
  return { from: `${monthKey}-01`, to: to > today ? today : to };
}

/** What this viewer may open (each target's route permission, override-aware). */
export interface DashboardLinks {
  leads: boolean;
  payments: boolean;
  collections: boolean;
  bookings: boolean;
  performance: boolean;
}

/** A whole tile that opens its list; keeps the tile's look. */
const TILE_LINK = "block h-full rounded-[22px] outline-none transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary/60";
function TileLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={TILE_LINK}>
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

interface FullDashboardViewProps {
  data: DashboardFullData;
  /**
   * The hub's shortcut pills, already filtered on the server with
   * visibleActions() (dashboard/page.tsx). Plain data, so it crosses the
   * server/client boundary as is.
   */
  quickActions: readonly HubActionSpec[];
  /** Which lists this viewer may open; a number links only where its list opens. */
  canOpen: DashboardLinks;
  /**
   * The Collections figures (null = this person sees none): the Overdue tile,
   * the overdue list and the overdue items in Needs You Now come from here, so
   * they follow who may see whose bookings and match the Collections panel.
   */
  collections: CollectionsData | null;
  /** The month's mission (the target as a game), above the tiles. */
  hero?: React.ReactNode;
  /** The race, quests, closures and collections, under the tiles. */
  targets?: React.ReactNode;
}

/**
 * A month-over-month change as a tile trend line. The arrow follows the sign,
 * and so does the text ("+12%", "−8%"): the arrow is decorative (aria-hidden),
 * so the words alone must say which way the figure moved.
 */
function changeTrend(changePercent: number): StatTileTrend {
  const tone = changePercent > 0 ? "up" : changePercent < 0 ? "down" : "neutral";
  const sign = changePercent > 0 ? "+" : changePercent < 0 ? "−" : ""; // U+2212 minus sign
  return { text: `${sign}${Math.abs(changePercent)}% vs last month`, tone };
}

// The hub's pill row: every pill stays a visible pill at every width, and the
// row wraps instead of clipping (owner decision). On a 390px phone the five
// pills take three rows; the hub is the one header allowed more than R10's
// two, as it is the one allowed destination labels (R6). py-1 is the approved
// row's own vertical padding, kept so the header's rhythm is unchanged.
const HUB_ROW = "py-1 xl:justify-end";

// The month the cash KPI covers: the current month in IST, which is the window
// getDashboardFullData sums. Derived from the data's own timestamp so the
// server render and the client hydrate agree.
const IST_MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" });
const IST_HOUR = new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" });

/** The greeting for the hour in IST; it used to say "Good afternoon" at any hour. */
function greetingFor(asOf: string) {
  const hour = Number(IST_HOUR.format(new Date(asOf)));
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

// The KPI tiles keep the dashboard card's own 16px padding at every width
// (StatTile's default steps up to 20px from sm), so a lakh figure fits a tile
// in the five-across row at 1280px.
const KPI_TILE = "sm:p-4";

/**
 * A money figure that may wrap only after a digit-group comma. The approved
 * KPI row is five across from lg, and with the 256px sidebar and lg:px-8 a
 * tile is only 96px wide inside at 1024px (147px at 1279px), narrower than a
 * lakh figure at the tile's size until about 1240-1279px. StatTile never
 * truncates a value (a clipped figure is a wrong number), so the figure wraps
 * there; the <wbr> after each comma makes it wrap as "₹12,45," / "000" rather
 * than in the middle of a digit group.
 */
function breakAtGroups(figure: string): React.ReactNode {
  const groups = figure.split(",");
  return groups.map((group, i) => (
    <React.Fragment key={i}>
      {group}
      {i < groups.length - 1 && (
        <>
          ,<wbr />
        </>
      )}
    </React.Fragment>
  ));
}

const FUNNEL_TRAPEZOIDS = [
  { stage: "NEW", path: "M 8 0 L 132 0 Q 136 0 135 4 L 126 21 Q 125 25 121 25 L 19 25 Q 15 25 14 21 L 5 4 Q 4 0 8 0 Z", defaultColor: "#6366f1" },
  { stage: "CONTACTED", path: "M 21 31 L 119 31 Q 123 31 122 35 L 115 52 Q 114 56 110 56 L 30 56 Q 26 56 25 52 L 18 35 Q 17 31 21 31 Z", defaultColor: "#38bdf8" },
  { stage: "QUALIFIED", path: "M 32 62 L 108 62 Q 112 62 111 66 L 105 83 Q 104 87 100 87 L 40 87 Q 36 87 35 83 L 29 66 Q 28 62 32 62 Z", defaultColor: "#a855f7" },
  { stage: "PROPOSAL_SENT", path: "M 42 93 L 98 93 Q 102 93 101 97 L 96 114 Q 95 118 91 118 L 49 118 Q 45 118 44 114 L 39 97 Q 38 93 42 93 Z", defaultColor: "#8b5cf6" },
  { stage: "NEGOTIATION", path: "M 51 124 L 89 124 Q 93 124 92 128 L 88 145 Q 87 149 83 149 L 57 149 Q 53 149 52 145 L 48 128 Q 47 124 51 124 Z", defaultColor: "#f97316" },
  { stage: "WON", path: "M 59 155 L 81 155 Q 85 155 84 159 L 81 176 Q 80 180 76 180 L 64 180 Q 60 180 59 176 L 56 159 Q 55 155 59 155 Z", defaultColor: "#10b981" },
];

const getTodayISO = () => {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

function formatDateLabel(isoDate: string) {
  const today = getTodayISO();
  const d = parseISO(isoDate);
  const yestDate = format(addDays(new Date(), -1), "yyyy-MM-dd");
  const tomDate = format(addDays(new Date(), 1), "yyyy-MM-dd");

  if (isoDate === today) return "Today";
  if (isoDate === yestDate) return "Yesterday";
  if (isoDate === tomDate) return "Tomorrow";

  const now = new Date();
  if (d.getFullYear() === now.getFullYear()) {
    return format(d, "d MMM");
  }
  return format(d, "d MMM yyyy");
}

/** The choices of the Lead Pipeline and Bookings by Event Type period pickers. */
const WIDGET_PERIODS: readonly string[] = ["This Month", "This Quarter", "This Year", "All Time"];
const isISODay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export function FullDashboardView({ data, quickActions, canOpen, collections, hero, targets }: FullDashboardViewProps) {
  const router = useRouter();
  const today = data.days.today;
  // Every picker here is a period or a day: kept for the rest of the day only,
  // so the hub opens on its usual view again tomorrow.
  const [timeRange, setTimeRange] = useRememberedState<string>("full-dashboard:revenue-range", "Last 12 Months", {
    keep: "today",
    accept: (v) => v === "Last 12 Months" || v === "This Year" || v === "Last 6 Months",
  });
  const [pipelinePeriod, setPipelinePeriod] = useRememberedState<"This Month" | "This Quarter" | "This Year" | "All Time">("full-dashboard:pipeline-period", "This Month", {
    keep: "today",
    accept: (v) => WIDGET_PERIODS.includes(v),
  });
  const [eventTypePeriod, setEventTypePeriod] = useRememberedState<"This Month" | "This Quarter" | "This Year" | "All Time">("full-dashboard:event-type-period", "This Month", {
    keep: "today",
    accept: (v) => WIDGET_PERIODS.includes(v),
  });

  // Dynamic Date States for Hall Occupancy & Events
  const [occupancyDate, setOccupancyDate] = useRememberedState<string>("full-dashboard:occupancy-day", getTodayISO(), {
    keep: "today",
    accept: isISODay,
  });
  // The day each list on screen was fetched for. The server sends today's.
  const occupancyLoadedFor = React.useRef(getTodayISO());
  const eventsLoadedFor = React.useRef(getTodayISO());
  const [occupancyList, setOccupancyList] = useState(data.hallOccupancy);
  const [isOccupancyLoading, setIsOccupancyLoading] = useState(false);

  const [eventsDate, setEventsDate] = useRememberedState<string>("full-dashboard:events-day", getTodayISO(), {
    keep: "today",
    accept: isISODay,
  });
  const [eventsList, setEventsList] = useState(data.todaysEvents);
  const [isEventsLoading, setIsEventsLoading] = useState(false);

  const handleOccupancyDateChange = async (newDateISO: string) => {
    occupancyLoadedFor.current = newDateISO;
    setOccupancyDate(newDateISO);
    setIsOccupancyLoading(true);
    try {
      const res = await getHallOccupancyForDate(newDateISO);
      if (res.success && res.data) {
        setOccupancyList(res.data);
      }
    } catch (err) {
      console.error("Failed to fetch occupancy for date:", err);
    } finally {
      setIsOccupancyLoading(false);
    }
  };

  const handlePrevOccupancyDate = () => {
    const current = parseISO(occupancyDate);
    const prev = addDays(current, -1);
    handleOccupancyDateChange(format(prev, "yyyy-MM-dd"));
  };

  const handleNextOccupancyDate = () => {
    const current = parseISO(occupancyDate);
    const next = addDays(current, 1);
    handleOccupancyDateChange(format(next, "yyyy-MM-dd"));
  };

  const handleEventsDateChange = async (newDateISO: string) => {
    eventsLoadedFor.current = newDateISO;
    setEventsDate(newDateISO);
    setIsEventsLoading(true);
    try {
      const res = await getEventsForDate(newDateISO);
      if (res.success && res.data) {
        setEventsList(res.data);
      }
    } catch (err) {
      console.error("Failed to fetch events for date:", err);
    } finally {
      setIsEventsLoading(false);
    }
  };

  const handlePrevEventsDate = () => {
    const current = parseISO(eventsDate);
    const prev = addDays(current, -1);
    handleEventsDateChange(format(prev, "yyyy-MM-dd"));
  };

  const handleNextEventsDate = () => {
    const current = parseISO(eventsDate);
    const next = addDays(current, 1);
    handleEventsDateChange(format(next, "yyyy-MM-dd"));
  };

  // A day remembered from earlier today comes back after the server has sent
  // today's lists: fetch that day, exactly as picking it does. A day picked by
  // hand was already fetched by its handler, so nothing happens then.
  React.useEffect(() => {
    if (occupancyDate !== occupancyLoadedFor.current) void handleOccupancyDateChange(occupancyDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the day changes; the handler is a new function every render
  }, [occupancyDate]);
  React.useEffect(() => {
    if (eventsDate !== eventsLoadedFor.current) void handleEventsDateChange(eventsDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the day changes; the handler is a new function every render
  }, [eventsDate]);

  const activeLeadPipeline = React.useMemo(() => {
    return data.leadPipeline?.[pipelinePeriod] || data.leadPipeline?.["This Month"] || { total: 0, from: null, lost: 0, notReached: 0, stages: [] };
  }, [data.leadPipeline, pipelinePeriod]);

  const activeBookingsByType = React.useMemo(() => {
    return data.bookingsByType?.[eventTypePeriod] || data.bookingsByType?.["This Month"] || { total: 0, from: null, types: [] };
  }, [data.bookingsByType, eventTypePeriod]);
  /** The leads sold in the picked period with this occasion. */
  const typeHref = (key: string) => leadsHref({ soldFrom: activeBookingsByType.from ?? SOLD_FROM_ALL, soldTo: today, occasion: key });

  const chartData = React.useMemo(() => {
    if (timeRange === "Last 6 Months") {
      return data.revenueTrend.slice(-6);
    }
    if (timeRange === "This Year") {
      const currentYear = new Date().getFullYear().toString();
      const filtered = data.revenueTrend.filter((item) => item.monthKey.startsWith(currentYear));
      return filtered.length > 0 ? filtered : data.revenueTrend;
    }
    return data.revenueTrend;
  }, [data.revenueTrend, timeRange]);

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(amount);
  };

  const formattedKpiCurrency = (amount: number) => {
    return "₹" + Math.round(amount).toLocaleString("en-IN");
  };

  // Overdue: the Collections figures (payment steps past their due day), not
  // an invoice status nobody sets; the same number as the Collections panel.
  const overdue = collections?.summary ?? null;
  const overdueRows = collections?.overdue ?? [];
  // Needs You Now: the two oldest overdue payments join the list.
  const attentionItems: DashboardFullData["attentionItems"] = [
    ...data.attentionItems.filter((i) => i.badge === "URGENT"),
    ...overdueRows.slice(0, 2).map((r) => ({
      id: `due-${r.invoiceId}-${r.dueKey}`,
      badge: "URGENT" as const,
      title: `${formatINR(r.unpaid)} overdue${r.customer ? ` from ${r.customer}` : ""}`,
      subtitle: `${r.invoiceNumber} · ${r.step} · ${r.daysOverdue} ${r.daysOverdue === 1 ? "day" : "days"} late`,
      actionLabel: "Follow up",
      actionHref: `/invoices/${r.invoiceId}`,
      actionType: "reminder" as const,
    })),
    ...data.attentionItems.filter((i) => i.badge !== "URGENT"),
  ];

  const soldFromTo = { soldFrom: data.days.monthStart, soldTo: today };
  const openSoldMonth = (monthKey?: string) => {
    if (!canOpen.leads || !monthKey) return;
    const d = monthDays(monthKey, today);
    router.push(leadsHref({ soldFrom: d.from, soldTo: d.to }));
  };
  const openCashMonth = (monthKey?: string) => {
    if (!canOpen.payments || !monthKey) return;
    const d = monthDays(monthKey, today);
    router.push(`/payments?from=${d.from}&to=${d.to}`);
  };
  /** Where a funnel row leads: the leads it counted. */
  const stageHref = (stage: string, from: string | null) =>
    stage === "WON"
      ? leadsHref({ status: "WON", wonFrom: from, wonTo: from ? today : null })
      : leadsHref({ createdFrom: from, createdTo: from ? today : null, status: stage === "NEW" ? null : STAGE_STATUSES[stage] });
  const breached = data.kpis.openLeads.breachedCount;

  return (
    <div className="flex w-full flex-col gap-6">
      {/* ============================================================ */}
      {/* 1. HEADER BAR: Greeting + the hub's shortcut pills */}
      {/* ============================================================ */}
      {/* No overflow clipping here: the pill cluster wraps onto a second row
          when it doesn't fit beside the greeting, and every pill's focus ring
          stays whole. */}
      <header className="flex flex-col gap-4 pb-1 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-col gap-0.5 shrink-0">
          <p className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">
            {data.todayFormatted}
          </p>
          <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl sm:whitespace-nowrap">
            {greetingFor(data.asOf)}, {data.user.name.split(" ")[0]}.
          </h1>
          <p className="text-xs text-muted-foreground sm:whitespace-nowrap">
            Here&apos;s what&apos;s happening across your venues today.
          </p>
        </div>

        {/* The shared action cluster (src/components/ui/quick-actions.tsx) in
            hub mode: the dashboard is not a module landing, so it keeps its
            five shortcuts. Order, labels and permissions come from page.tsx;
            each pill's chip is its destination's module chip. */}
        <QuickActions hub actions={quickActions} className={HUB_ROW} />
      </header>

      {hero}

      {/* ============================================================ */}
      {/* 2. TOP METRICS BAND: 5 KPI tiles in a row (the shared StatTile) */}
      {/* ============================================================ */}
      {/* The approved grid: five across from lg, as on the original dashboard
          (owner decision 8). The tiles are narrow at the low end of lg: 96px
          inside at 1024px, 124px at about 1166px, 147px at 1279px. Measured
          in Chromium with Geist:
          - Money values wrap at a digit-group comma (breakAtGroups) below
            about 1240-1279px, instead of being cut off.
          - Below about 1166px the tiles show no icon chip. StatTile (R12)
            keeps the label whole: never `truncate`, never a word broken
            mid-word, at least 80px wide. That plus the gap and the 36px chip
            needs 124px, so the chip wraps onto the label band's clipped
            second line. The original card kept its chip there by truncating
            the label ("CASH C…"). "COLLECTED" alone is 70px, so no
            label-plus-chip layout that R12 allows fits the cash tile at
            1024px. Keeping the chip at these widths is an owner call: a
            smaller chip or truncated labels at lg only, or chipless tiles
            from 1024px to about 1166px as now. */}
      <section className={`grid grid-cols-1 gap-3.5 sm:grid-cols-2 ${overdue ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        <TileLink href={canOpen.payments ? `/payments?from=${data.days.monthStart}&to=${today}` : null}>
          <StatTile
            label={`Cash collected · ${IST_MONTH.format(new Date(data.asOf))}`}
            value={breakAtGroups(formattedKpiCurrency(data.kpis.cashCollected.amount))}
            accent="emerald"
            icon={<Wallet className="size-4" />}
            trend={changeTrend(data.kpis.cashCollected.changePercent)}
            className={`h-full ${KPI_TILE}`}
          />
        </TileLink>

        {/* Sold = bookings whose first advance came in this month, each lead
            once (owner, 22 Dec 2026), without GST: the 7 PM report's "closed" rule
            and the target board's "Achieved", which adds amounts typed by hand. */}
        <TileLink href={canOpen.leads ? leadsHref(soldFromTo) : null}>
          <StatTile
            label="Sold this month, without GST"
            value={breakAtGroups(formattedKpiCurrency(data.kpis.sold.amount))}
            accent="brand"
            icon={<Globe className="size-4" />}
            trend={{
              ...changeTrend(data.kpis.sold.changePercent),
              text: `${data.kpis.sold.count} ${data.kpis.sold.count === 1 ? "booking" : "bookings"}${data.kpis.sold.noLead ? ` (${data.kpis.sold.noLead} without a lead)` : ""} · ${changeTrend(data.kpis.sold.changePercent).text}`,
            }}
            className={`h-full ${KPI_TILE}`}
          />
        </TileLink>

        {overdue && (
          <TileLink href={canOpen.collections ? "/collections#overdue" : null}>
            <StatTile
              label="Overdue"
              value={breakAtGroups(formattedKpiCurrency(overdue.overdue))}
              accent="rose"
              icon={<AlertCircle className="size-4" />}
              trend={{
                text: `${overdue.overdueSteps} ${overdue.overdueSteps === 1 ? "payment" : "payments"} overdue`,
                tone: "neutral",
              }}
              className={`h-full ${KPI_TILE}`}
            />
          </TileLink>
        )}

        {/* The tile opens the open leads; its bottom line opens the ones past
            the first-response deadline (two links, never one inside the other). */}
        <div className="relative h-full">
          <TileLink href={canOpen.leads ? leadsHref({ status: OPEN_STATUSES }) : null}>
            <StatTile
              label="Open leads"
              value={data.kpis.openLeads.count}
              accent="blue"
              icon={<Users className="size-4" />}
              trend={canOpen.leads && breached > 0 ? undefined : { text: breached === 0 ? "None past response deadline" : `${breached} past deadline`, tone: "neutral" }}
              className={`h-full ${KPI_TILE}`}
            />
          </TileLink>
          {canOpen.leads && breached > 0 && (
            <Link
              href={leadsHref({ due: "late" })}
              className="absolute bottom-3 left-4 z-10 text-detail font-medium text-muted-foreground underline-offset-2 hover:text-primary hover:underline sm:bottom-4"
            >
              {breached} past deadline
            </Link>
          )}
        </div>

        <TileLink href={canOpen.bookings ? `/bookings/calendar?date=${today}` : null}>
          <StatTile
            label="Events this week"
            value={data.kpis.eventsThisWeek.total}
            accent="indigo"
            icon={<CalendarCheck className="size-4" />}
            trend={{
              text: `${data.kpis.eventsThisWeek.todayCount} today · ${data.kpis.eventsThisWeek.upcomingCount} upcoming`,
              tone: "neutral",
            }}
            className={`h-full ${KPI_TILE}`}
          />
        </TileLink>
      </section>

      {targets}

      {/* ============================================================ */}
      {/* 3. MIDDLE ANALYTICS BAND: Revenue Trend | Lead Pipeline | Bookings Type */}
      {/* ============================================================ */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Card 1: Revenue Trend (5 cols) */}
        <div className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="text-sm sm:text-base font-bold text-foreground tracking-tight">Sold &amp; collected</h2>

            <div className="relative shrink-0">
              <select
                value={timeRange}
                onChange={(e) => setTimeRange(e.target.value)}
                className="no-ring appearance-none rounded-xl border border-border bg-background/80 pl-2 pr-6 py-1 text-meta font-medium text-foreground outline-none focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 ring-0 cursor-pointer shadow-sm hover:bg-muted/90 transition-colors whitespace-nowrap"
              >
                <option value="Last 12 Months" className="bg-background text-foreground">Last 12 Months</option>
                <option value="This Year" className="bg-background text-foreground">This Year</option>
                <option value="Last 6 Months" className="bg-background text-foreground">Last 6 Months</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 size-3 text-muted-foreground" />
            </div>
          </div>

          <div className="h-72 sm:h-[305px] w-full my-auto">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="bookedGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="collectedGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#a855f7" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#a855f7" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#ffffff" strokeOpacity={0.06} vertical={true} horizontal={true} />
                <XAxis dataKey="month" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} dy={4} />
                <YAxis
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => (val === 0 ? "0" : `₹${Math.round(val / 100000)}L`)}
                />
                <Tooltip
                  cursor={{ stroke: "#10b981", strokeWidth: 1.5, strokeDasharray: "3 3" }}
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const item = payload[0].payload as { month: string; monthKey: string; sold: number; collected: number };
                      const y = item.monthKey ? item.monthKey.split("-")[0] : new Date().getFullYear().toString();
                      const formattedMonthYear = `${item.month} ${y}`;
                      return (
                        <div className="rounded-xl border border-border bg-card/95 p-3.5 text-xs text-foreground shadow-2xl backdrop-blur-md min-w-[170px]">
                          <p className="font-semibold text-muted-foreground mb-2 border-b border-border pb-1.5">{formattedMonthYear}</p>
                          <div className="flex items-center justify-between gap-5 py-1">
                            <span className="flex items-center gap-2 text-muted-foreground font-medium">
                              <span className="size-2.5 rounded-full bg-[#10b981] shadow-sm shadow-emerald-500/50" />
                              Sold
                            </span>
                            <span className="font-bold text-foreground font-mono">
                              {formattedKpiCurrency(item.sold)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-5 py-1">
                            <span className="flex items-center gap-2 text-muted-foreground font-medium">
                              <span className="size-2.5 rounded-full bg-[#a855f7] shadow-sm shadow-purple-500/50" />
                              Collected
                            </span>
                            <span className="font-bold text-foreground font-mono">
                              {formattedKpiCurrency(item.collected)}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="sold"
                  name="Sold"
                  stroke="#10b981"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#bookedGrad)"
                  dot={{ r: 3.5, fill: "#10b981", stroke: "#090d16", strokeWidth: 1.5 }}
                  activeDot={{
                    r: 7,
                    fill: "#10b981",
                    stroke: "#ffffff",
                    strokeWidth: 2,
                    cursor: canOpen.leads ? "pointer" : undefined,
                    // recharts passes the hovered point as the second argument
                    onClick: (_: unknown, point: unknown) => openSoldMonth((point as { payload?: { monthKey?: string } } | undefined)?.payload?.monthKey),
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="collected"
                  name="Cash Collected"
                  stroke="#a855f7"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#collectedGrad)"
                  dot={{ r: 3.5, fill: "#a855f7", stroke: "#090d16", strokeWidth: 1.5 }}
                  activeDot={{
                    r: 7,
                    fill: "#a855f7",
                    stroke: "#ffffff",
                    strokeWidth: 2,
                    cursor: canOpen.payments ? "pointer" : undefined,
                    // recharts passes the hovered point as the second argument
                    onClick: (_: unknown, point: unknown) => openCashMonth((point as { payload?: { monthKey?: string } } | undefined)?.payload?.monthKey),
                  }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Bottom Legend */}
          <div className="mt-1 flex flex-col items-center gap-1 pt-1 border-t border-border/50">
            <div className="flex items-center justify-center gap-5 text-meta font-medium">
              <TextLink href={canOpen.leads && chartData.length ? leadsHref({ soldFrom: monthDays(chartData[0]!.monthKey, today).from, soldTo: today }) : null} className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-full bg-[#10b981] shadow-sm shadow-emerald-500/50 shrink-0" />
                Sold (first advance, without GST)
              </TextLink>
              <TextLink href={canOpen.payments && chartData.length ? `/payments?from=${monthDays(chartData[0]!.monthKey, today).from}&to=${today}` : null} className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-full bg-[#a855f7] shadow-sm shadow-purple-500/50 shrink-0" />
                Cash collected
              </TextLink>
            </div>
            {(canOpen.leads || canOpen.payments) && <p className="text-meta text-muted-foreground">Click a point to open that month&apos;s list.</p>}
          </div>
        </div>

        {/* Card 2: Lead Pipeline (4 cols) */}
        <div className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 lg:col-span-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-foreground">Lead Pipeline</h2>
            <div className="relative">
              <select
                value={pipelinePeriod}
                onChange={(e) => setPipelinePeriod(e.target.value as any)}
                className="no-ring appearance-none rounded-xl border border-border bg-background/80 pl-3 pr-7 py-1 text-xs font-medium text-foreground outline-none focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 ring-0 cursor-pointer shadow-sm hover:bg-muted/90 transition-colors"
              >
                <option value="This Month" className="bg-background text-foreground">This Month</option>
                <option value="This Quarter" className="bg-background text-foreground">This Quarter</option>
                <option value="This Year" className="bg-background text-foreground">This Year</option>
                <option value="All Time" className="bg-background text-foreground">All Time</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 my-auto py-2">
            {/* Left Side: Tapered 3D Funnel Graphic */}
            <div className="relative w-32 sm:w-36 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 140 186" className="w-full h-auto max-h-[240px] overflow-visible">
                <defs>
                  <filter id="funnelShadow" x="-20%" y="-10%" width="140%" height="140%">
                    <feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#000000" floodOpacity="0.45" />
                  </filter>
                </defs>
                {FUNNEL_TRAPEZOIDS.map((trap, idx) => {
                  const stg = activeLeadPipeline.stages[idx];
                  const color = stg?.color || trap.defaultColor;
                  return (
                    <path
                      key={trap.stage}
                      d={trap.path}
                      fill={color}
                      filter="url(#funnelShadow)"
                      className={`transition-all duration-300 hover:opacity-90 ${canOpen.leads ? "cursor-pointer" : ""}`}
                      onClick={canOpen.leads ? () => router.push(stageHref(trap.stage, activeLeadPipeline.from)) : undefined}
                    >
                      <title>{`${stg?.label || trap.stage}: ${stg?.count || 0}${trap.stage === "WON" ? "" : ` (${stg?.percentage || 0}%)`}`}</title>
                    </path>
                  );
                })}
              </svg>
            </div>

            {/* Right Side: Stage Rows */}
            <div className="flex flex-col justify-between h-[230px] w-full min-w-0 pl-2">
              {activeLeadPipeline.stages.map((stg) => (
                <TextLink
                  key={stg.stage}
                  href={canOpen.leads ? stageHref(stg.stage, activeLeadPipeline.from) : null}
                  className="flex items-center justify-between gap-2 text-xs py-1 rounded-md -mx-1 px-1"
                >
                  <span className="flex-1 min-w-0 font-medium text-muted-foreground text-xs sm:text-sm truncate">
                    {stg.label}
                  </span>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="font-bold text-foreground text-xs sm:text-sm text-right font-mono min-w-[28px]">
                      {stg.count}
                    </span>
                    <span className="font-medium text-muted-foreground text-xs text-right font-mono min-w-[36px]">
                      {/* Won is not a share of these new leads: many came in earlier. */}
                      {stg.stage === "WON" ? "" : `${stg.percentage}%`}
                    </span>
                  </div>
                </TextLink>
              ))}
            </div>
          </div>
          <p className="mt-2 text-meta text-muted-foreground">
            New leads is every lead that came in this period; each row below counts those that got at least that far.{" "}
            <TextLink href={canOpen.leads ? leadsHref({ createdFrom: activeLeadPipeline.from, createdTo: activeLeadPipeline.from ? today : null, status: "LOST" }) : null} className="font-medium text-foreground">
              {activeLeadPipeline.lost} lost
            </TextLink>
            {" · "}
            <TextLink href={canOpen.leads ? leadsHref({ createdFrom: activeLeadPipeline.from, createdTo: activeLeadPipeline.from ? today : null, status: "NOT_CONNECTED,CONTACT_NOT_CONNECTED" }) : null} className="font-medium text-foreground">
              {activeLeadPipeline.notReached} not reached
            </TextLink>
            . Won counts leads won in this period, whenever they came in.
          </p>
        </div>

        {/* Card 3: Bookings by Event Type (3 cols) */}
        <div className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 lg:col-span-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="text-base font-bold text-foreground">Sold by Event Type</h2>
            <div className="relative">
              <select
                value={eventTypePeriod}
                onChange={(e) => setEventTypePeriod(e.target.value as any)}
                className="no-ring appearance-none rounded-xl border border-border bg-background/80 pl-3 pr-7 py-1 text-xs font-medium text-muted-foreground outline-none focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 ring-0 cursor-pointer"
              >
                <option value="This Month" className="bg-background text-foreground">This Month</option>
                <option value="This Quarter" className="bg-background text-foreground">This Quarter</option>
                <option value="This Year" className="bg-background text-foreground">This Year</option>
                <option value="All Time" className="bg-background text-foreground">All Time</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 size-3 text-muted-foreground" />
            </div>
          </div>

          <div className="flex flex-col items-center justify-center my-auto w-full">
            {/* Donut Chart on Top */}
            <div className="relative size-40 shrink-0 my-1">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={activeBookingsByType.types}
                    dataKey="count"
                    nameKey="type"
                    cx="50%"
                    cy="50%"
                    innerRadius={46}
                    outerRadius={66}
                    paddingAngle={3}
                  >
                    {activeBookingsByType.types.map((entry, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={entry.fill}
                        stroke="transparent"
                        cursor={canOpen.leads ? "pointer" : undefined}
                        onClick={canOpen.leads ? () => router.push(typeHref(entry.key)) : undefined}
                      />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center">
                <span className="text-xl font-bold text-foreground font-mono">{activeBookingsByType.total}</span>
                <span className="text-meta text-muted-foreground font-medium">Sold bookings</span>
              </div>
            </div>

            {/* Legend List Below Chart */}
            <div className="flex flex-col gap-1 w-full mt-2 max-h-48 overflow-y-auto pr-1">
              {activeBookingsByType.types.map((t) => (
                <TextLink key={t.key} href={canOpen.leads ? typeHref(t.key) : null} className="flex items-center justify-between text-xs py-1 border-b border-border/50 last:border-0">
                  <span className="flex items-center gap-2 text-muted-foreground font-medium text-xs truncate min-w-0">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: t.fill }} />
                    {t.type}
                  </span>
                  <span className="font-semibold text-foreground text-xs whitespace-nowrap shrink-0 font-mono ml-2">
                    {t.count} <span className="text-meta text-muted-foreground font-normal">({t.percentage}%)</span>
                  </span>
                </TextLink>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================ */}
      {/* 4. LOWER MIDDLE BAND: Needs You Now | Today's Events | Hall Occupancy */}
      {/* ============================================================ */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Needs You Now (4 cols) */}
        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 h-[380px] lg:col-span-4">
          <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-foreground">Needs You Now</h2>
              <span className="flex items-center gap-1 text-meta font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full ring-1 ring-emerald-500/20">
                <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live
              </span>
            </div>
            <Link
              href="/my-work"
              className="text-detail font-semibold text-purple-400 hover:text-purple-300 transition-colors"
            >
              View all ({attentionItems.length})
            </Link>
          </div>

          <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-3 flex flex-col gap-2.5 mt-1">
            {attentionItems.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">No urgent attention items right now 🎉</p>
            ) : (
              attentionItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2.5 rounded-xl border border-border/50 bg-muted/40 dark:bg-muted/30 p-2.5 transition-all hover:bg-muted/60 dark:hover:bg-muted/50 shrink-0 w-full"
                >
                  <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`text-meta font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md shrink-0 ${item.badge === "URGENT"
                          ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                          : "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                          }`}
                      >
                        {item.badge}
                      </span>
                      <span className="text-xs font-medium text-foreground truncate min-w-0 flex-1">{item.title}</span>
                    </div>
                    <span className="text-meta text-muted-foreground truncate min-w-0">{item.subtitle}</span>
                  </div>

                  <Link
                    href={item.actionHref}
                    className="shrink-0 rounded-xl bg-gradient-to-r from-pink-600 to-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-md transition-transform hover:scale-105 active:scale-95 whitespace-nowrap"
                  >
                    {item.actionLabel}
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Today's Events (4 cols) */}
        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 h-[380px] lg:col-span-4">
          <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
            <h2 className="text-base font-bold text-foreground shrink-0">Events</h2>
            <div className="flex items-center gap-2 shrink-0">
              <div className="relative flex items-center gap-1.5 text-xs font-medium text-foreground bg-muted/80 px-2.5 py-1 rounded-full border border-border hover:border-purple-500/40 transition-colors shadow-sm shrink-0 whitespace-nowrap">
                <button
                  type="button"
                  onClick={handlePrevEventsDate}
                  className="no-ring outline-none hover:text-foreground p-0.5 rounded-full hover:bg-accent text-muted-foreground transition-colors z-10 cursor-pointer"
                  title="Previous day"
                >
                  <ChevronLeft className="size-3.5" />
                </button>

                <div className="relative flex items-center px-1 font-semibold text-foreground whitespace-nowrap">
                  <span className="whitespace-nowrap">{formatDateLabel(eventsDate)}</span>
                  <input
                    type="date"
                    value={eventsDate}
                    onChange={(e) => e.target.value && handleEventsDateChange(e.target.value)}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-20 outline-none no-ring"
                    title="Choose date"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleNextEventsDate}
                  className="no-ring outline-none hover:text-foreground p-0.5 rounded-full hover:bg-accent text-muted-foreground transition-colors z-10 cursor-pointer"
                  title="Next day"
                >
                  <ChevronRight className="size-3.5" />
                </button>
              </div>

              {canOpen.bookings && (
                <Link
                  href={`/bookings/calendar?date=${eventsDate}`}
                  className="text-detail font-semibold text-purple-400 hover:text-purple-300 transition-colors shrink-0 whitespace-nowrap"
                >
                  View all
                </Link>
              )}
            </div>
          </div>

          <div className={`custom-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-3 flex flex-col gap-2.5 mt-1 ${isEventsLoading ? "opacity-40 transition-opacity" : ""}`}>
            {eventsList.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">No events scheduled for {formatDateLabel(eventsDate)}</p>
            ) : (
              eventsList.map((evt) => (
                <MaybeLink
                  key={evt.id}
                  href={(evt.href.startsWith("/leads/") ? canOpen.leads : canOpen.bookings) ? evt.href : null}
                  className="flex items-center justify-between gap-2.5 rounded-xl border border-border/50 bg-muted/40 dark:bg-muted/30 p-2.5 shrink-0 w-full hover:bg-muted/60 dark:hover:bg-muted/50 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span className="text-xs font-bold text-emerald-400 shrink-0">{evt.formattedTime}</span>
                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="text-xs font-bold text-foreground truncate min-w-0">{evt.eventName}</span>
                      <span className="text-meta text-muted-foreground truncate min-w-0">{evt.hall}</span>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 text-meta font-semibold px-2 py-0.5 rounded-full border ${evt.statusTone === "success"
                      ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                      : evt.statusTone === "info"
                        ? "bg-blue-500/15 text-blue-400 border-blue-500/30"
                        : evt.statusTone === "neutral"
                          ? "bg-muted text-muted-foreground border-border"
                          : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                      }`}
                  >
                    {evt.statusBadgeText}
                  </span>
                </MaybeLink>
              ))
            )}
          </div>
        </div>

        {/* Hall Occupancy (4 cols) */}
        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 h-[380px] lg:col-span-4">
          <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
            <h2 className="text-base font-bold text-foreground shrink-0">Hall Occupancy</h2>
            <div className="relative flex items-center gap-1.5 text-xs font-medium text-foreground bg-muted/80 px-2.5 py-1 rounded-full border border-border hover:border-purple-500/40 transition-colors shadow-sm shrink-0 whitespace-nowrap">
              <button
                type="button"
                onClick={handlePrevOccupancyDate}
                className="no-ring outline-none hover:text-foreground p-0.5 rounded-full hover:bg-accent text-muted-foreground transition-colors z-10 cursor-pointer"
                title="Previous day"
              >
                <ChevronLeft className="size-3.5" />
              </button>

              <div className="relative flex items-center px-1 font-semibold text-foreground whitespace-nowrap">
                <span className="whitespace-nowrap">{formatDateLabel(occupancyDate)}</span>
                <input
                  type="date"
                  value={occupancyDate}
                  onChange={(e) => e.target.value && handleOccupancyDateChange(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-20 outline-none no-ring"
                  title="Choose date"
                />
              </div>

              <button
                type="button"
                onClick={handleNextOccupancyDate}
                className="no-ring outline-none hover:text-foreground p-0.5 rounded-full hover:bg-accent text-muted-foreground transition-colors z-10 cursor-pointer"
                title="Next day"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          </div>

          <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-2 w-full mt-1">
            <table className="w-full text-left text-xs text-muted-foreground">
              <thead className="sticky top-0 bg-card z-10">
                <tr className="border-b border-border text-meta font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-2">Hall</th>
                  <th className="py-2 px-1">Morning</th>
                  <th className="py-2 px-1">Evening</th>
                  <th className="py-2 pl-1">Full Day</th>
                </tr>
              </thead>
              <tbody className={`divide-y divide-white/5 ${isOccupancyLoading ? "opacity-40 transition-opacity" : ""}`}>
                {occupancyList.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-muted-foreground">
                      No active venues found
                    </td>
                  </tr>
                ) : (
                  occupancyList.map((h) => (
                    <tr key={h.venueId} className="hover:bg-muted/30">
                      <td className="py-2.5 pr-2 font-medium text-foreground truncate max-w-[100px]">
                        <TextLink href={canOpen.bookings ? `/bookings/calendar?date=${occupancyDate}&venue=${h.venueId}` : null} className="truncate">
                          {h.venueName}
                        </TextLink>
                      </td>
                      <td className="py-2.5 px-1">
                        <HallCellLink cell={h.morning} hue="emerald" freeHref={canOpen.bookings ? `/bookings/calendar?date=${occupancyDate}&venue=${h.venueId}` : null} canOpenBookings={canOpen.bookings} canOpenLeads={canOpen.leads} />
                      </td>
                      <td className="py-2.5 px-1">
                        <HallCellLink cell={h.evening} hue="purple" freeHref={canOpen.bookings ? `/bookings/calendar?date=${occupancyDate}&venue=${h.venueId}` : null} canOpenBookings={canOpen.bookings} canOpenLeads={canOpen.leads} />
                      </td>
                      <td className="py-2.5 pl-1">
                        <HallCellLink cell={h.fullDay} hue="amber" freeHref={canOpen.bookings ? `/bookings/calendar?date=${occupancyDate}&venue=${h.venueId}` : null} canOpenBookings={canOpen.bookings} canOpenLeads={canOpen.leads} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

      </section>

      {/* ============================================================ */}
      {/* 5. BOTTOM BAND: Team Performance (Velos) | Overdue Invoices | Pending Payment Proofs */}
      {/* ============================================================ */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Card 1: Team Performance Velos (5 cols) */}
        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 h-[200px] lg:col-span-5">
          <div className="flex items-center justify-between gap-2 mb-4 shrink-0">
            <h2 className="text-base font-bold text-foreground">Team Performance (Velos)</h2>
            {canOpen.performance && (
              <Link
                href="/performance/velos"
                className="text-detail font-semibold text-purple-400 hover:text-purple-300 transition-colors shrink-0"
              >
                View leaderboard
              </Link>
            )}
          </div>

          <div className="flex-1 min-h-0 flex items-center w-full overflow-hidden">
            {data.velosLeaderboard.length === 0 ? (
              <p className="text-xs text-muted-foreground mx-auto">No leaderboard activity yet</p>
            ) : (
              (() => {
                const winner = data.velosLeaderboard[0];
                const others = data.velosLeaderboard.slice(1, 5);
                return (
                  <div className="flex items-center gap-4 w-full">
                    {/* Left Side: #1 Featured Leader */}
                    {winner && (
                      <MaybeLink href={canOpen.performance ? "/performance/velos" : null} className="flex items-center gap-3 shrink-0 rounded-lg hover:bg-muted/40">
                        {/* Avatar with gold ring */}
                        <div className="relative shrink-0">
                          <div className="size-14 rounded-full bg-gradient-to-tr from-amber-500 via-yellow-400 to-amber-200 p-[2.5px] shadow-lg shadow-amber-500/40">
                            {winner.image ? (
                              <img src={winner.image} alt={winner.name} className="size-full rounded-full object-cover" />
                            ) : (
                              <div className="size-full rounded-full bg-background flex items-center justify-center text-sm font-black text-amber-300 uppercase">
                                {winner.name.substring(0, 2)}
                              </div>
                            )}
                          </div>
                        </div>
                        {/* Info */}
                        <div className="flex flex-col gap-0.5">
                          <span className="text-meta font-extrabold text-amber-400 tracking-wider leading-none">#1</span>
                          <span className="text-sm font-bold text-foreground leading-tight whitespace-nowrap">{winner.name}</span>
                          <span className="text-sm font-extrabold text-emerald-400 flex items-center gap-1 font-mono whitespace-nowrap">
                            {winner.points.toLocaleString("en-IN")} pts
                            <TrendingUp className="size-3.5 text-emerald-400 shrink-0" />
                          </span>
                        </div>
                      </MaybeLink>
                    )}

                    {/* Divider */}
                    <div className="h-14 w-px bg-border shrink-0" />

                    {/* Right Side: Ranks #2 to #5 — equal flex columns */}
                    <div className="flex flex-1 items-center justify-around gap-2 min-w-0">
                      {others.map((user) => {
                        const badgeColors =
                          user.rank === 2
                            ? "bg-blue-600 text-white"
                            : user.rank === 3
                              ? "bg-amber-700 text-amber-100"
                              : "bg-slate-700 text-white";

                        return (
                          <MaybeLink key={user.userId} href={canOpen.performance ? "/performance/velos" : null} className="flex flex-col items-center text-center gap-1 flex-1 min-w-0 rounded-lg hover:bg-muted/40">
                            {/* Avatar */}
                            <div className="relative shrink-0">
                              <div className="size-11 rounded-full bg-muted border border-border flex items-center justify-center overflow-hidden shadow-md">
                                {user.image ? (
                                  <img src={user.image} alt={user.name} className="size-full object-cover" />
                                ) : (
                                  <span className="text-xs font-bold text-foreground uppercase">
                                    {user.name.substring(0, 2)}
                                  </span>
                                )}
                              </div>
                              {/* Rank badge — bottom-left of avatar */}
                              <span className={`absolute -bottom-1 -left-0.5 flex items-center justify-center text-meta leading-none font-extrabold min-w-5 h-4 px-1 rounded-full shadow ${badgeColors}`}>
                                #{user.rank}
                              </span>
                            </div>
                            {/* Name */}
                            <span className="text-meta font-semibold text-foreground whitespace-nowrap">
                              {user.name.split(" ")[0]}
                            </span>
                            {/* Points */}
                            <span className="text-meta tracking-normal font-bold text-muted-foreground font-mono whitespace-nowrap">
                              {user.points.toLocaleString("en-IN")} pts
                            </span>
                          </MaybeLink>
                        );
                      })}
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>

        {/* Card 2: Receivables & Overdue Invoices (4 cols) */}
        {collections && (
        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 h-[200px] lg:col-span-4">
          <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
            <h2 className="text-base font-bold text-foreground">Overdue payments</h2>
            {canOpen.collections && (
              <Link
                href="/collections#overdue"
                className="text-detail font-semibold text-purple-400 hover:text-purple-300 transition-colors"
              >
                View all ({overdueRows.length})
              </Link>
            )}
          </div>

          <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-3 flex flex-col gap-2 mt-1">
            {overdueRows.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">Nothing is overdue 👍</p>
            ) : (
              overdueRows.slice(0, 5).map((r) => (
                <Link
                  key={`${r.invoiceId}:${r.dueKey}`}
                  href={`/invoices/${r.invoiceId}`}
                  className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-border/50 last:border-0 shrink-0 w-full rounded-md hover:bg-muted/40"
                >
                  <div className="flex-1 min-w-0 flex items-center gap-2">
                    <span className="font-bold text-foreground shrink-0">{formatCurrency(r.unpaid)}</span>
                    <span className="text-muted-foreground truncate min-w-0 flex-1">{r.customer ?? r.invoiceNumber}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-meta text-muted-foreground whitespace-nowrap">{r.invoiceNumber}</span>
                    <span className="px-2 py-0.5 rounded-full text-meta font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30 whitespace-nowrap">
                      {r.daysOverdue} {r.daysOverdue === 1 ? "day" : "days"} late
                    </span>
                  </div>
                </Link>
              ))
            )}
          </div>
        </div>
        )}

        <div className="flex flex-col rounded-2xl border border-border bg-card p-5 h-[200px] lg:col-span-3">
          <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
            <h2 className="text-base font-bold text-foreground">Pending Payment Proofs</h2>
            <Link
              href="/payments"
              className="text-detail font-semibold text-purple-400 hover:text-purple-300 transition-colors"
            >
              View all ({data.pendingPaymentProofs.length})
            </Link>
          </div>

          <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-3 flex flex-col gap-2 mt-1">
            {data.pendingPaymentProofs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">All payment proofs verified 👍</p>
            ) : (
              data.pendingPaymentProofs.map((proof) => (
                <div key={proof.id} className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-border/50 last:border-0 shrink-0 w-full">
                  <div className="flex-1 min-w-0 flex flex-col">
                    <span className="font-bold text-foreground truncate min-w-0">{proof.clientName}</span>
                    <span className="text-meta text-muted-foreground truncate min-w-0">{proof.uploadedAgo}</span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-bold text-emerald-400 whitespace-nowrap">{formatCurrency(proof.amount)}</span>
                    <Link
                      href="/payments"
                      className="rounded-xl bg-rose-600/80 hover:bg-rose-600 px-3 py-1 text-xs font-semibold text-white shadow transition-all whitespace-nowrap"
                    >
                      Verify
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

/** Text that opens a list when it has one to open; plain text otherwise. */
function TextLink({ href, className, children }: { href: string | null; className?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={`${className ?? ""} hover:text-primary hover:underline underline-offset-2`}>
      {children}
    </Link>
  ) : (
    <span className={className}>{children}</span>
  );
}

const HALL_HUE: Readonly<Record<string, string>> = {
  emerald: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  purple: "bg-purple-500/20 text-purple-300 border-purple-500/30",
  amber: "bg-amber-500/20 text-amber-300 border-amber-500/30",
};

/**
 * One slot of the hall grid: Booked opens the booking, Won (sold, slot not
 * blocked) opens the lead, Available opens the calendar on that hall and day.
 */
function HallCellLink({
  cell,
  hue,
  freeHref,
  canOpenBookings,
  canOpenLeads,
}: {
  cell: DashboardFullData["hallOccupancy"][number]["morning"];
  hue: "emerald" | "purple" | "amber";
  freeHref: string | null;
  canOpenBookings: boolean;
  canOpenLeads: boolean;
}) {
  const free = cell.status === "FREE";
  const won = cell.status === "WON";
  const href = free ? freeHref : won ? (canOpenLeads && cell.leadId ? `/leads/${cell.leadId}` : null) : canOpenBookings && cell.bookingId ? `/bookings/${cell.bookingId}` : freeHref;
  const look = free
    ? "bg-muted/50 text-muted-foreground border-border/50"
    : won
      ? "bg-orange-500/15 text-orange-300 border-orange-500/40 border-dashed font-semibold"
      : `${HALL_HUE[hue]} font-semibold shadow-sm`;
  const text = free ? "Available" : won ? "Won" : "Booked";
  const className = `inline-block px-1.5 py-1 rounded-lg text-meta font-medium border ${look}`;
  return href ? (
    <Link href={href} className={`${className} hover:brightness-125`} title={cell.label || undefined}>
      {text}
    </Link>
  ) : (
    <span className={className} title={cell.label || undefined}>
      {text}
    </span>
  );
}

/** A link where the person may open the page; the same box without a link otherwise. */
function MaybeLink({ href, className, children }: { href: string | null; className?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={className}>
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );
}

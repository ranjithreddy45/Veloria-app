"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Wallet,
  Globe,
  AlertCircle,
  Users,
  CalendarCheck,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ArrowUpRight,
  BellRing,
  Clock,
  FileText,
  Percent,
  PhoneCall,
  type LucideIcon,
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
import { useRememberedState } from "@/hooks/use-remembered-state";
import { useRouter } from "next/navigation";
import type { CollectionsData } from "@/lib/finance/collections.server";
import { gameMoney } from "@/lib/crm/dashboard-game";
import type { MarginSummary } from "@/lib/finance/sales-margin";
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
  /** The game plan and who needs a push: the left column under the tiles. */
  plan?: React.ReactNode;
  /** More for the right column, under Needs you now and Events (a salesperson's "Close today"). */
  side?: React.ReactNode;
  /** The race, quests, closures and collections, under the plan. */
  targets?: React.ReactNode;
  /** Margin on the month's bookings; null = this person does not see it. */
  margin?: MarginSummary | null;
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
const IST_HOUR = new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" });

/** The greeting for the hour in IST; it used to say "Good afternoon" at any hour. */
function greetingFor(asOf: string) {
  const hour = Number(IST_HOUR.format(new Date(asOf)));
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** The tile row is as many across as there are tiles, from xl. */
const KPI_COLS: Readonly<Record<number, string>> = { 4: "xl:grid-cols-4", 5: "xl:grid-cols-5", 6: "xl:grid-cols-6" };

/** Events listed before "All N events". */
const EVENTS_SHOWN = 6;

const EVENT_TONE: Readonly<Record<DashboardFullData["todaysEvents"][number]["statusTone"], string>> = {
  success: "border-emerald-500/30 bg-emerald-500/14 text-emerald-800 dark:text-emerald-300",
  info: "border-blue-500/30 bg-blue-500/14 text-blue-800 dark:text-blue-300",
  neutral: "border-border bg-muted text-muted-foreground",
  warning: "border-amber-500/30 bg-amber-500/16 text-amber-800 dark:text-amber-300",
};

// Each tile carries its own colour: a filled icon chip, a soft wash of the same
// hue from the top left, and a tinted edge. The figures stay in ink.
const KPI_HUE: Readonly<Record<string, { chip: string; line: string; wash: string }>> = {
  emerald: { chip: "bg-emerald-600 text-white", line: "text-emerald-500", wash: "border-emerald-500/25 from-emerald-500/14" },
  brand: { chip: "bg-primary text-primary-foreground", line: "text-primary", wash: "border-primary/25 from-primary/12" },
  teal: { chip: "bg-teal-600 text-white", line: "text-teal-500", wash: "border-teal-500/25 from-teal-500/14" },
  rose: { chip: "bg-rose-600 text-white", line: "text-rose-500", wash: "border-rose-500/25 from-rose-500/14" },
  blue: { chip: "bg-blue-600 text-white", line: "text-blue-500", wash: "border-blue-500/25 from-blue-500/14" },
  indigo: { chip: "bg-indigo-600 text-white", line: "text-indigo-500", wash: "border-indigo-500/25 from-indigo-500/14" },
};

/**
 * One figure of the month. The value is short ("₹27.2 L"); `exact` is the whole
 * figure, in the tooltip. `spark` is a real series (the last twelve months);
 * a tile with no stored history shows no line rather than a drawn one.
 */
function Kpi({
  href,
  hue,
  icon: Icon,
  label,
  value,
  exact,
  spark,
  change,
  foot,
  footTone,
}: {
  href: string | null;
  hue: keyof typeof KPI_HUE;
  icon: LucideIcon;
  label: string;
  value: string;
  exact?: string;
  spark?: number[];
  /** Change on last month, in percent. */
  change?: number;
  foot: string;
  footTone?: "bad";
}) {
  const look = KPI_HUE[hue]!;
  const body = (
    <>
      <span className="flex items-center gap-2.5">
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl shadow-sm ${look.chip}`} aria-hidden>
          <Icon className="size-[18px]" />
        </span>
        <span className="min-w-0 text-detail font-semibold leading-snug text-muted-foreground">{label}</span>
      </span>
      <span className="mt-3 flex items-end justify-between gap-2">
        <span className="numeric whitespace-nowrap text-[26px] font-bold leading-none tracking-[-0.02em] text-foreground" title={exact}>
          {value}
        </span>
        {spark && spark.some((v) => v > 0) && <Sparkline values={spark} className={look.line} />}
      </span>
      <span className="mt-2.5 flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-1 text-detail">
        {change !== undefined && (
          <span
            className={`numeric rounded-md px-1.5 py-0.5 font-bold ${change > 0 ? "bg-emerald-500/14 text-emerald-800 dark:text-emerald-300" : change < 0 ? "bg-rose-500/14 text-rose-800 dark:text-rose-300" : "bg-muted text-muted-foreground"}`}
          >
            {change > 0 ? "+" : change < 0 ? "−" : ""}
            {Math.abs(change)}%
          </span>
        )}
        <span className={footTone === "bad" ? "font-semibold text-rose-700 dark:text-rose-300" : "text-muted-foreground"}>{foot}</span>
      </span>
    </>
  );
  const cls = `flex h-full min-w-0 flex-col rounded-2xl border bg-card bg-gradient-to-br ${look.wash} via-transparent to-transparent p-3.5 shadow-card sm:p-4`;
  return href ? (
    <Link href={href} className={`${cls} outline-none transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary/60`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** A small line of the last twelve months. Decorative: the figures are in "More numbers". */
function Sparkline({ values, className }: { values: number[]; className: string }) {
  const W = 56;
  const H = 24;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * W).toFixed(1)},${(H - 2 - ((v - min) / span) * (H - 4)).toFixed(1)}`).join(" ");
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className={`shrink-0 ${className}`} aria-hidden>
      <title>Last 12 months</title>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const late = (days: number | undefined) => (days ? `${days} ${days === 1 ? "day" : "days"} late` : "late");

/**
 * How one "Needs you now" row reads for this viewer. The verb says what the
 * button does for them: only the lead's holder is told to respond; anyone else
 * opens the lead, and the line says whose move it is. Nothing is sent.
 */
function attentionRow(item: DashboardFullData["attentionItems"][number], viewerId: string): { icon: LucideIcon; chip: string; title: string; sub: string; verb: string } {
  if (item.actionType === "respond") {
    const chip = "bg-rose-500/14 text-rose-700 dark:text-rose-300";
    const title = item.name ?? item.title;
    if (item.ownerId && item.ownerId === viewerId) return { icon: PhoneCall, chip, title, sub: `Your lead · first response ${late(item.daysLate)}`, verb: "Respond" };
    if (item.ownerName) return { icon: PhoneCall, chip, title, sub: `${first(item.ownerName)} has not responded · ${late(item.daysLate)}`, verb: "Open lead" };
    return { icon: PhoneCall, chip, title, sub: `Nobody holds this lead · ${late(item.daysLate)}`, verb: "Assign" };
  }
  if (item.actionType === "review") {
    return {
      icon: FileText,
      chip: "bg-indigo-500/14 text-indigo-700 dark:text-indigo-300",
      title: item.name ?? item.title,
      sub: item.amount !== undefined ? `Quotation to approve · ${formatINR(item.amount)}${item.raisedBy ? ` · from ${first(item.raisedBy)}` : ""}` : item.subtitle,
      verb: "Review",
    };
  }
  return { icon: Clock, chip: "bg-amber-500/16 text-amber-700 dark:text-amber-300", title: item.title, sub: item.subtitle, verb: item.actionLabel };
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

export function FullDashboardView({ data, quickActions, canOpen, collections, hero, plan, side, targets, margin = null }: FullDashboardViewProps) {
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
  // The slower numbers at the foot of the page stay closed until asked for.
  const [moreOpen, setMoreOpen] = useRememberedState<boolean>("full-dashboard:more-open", false, { accept: (v) => typeof v === "boolean" });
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
      title: `${formatINR(r.unpaid)} overdue`,
      subtitle: `${r.customer ?? r.invoiceNumber} · ${r.step} · ${r.daysOverdue} ${r.daysOverdue === 1 ? "day" : "days"} late`,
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
  const kpiCount = 4 + (margin ? 1 : 0) + (overdue ? 1 : 0);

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
      {/* 2. The month in six figures. Money is short here (the exact rupees */}
      {/*    are in each tile's tooltip and on the list it opens).           */}
      {/* ============================================================ */}
      <section aria-label="This month in figures" className={`grid grid-cols-2 gap-3 lg:grid-cols-3 ${KPI_COLS[kpiCount] ?? "xl:grid-cols-4"}`}>
        <Kpi
          href={canOpen.payments ? `/payments?from=${data.days.monthStart}&to=${today}` : null}
          hue="emerald"
          icon={Wallet}
          label="Cash collected"
          value={gameMoney(data.kpis.cashCollected.amount)}
          exact={formattedKpiCurrency(data.kpis.cashCollected.amount)}
          spark={data.revenueTrend.map((m) => m.collected)}
          change={data.kpis.cashCollected.changePercent}
          foot="vs last month"
        />
        {/* Sold = bookings whose first advance came in this month, each lead
            once (owner, 22 Dec 2026), without GST: the 7 PM report's "closed" rule
            and the target board's "Achieved", which adds amounts typed by hand. */}
        <Kpi
          href={canOpen.leads ? leadsHref(soldFromTo) : null}
          hue="brand"
          icon={Globe}
          label="Sold, without GST"
          value={gameMoney(data.kpis.sold.amount)}
          exact={formattedKpiCurrency(data.kpis.sold.amount)}
          spark={data.revenueTrend.map((m) => m.sold)}
          change={data.kpis.sold.changePercent}
          foot={`${data.kpis.sold.count} ${data.kpis.sold.count === 1 ? "booking" : "bookings"}${data.kpis.sold.noLead ? ` (${data.kpis.sold.noLead} without a lead)` : ""}`}
        />
        {/* Margin (owner, 19 Dec 2026: margin, not revenue): what is left of
            the month's bookings after vendor and hall cost, over the bookings
            whose cost is fully known. The same figure as the Sales dashboard. */}
        {margin && (
          <Kpi
            href={`/finance/costs?month=${data.days.monthStart.slice(0, 7)}`}
            hue="teal"
            icon={Percent}
            label="Margin"
            value={margin.costed === 0 ? "—" : gameMoney(margin.margin)}
            exact={margin.costed === 0 ? undefined : `${formattedKpiCurrency(margin.margin)} on ${formattedKpiCurrency(margin.revenue)}, before GST`}
            foot={
              margin.costed === 0
                ? margin.bookings === 0
                  ? "Nothing closed yet"
                  : `No full cost on any of the ${margin.bookings} ${margin.bookings === 1 ? "booking" : "bookings"}`
                : `${margin.pct ?? 0}% margin${margin.bookings > margin.costed ? ` · ${margin.bookings - margin.costed} of ${margin.bookings} have no cost yet` : " · every booking costed"}`
            }
          />
        )}
        {overdue && (
          <Kpi
            href={canOpen.collections ? "/collections#overdue" : null}
            hue="rose"
            icon={AlertCircle}
            label="Overdue"
            value={gameMoney(overdue.overdue)}
            exact={formattedKpiCurrency(overdue.overdue)}
            foot={`${overdue.overdueSteps} ${overdue.overdueSteps === 1 ? "payment" : "payments"} overdue`}
            footTone={overdue.overdueSteps > 0 ? "bad" : undefined}
          />
        )}
        {/* The tile opens the open leads; its bottom line opens the ones past
            the first-response deadline (two links, never one inside the other). */}
        <div className="relative h-full">
          <Kpi
            href={canOpen.leads ? leadsHref({ status: OPEN_STATUSES }) : null}
            hue="blue"
            icon={Users}
            label="Open leads"
            value={data.kpis.openLeads.count.toLocaleString("en-IN")}
            foot={canOpen.leads && breached > 0 ? "\u00a0" : breached === 0 ? "None past response deadline" : `${breached} past deadline`}
            footTone={breached > 0 ? "bad" : undefined}
          />
          {canOpen.leads && breached > 0 && (
            <Link href={leadsHref({ due: "late" })} className="absolute bottom-2 left-3 z-10 inline-flex min-h-8 items-center rounded-md px-1 text-detail font-semibold text-rose-700 underline-offset-2 hover:underline dark:text-rose-300">
              {breached} past deadline
            </Link>
          )}
        </div>
        <Kpi
          href={canOpen.bookings ? `/bookings/calendar?date=${today}` : null}
          hue="indigo"
          icon={CalendarCheck}
          label="Events this week"
          value={data.kpis.eventsThisWeek.total.toLocaleString("en-IN")}
          foot={`${data.kpis.eventsThisWeek.todayCount} today · ${data.kpis.eventsThisWeek.upcomingCount} upcoming`}
        />
      </section>

      {/* ============================================================ */}
      {/* 3. What to do: the game plan on the left; what is waiting on  */}
      {/*    this person, and today's events, on the right.             */}
      {/* ============================================================ */}
      <section className={plan ? "grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,400px)] xl:items-start" : "grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start"}>
        {plan && <div className="flex min-w-0 flex-col gap-5">{plan}</div>}
        <div className={plan ? "flex min-w-0 flex-col gap-5" : "contents"}>
          {/* Needs you now */}
          <div className="flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 sm:p-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2.5 text-copy font-bold text-foreground">
                <span className="flex size-9 items-center justify-center rounded-xl bg-rose-500/14 text-rose-700 dark:text-rose-300" aria-hidden>
                  <BellRing className="size-[18px]" />
                </span>
                Needs you now
                {attentionItems.length > 0 && <span className="numeric rounded-full bg-rose-500/14 px-2 py-0.5 text-detail font-bold text-rose-800 dark:text-rose-300">{attentionItems.length}</span>}
              </h2>
              <Link href="/my-work" className="inline-flex min-h-10 items-center gap-1 text-body font-semibold text-primary hover:underline">
                View all
                <ArrowUpRight className="size-4" aria-hidden />
              </Link>
            </div>
            {attentionItems.length === 0 ? (
              <p className="py-6 text-center text-body text-muted-foreground">Nothing is waiting on you right now.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border/60">
                {attentionItems.map((item) => {
                  const row = attentionRow(item, data.user.id);
                  const Icon = row.icon;
                  return (
                    <li key={item.id} className="flex min-h-14 items-center gap-3 py-2">
                      <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${row.chip}`} aria-hidden>
                        <Icon className="size-[18px]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="numeric block truncate text-copy font-semibold text-foreground" title={row.title}>
                          {row.title}
                        </span>
                        <span className="numeric line-clamp-2 text-detail leading-snug text-muted-foreground" title={row.sub}>
                          {row.sub}
                        </span>
                      </span>
                      <Link
                        href={item.actionHref}
                        className="inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-xl border border-border bg-background px-3 text-body font-semibold text-primary shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                      >
                        {row.verb}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Events of one day */}
          <div className="flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 sm:p-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2.5 text-copy font-bold text-foreground">
                <span className="flex size-9 items-center justify-center rounded-xl bg-indigo-500/14 text-indigo-700 dark:text-indigo-300" aria-hidden>
                  <CalendarCheck className="size-[18px]" />
                </span>
                Events
              </h2>
              <div className="relative flex items-center rounded-xl border border-border bg-background text-body font-semibold text-foreground shadow-sm">
                <button type="button" onClick={handlePrevEventsDate} className="flex size-10 items-center justify-center rounded-l-xl text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60" aria-label="Previous day">
                  <ChevronLeft className="size-4" />
                </button>
                <div className="relative flex min-h-10 items-center px-1.5">
                  <span className="whitespace-nowrap">{formatDateLabel(eventsDate)}</span>
                  <input type="date" value={eventsDate} onChange={(e) => e.target.value && handleEventsDateChange(e.target.value)} className="absolute inset-0 z-20 h-full w-full cursor-pointer opacity-0 outline-none no-ring" title="Choose date" aria-label="Choose a day" />
                </div>
                <button type="button" onClick={handleNextEventsDate} className="flex size-10 items-center justify-center rounded-r-xl text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60" aria-label="Next day">
                  <ChevronRight className="size-4" />
                </button>
              </div>
            </div>
            <div className={isEventsLoading ? "opacity-40 transition-opacity" : ""}>
              {eventsList.length === 0 ? (
                <p className="py-6 text-center text-body text-muted-foreground">No events on {formatDateLabel(eventsDate).toLowerCase() === "today" ? "today's calendar" : formatDateLabel(eventsDate)}.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border/60">
                  {eventsList.slice(0, EVENTS_SHOWN).map((evt) => (
                    <li key={evt.id}>
                      <MaybeLink
                        href={(evt.href.startsWith("/leads/") ? canOpen.leads : canOpen.bookings) ? evt.href : null}
                        className="-mx-2 flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-primary/60"
                      >
                        <span className="numeric flex w-[68px] shrink-0 flex-col items-center justify-center rounded-xl bg-emerald-500/12 px-1.5 py-1.5 text-center text-detail font-bold leading-tight text-emerald-800 dark:text-emerald-300">{evt.formattedTime}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-copy font-semibold text-foreground">{evt.eventName}</span>
                          <span className="block truncate text-detail text-muted-foreground">{evt.hall}</span>
                          <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-detail font-semibold ${EVENT_TONE[evt.statusTone]}`}>{evt.statusBadgeText}</span>
                        </span>
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      </MaybeLink>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {canOpen.bookings && (
              <div className="mt-2 border-t border-border/60 pt-2">
                <Link href={`/bookings/calendar?date=${eventsDate}`} className="inline-flex min-h-10 items-center gap-1 text-body font-semibold text-primary hover:underline">
                  {eventsList.length > EVENTS_SHOWN ? `All ${eventsList.length} events` : "All events"}
                  <ArrowUpRight className="size-4" aria-hidden />
                </Link>
              </div>
            )}
          </div>

          {/* Hall occupancy of one day */}
          <div className="flex max-h-[380px] min-w-0 flex-col rounded-2xl border border-border bg-card p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
              <h2 className="shrink-0 text-copy font-bold text-foreground">Hall occupancy</h2>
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
                        <td className="max-w-[150px] py-2.5 pr-2 font-medium leading-snug text-foreground">
                          <TextLink href={canOpen.bookings ? `/bookings/calendar?date=${occupancyDate}&venue=${h.venueId}` : null} className="break-words">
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

          {side}
        </div>
      </section>

      {targets}

      {/* ============================================================ */}
      {/* 5. The slower numbers: closed until asked for, so the page    */}
      {/*    ends at Collections on a normal day (remembered per person).*/}
      {/* ============================================================ */}
      <section id="more-numbers" aria-label="More numbers" className="flex scroll-mt-24 flex-col gap-5">
        <button
          type="button"
          onClick={() => setMoreOpen(!moreOpen)}
          aria-expanded={moreOpen}
          className="flex min-h-14 w-full items-center justify-between gap-4 rounded-2xl border border-border bg-card px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-primary/60 sm:px-5"
        >
          <span className="min-w-0">
            <span className="block text-copy font-bold text-foreground">{moreOpen ? "Hide the other numbers" : "More numbers"}</span>
            <span className="block text-body text-muted-foreground">
              Sold and collected by month · Lead pipeline · Sold by event type · Payment proofs
              {data.pendingPaymentProofs.length > 0 && <b className="font-semibold text-foreground"> ({data.pendingPaymentProofs.length} waiting)</b>}
            </span>
          </span>
          <ChevronDown className={`size-5 shrink-0 text-muted-foreground transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
        </button>

        {moreOpen && (
          <>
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

            <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="flex flex-col rounded-2xl border border-border bg-card p-5 max-h-[380px] lg:col-span-12">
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
          </>
        )}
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

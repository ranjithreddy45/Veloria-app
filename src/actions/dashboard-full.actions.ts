"use server";

import { auth } from "@/../auth";
import { SLA_WATCHED_STATUSES } from "@/lib/crm/sla-statuses";
import { hasPermission } from "@/lib/permissions";
import { isStaffRole, isVenueScopedRole } from "@/lib/roles";
import { prisma } from "@/lib/prisma";
import { serialize, type Serialized } from "@/lib/utils";
import { subMonths, format } from "date-fns";
import { istDayWindow, istMonthWindow, istWeekWindow } from "@/lib/home/ist";
import { getAvailabilityGrid, type VenueRow } from "@/actions/availability.actions";
import { getLeaderboard } from "@/actions/velos.actions";
import { closedDays } from "@/lib/crm/closed-days.server";
import { countWonIn } from "@/lib/crm/won-period";
import { advancesBetween, closedLeads, type Advance } from "@/lib/crm/advances.server";
import { findLapsedHoldIds } from "@/lib/holds/release-lapsed-holds";
import { wonEventsWithoutBooking, type WonEvent } from "@/lib/crm/won-events.server";
import { istDayKey } from "@/lib/crm/ist-month";
import { OCCASION_NONE, occasionKey, occasionLabel } from "@/lib/crm/occasion";

// ============================================================
// Types for Full Pixel-Perfect Dashboard
// ============================================================

export type DashboardFullData = {
  user: {
    id: string;
    name: string;
    role: string;
  };
  asOf: string;
  todayFormatted: string;

  // 1. Top 5 KPI Metrics
  kpis: {
    cashCollected: {
      amount: number;
      changePercent: number;
    };
    /**
     * Sold this month: bookings counted in the month of their FIRST advance,
     * each lead once (owner, 22 Dec 2026: the same rule as the 7 PM report and
     * the target board, so leads back-filled as Won don't inflate the month).
     */
    sold: {
      amount: number;
      count: number;
      /** Of `count`: paid invoices with no lead behind them, so not in the leads list it opens. */
      noLead: number;
      changePercent: number;
    };
    openLeads: {
      count: number;
      breachedCount: number;
    };
    eventsThisWeek: {
      total: number;
      todayCount: number;
      upcomingCount: number;
    };
  };

  // 2. Revenue Trend (12 Months)
  /** India day keys the links are built from. */
  days: {
    today: string;
    monthStart: string;
    lastMonthStart: string;
    lastMonthEnd: string;
    weekStart: string;
    weekEnd: string;
  };

  revenueTrend: Array<{
    monthKey: string;
    month: string;
    /** Value of the bookings sold that month (first advance in the month). */
    sold: number;
    collected: number;
  }>;

  // 3. Lead Pipeline (by Period)
  leadPipeline: Record<
    "This Month" | "This Quarter" | "This Year" | "All Time",
    {
      total: number;
      /** First India day of the period; null = all time. */
      from: string | null;
      /** Came in this period and since lost / never reached. */
      lost: number;
      notReached: number;
      stages: Array<{
        stage: string;
        label: string;
        count: number;
        percentage: number;
        color: string;
      }>;
    }
  >;

  // 4. Bookings by Event Type (by Period)
  /** Bookings sold in the period (first advance), by occasion. */
  bookingsByType: Record<
    "This Month" | "This Quarter" | "This Year" | "All Time",
    {
      total: number;
      from: string | null;
      types: Array<{
        type: string;
        /** The occasion key for the leads list's ?occasion= filter. */
        key: string;
        count: number;
        percentage: number;
        fill: string;
      }>;
    }
  >;

  // 5. Needs You Now (Attention Feed)
  attentionItems: Array<{
    id: string;
    badge: "URGENT" | "TODAY" | "WARNING";
    title: string;
    subtitle: string;
    actionLabel: string;
    actionHref: string;
    actionType: "respond" | "reminder" | "review";
    /** The customer the row is about, where there is one. */
    name?: string;
    /** Who holds the lead (first-response rows), so the row can say whose move it is. */
    ownerId?: string | null;
    ownerName?: string | null;
    /** Whole days past the deadline (first-response rows). */
    daysLate?: number;
    /** Quotation rows: the total, with GST, and who raised it. */
    amount?: number;
    raisedBy?: string | null;
  }>;

  // 6. Today's Events
  todaysEvents: Array<{
    id: string;
    /** Where the row opens: the booking, or the won lead when no slot is blocked yet. */
    href: string;
    bookingNumber: string;
    eventName: string;
    timeSlot: string;
    formattedTime: string;
    hall: string;
    guestCount: number;
    status: string;
    statusBadgeText: string;
    statusTone: "success" | "info" | "warning" | "neutral";
    image: string;
  }>;

  // 7. Hall Occupancy Today
  hallOccupancy: HallRow[];

  // 8. Team Performance (Velos)
  velosLeaderboard: Array<{
    userId: string;
    name: string;
    image: string | null;
    points: number;
    rank: number;
  }>;

  // 9. Receivables & Overdue Invoices
  // 10. Pending Payment Proofs
  pendingPaymentProofs: Array<{
    id: string;
    clientName: string;
    amount: number;
    uploadedAgo: string;
    receiptUrl: string | null;
  }>;
};

/** One slot of the hall grid. WON = sold, slot not blocked yet (leadId set). */
export type HallCell = { status: string; label: string | null; bookingId: string | null; leadId?: string | null };
export type HallRow = { venueId: string; venueName: string; morning: HallCell; evening: HallCell; fullDay: HallCell };

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function istNow(): Date {
  return new Date(Date.now() + IST_OFFSET_MS);
}

function istStartOfMonth(istShifted: Date): Date {
  const y = istShifted.getUTCFullYear();
  const m = istShifted.getUTCMonth();
  return new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
}

const EVENT_TYPE_COLORS: Record<string, string> = {
  Wedding: "#ec4899",            // Pink
  Reception: "#a855f7",          // Purple
  "Corporate Event": "#3b82f6",  // Blue
  Corporate: "#3b82f6",          // Blue
  "Birthday Party": "#f59e0b",   // Amber
  Birthday: "#f59e0b",           // Amber
  "1st Birthday": "#f59e0b",     // Amber
  "1 st Birthday": "#f59e0b",    // Amber
  "Son's Birthday": "#f59e0b",   // Amber
  Anniversary: "#ef4444",        // Red
  Engagement: "#06b6d4",         // Cyan
  "Daughter Engagement": "#06b6d4", // Cyan
  "Baby Shower": "#10b981",      // Emerald
  Haldi: "#eab308",              // Yellow
  "Half Saree": "#8b5cf6",       // Violet
  "Get Together": "#14b8a6",     // Teal
  "Social Gathering": "#8b5cf6", // Indigo
  Event: "#6366f1",              // Royal Indigo
  Other: "#64748b",              // Slate
  Others: "#64748b",             // Slate
};

const PIPELINE_STAGE_COLORS: Record<string, string> = {
  NEW: "#6366f1",         // Indigo / Royal Blue
  CONTACTED: "#38bdf8",   // Bright Cyan / Sky Blue
  QUALIFIED: "#a855f7",   // Violet / Light Purple
  PROPOSAL_SENT: "#8b5cf6", // Deep Purple
  NEGOTIATION: "#f97316", // Coral Orange
  WON: "#10b981",         // Emerald Green
};

const VENUE_THUMBNAILS: Record<string, string> = {
  "Grand Hall": "/images/venues/grand.jpg",
  "Emerald Hall": "/images/venues/emerald.jpg",
  "Crystal Hall": "/images/venues/crystal.jpg",
  "Lotus Hall": "/images/venues/lotus.jpg",
};

/** "yyyy-MM-dd" India day for an instant. */
const dayOf = (d: Date) => istDayKey(d);
/** The last India day before an exclusive end instant. */
const lastDayBefore = (end: Date) => istDayKey(new Date(end.getTime() - 1));
/** Change against last month, in percent (one decimal). */
const changePct = (now: number, before: number) =>
  Math.round((before > 0 ? ((now - before) / before) * 100 : now > 0 ? 100 : 0) * 10) / 10;

/** The first sale on record: "All time" begins here. */
const EARLIEST = new Date("2020-01-01T00:00:00+05:30");

/**
 * Bookings that are events on the Booking Calendar: everything but cancelled.
 * A live hold or a tentative booking is on the calendar and stands in for its
 * won lead (won-events.server.ts), so it has to count here too, or that event
 * would be counted nowhere. Lapsed holds are dropped after the read.
 */
const EVENT_BOOKING_STATUSES = ["HOLD", "TENTATIVE", "CONFIRMED", "IN_PROGRESS", "COMPLETED"] as const;

/** Never let the sold-events lookup take the whole dashboard down. */
const safeWonEvents = (start: Date, end: Date) =>
  wonEventsWithoutBooking(start, end).catch((e: unknown) => {
    console.error("[DASHBOARD_WON_EVENTS_ERROR]", e);
    return [] as WonEvent[];
  });

/** Drop holds whose window passed with no money against them (off the calendar too). */
async function withoutLapsed<T extends { id: string; status: string; holdExpiresAt: Date | null }>(rows: T[]): Promise<T[]> {
  const lapsed = await findLapsedHoldIds(rows);
  return lapsed.size ? rows.filter((r) => !lapsed.has(r.id)) : rows;
}

const SLOT_TIME: Record<string, string> = { MORNING: "09:00 AM", AFTERNOON: "12:00 PM", EVENING: "05:00 PM", FULL_DAY: "09:00 AM" };

/** Lead.slot as typed → the grid column it fills. Unknown = the full-day column, marked "time not set". */
function wonSlot(slot: string | null): "MORNING" | "EVENING" | "FULL_DAY" {
  const s = (slot ?? "").trim().toLowerCase();
  if (s === "lunch" || s === "morning") return "MORNING";
  if (s === "dinner" || s === "evening") return "EVENING";
  return "FULL_DAY";
}

function wonLabel(e: WonEvent): string {
  return e.customer || e.title || "Won event";
}

/** A won event with no booking, as a row of the day's event list. */
function wonEventRow(e: WonEvent): DashboardFullData["todaysEvents"][number] {
  const slot = wonSlot(e.slot);
  return {
    id: `won-${e.leadId}`,
    href: `/leads/${e.leadId}`,
    bookingNumber: "",
    eventName: [e.eventType, wonLabel(e)].filter(Boolean).join(" · "),
    timeSlot: slot,
    formattedTime: e.slot ? (slot === "FULL_DAY" ? "Full day" : SLOT_TIME[slot]!) : "Time not set",
    hall: `${e.hall?.name ?? "Hall not set"}${e.guestCount ? ` · ${e.guestCount} guests` : ""}`,
    guestCount: e.guestCount ?? 0,
    status: "WON",
    statusBadgeText: e.outside ? "Won · outside venue" : "Won · slot not blocked",
    statusTone: e.outside ? "neutral" : "warning",
    image: "/images/venues/grand.jpg",
  };
}

/** A booking as a row of the day's event list. */
function bookingRow(b: {
  id: string;
  bookingNumber: string;
  eventName: string;
  timeSlot: string;
  guestCount: number;
  hallBooked: string | null;
  status: string;
  venue: { name: string } | null;
  bookingMenu: { id: string } | null;
}): DashboardFullData["todaysEvents"][number] {
  let badgeText = "Confirmed";
  let badgeTone: "success" | "info" | "warning" | "neutral" = "success";
  if (b.status === "HOLD" || b.status === "TENTATIVE") {
    badgeText = b.status === "HOLD" ? "On hold" : "Tentative";
    badgeTone = "warning";
  } else if (b.status === "IN_PROGRESS") {
    badgeText = "In Progress";
    badgeTone = "info";
  } else if (b.bookingMenu) {
    badgeText = "Catering Ready";
  } else {
    badgeText = "Kitchen Preparing";
    badgeTone = "warning";
  }
  const hallName = b.hallBooked || b.venue?.name || "Main Hall";
  return {
    id: b.id,
    href: `/bookings/${b.id}`,
    bookingNumber: b.bookingNumber,
    eventName: b.eventName,
    timeSlot: b.timeSlot,
    formattedTime: SLOT_TIME[b.timeSlot] ?? "09:00 AM",
    hall: `${hallName} · ${b.guestCount} guests`,
    guestCount: b.guestCount,
    status: b.status,
    statusBadgeText: badgeText,
    statusTone: badgeTone,
    image: VENUE_THUMBNAILS[hallName] || "/images/venues/grand.jpg",
  };
}

/** The availability grid as hall rows, with sold-but-not-blocked events filled into free slots. */
function hallRows(grid: VenueRow[], won: readonly WonEvent[]): HallRow[] {
  const free = (): HallCell => ({ status: "FREE", label: null, bookingId: null, leadId: null });
  const cell = (v: VenueRow, key: string): HallCell => {
    const c = v.slots[key];
    return c ? { status: c.status, label: c.label, bookingId: c.bookingId, leadId: null } : free();
  };
  return grid.map((v) => {
    const row: HallRow = { venueId: v.venueId, venueName: v.venueName, morning: cell(v, "MORNING"), evening: cell(v, "EVENING"), fullDay: cell(v, "FULL_DAY") };
    for (const e of won) {
      if (e.outside || e.hall?.id !== v.venueId) continue;
      const slot = wonSlot(e.slot);
      // A full-day (or untimed) event takes the whole day, as a booking would.
      const targets = slot === "MORNING" ? [row.morning] : slot === "EVENING" ? [row.evening] : [row.morning, row.evening, row.fullDay];
      for (const target of targets) {
        if (target.status !== "FREE") continue;
        target.status = "WON";
        target.label = `${wonLabel(e)}${e.slot ? "" : " · time not set"} (won, slot not blocked)`;
        target.leadId = e.leadId;
      }
    }
    return row;
  });
}

/** [start, end) of an India day given as yyyy-MM-dd. */
function dayBounds(dateISO: string): { start: Date; end: Date; key: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!m) return null;
  const startMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - IST_OFFSET_MS;
  if (Number.isNaN(startMs)) return null;
  return { start: new Date(startMs), end: new Date(startMs + 24 * 60 * 60 * 1000), key: dateISO };
}

// ============================================================
// Server Actions
// ============================================================

export async function getDashboardFullData(): Promise<Serialized<DashboardFullData> | null> {
  const session = await auth();
  if (!session?.user?.id) return null;

  const role = (session.user as { role?: string }).role ?? "";
  if (!hasPermission(role, "dashboard:read")) return null;
  // CRM venue scope: this is the company-wide dashboard (cash, bookings,
  // overdue invoices across every venue). A venue-scoped CRM has its own
  // venue home and must not reach these figures by calling the action.
  if (isVenueScopedRole(role)) return null;

  const userName = session.user.name ?? "Team Member";
  const now = new Date();
  const nowIst = istNow();
  const day = istDayWindow(now);
  const week = istWeekWindow(now);
  const month = istMonthWindow(now);
  const lastMonth = istMonthWindow(now, -1);
  const trendStart = istStartOfMonth(subMonths(nowIst, 11));

  const todayFormatted = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Kolkata",
  }).format(now);

  const isoToday = dayOf(now);

  // Money received: COMPLETED payments by the day paid, or entered when no
  // paid date was recorded. The Collections panel and the payments list's
  // date filter use exactly this rule, so the tile equals the list it opens.
  const received = (w: { start: Date; end: Date }) => ({
    status: "COMPLETED" as const,
    OR: [{ paidAt: { gte: w.start, lt: w.end } }, { paidAt: null, createdAt: { gte: w.start, lt: w.end } }],
  });

  // Parallel database queries
  const [
    thisMonthCashAgg,
    lastMonthCashAgg,
    allAdvances,
    openLeadsCount,
    slaBreachedCount,
    weekBookings,
    weekWonEvents,
    last12MonthsPayments,
    leadPipelineRaw,
    slaBreachedLeads,
    pendingQuoteApprovals,
    todaysEventsList,
    availabilityGridRes,
    leaderboardRes,
    pendingProofsList,
  ] = await Promise.all([
    // 1. Cash collected this month and last
    prisma.payment.aggregate({ _sum: { amount: true }, where: received(month) }),
    prisma.payment.aggregate({ _sum: { amount: true }, where: received(lastMonth) }),

    // 2. Every booking's first advance on record: "Sold" this month, last
    // month, in the trend and by occasion all come from this one read.
    advancesBetween(EARLIEST, now),

    // 3. Open leads, and those past the first-response deadline
    prisma.lead.count({
      where: { deletedAt: null, status: { notIn: ["WON", "LOST"] } },
    }),
    prisma.lead.count({
      where: {
        deletedAt: null,
        status: { in: SLA_WATCHED_STATUSES },
        firstRespondedAt: null,
        firstContactDue: { not: null, lt: now },
      },
    }),

    // 4. Events today & this week: bookings, plus sold events with no slot blocked
    prisma.booking
      .findMany({
        where: { status: { in: [...EVENT_BOOKING_STATUSES] }, date: { gte: week.start, lt: week.end } },
        select: { id: true, status: true, holdExpiresAt: true, date: true },
      })
      .then(withoutLapsed),
    safeWonEvents(week.start, week.end),

    // 5. Cash by month for the trend
    prisma.payment.findMany({
      where: received({ start: trendStart, end: month.end }),
      select: { amount: true, paidAt: true, createdAt: true },
      take: 5000,
    }),

    // 6. Lead pipeline (with createdAt for the period picker)
    prisma.lead.findMany({
      where: { deletedAt: null },
      select: { id: true, status: true, createdAt: true },
      take: 20000,
    }),

    // 7. Needs You Now: SLA breaches
    prisma.lead.findMany({
      where: {
        deletedAt: null,
        status: { in: SLA_WATCHED_STATUSES },
        firstRespondedAt: null,
        firstContactDue: { not: null, lt: now },
      },
      orderBy: { firstContactDue: "asc" },
      take: 3,
      select: {
        id: true,
        title: true,
        firstContactDue: true,
        contact: { select: { firstName: true, lastName: true } },
        assignedTo: { select: { id: true, name: true } },
      },
    }),

    // Pending Quote Approvals
    prisma.salesQuotation.findMany({
      where: { status: "PENDING_APPROVAL" },
      orderBy: { submittedAt: "asc" },
      take: 3,
      select: {
        id: true,
        quoteNumber: true,
        clientName: true,
        grandTotal: true,
        submittedBy: { select: { name: true } },
      },
    }),

    // 8. Today's events (bookings; sold events without a booking are added below)
    prisma.booking.findMany({
      where: {
        status: { in: [...EVENT_BOOKING_STATUSES] },
        date: { gte: day.start, lt: day.end },
      },
      orderBy: [{ timeSlot: "asc" }, { bookingNumber: "asc" }],
      take: 20,
      select: {
        holdExpiresAt: true,
        id: true,
        bookingNumber: true,
        eventName: true,
        timeSlot: true,
        guestCount: true,
        hallBooked: true,
        status: true,
        venue: { select: { name: true } },
        bookingMenu: { select: { id: true } },
      },
    }),

    // 9. Hall availability grid for today
    getAvailabilityGrid(isoToday),

    // 10. Velos leaderboard
    getLeaderboard(),

    // 11. Pending payment proofs
    prisma.payment.findMany({
      where: {
        status: "PENDING",
        receiptUrl: { not: null },
      },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        amount: true,
        createdAt: true,
        receiptUrl: true,
        invoice: { select: { contact: { select: { firstName: true, lastName: true } } } },
      },
    }),
  ]);

  // ---- KPIs ----
  const cashThis = Number(thisMonthCashAgg._sum.amount ?? 0);
  const cashLast = Number(lastMonthCashAgg._sum.amount ?? 0);

  const soldIn = (start: Date, end: Date) => closedLeads(allAdvances, start, end);
  const soldValue = (xs: readonly Advance[]) => Math.round(xs.reduce((n, a) => n + a.value, 0));
  const soldThis = soldIn(month.start, month.end);
  const soldLast = soldIn(lastMonth.start, lastMonth.end);

  const wonToday = weekWonEvents.filter((e) => e.eventDate >= day.start && e.eventDate < day.end);
  const bookingsToday = weekBookings.filter((b) => b.date >= day.start && b.date < day.end).length;
  const eventsToday = bookingsToday + wonToday.length;
  const eventsWeek = weekBookings.length + weekWonEvents.length;

  // ---- Trend: cash and sold by India month ----
  const istMonthKey = (d: Date) => format(new Date(d.getTime() + IST_OFFSET_MS), "yyyy-MM");
  const monthBuckets = new Map<string, { month: string; sold: number; collected: number; start: Date; end: Date }>();
  for (let i = 11; i >= 0; i--) {
    const w = istMonthWindow(now, -i);
    const key = istMonthKey(w.start);
    monthBuckets.set(key, { month: format(new Date(w.start.getTime() + IST_OFFSET_MS), "MMM"), sold: 0, collected: 0, start: w.start, end: w.end });
  }
  for (const p of last12MonthsPayments) {
    const b = monthBuckets.get(istMonthKey(p.paidAt ?? p.createdAt));
    if (b) b.collected += Number(p.amount);
  }
  for (const b of monthBuckets.values()) b.sold = soldValue(soldIn(b.start, b.end));
  const revenueTrend = Array.from(monthBuckets.entries()).map(([key, b]) => ({
    monthKey: key,
    month: b.month,
    sold: Math.round(b.sold),
    collected: Math.round(b.collected),
  }));

  // ---- Period boundaries ----
  const sShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const currYear = sShifted.getUTCFullYear();
  const currMonth = sShifted.getUTCMonth();
  const monthStart = month.start;
  const qMonth = Math.floor(currMonth / 3) * 3;
  const quarterStart = new Date(Date.UTC(currYear, qMonth, 1) - IST_OFFSET_MS);
  const yearStart = new Date(Date.UTC(currYear, 0, 1) - IST_OFFSET_MS);

  const timePeriods: Array<"This Month" | "This Quarter" | "This Year" | "All Time"> = [
    "This Month",
    "This Quarter",
    "This Year",
    "All Time",
  ];
  const periodStartOf = (period: (typeof timePeriods)[number]) =>
    period === "This Month" ? monthStart : period === "This Quarter" ? quarterStart : period === "This Year" ? yearStart : null;

  // "New leads" is every lead that came in. Each row below counts those that
  // reached at least that stage and are still open or won; lost and never
  // reached are shown under the funnel, so the rows add up.
  const stageOrder = [
    { stage: "NEW", label: "New Leads", statuses: null },
    { stage: "CONTACTED", label: "Contacted", statuses: ["CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON"] },
    { stage: "QUALIFIED", label: "Qualified", statuses: ["QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON"] },
    { stage: "PROPOSAL_SENT", label: "Proposal Sent", statuses: ["PROPOSAL_SENT", "NEGOTIATION", "WON"] },
    { stage: "NEGOTIATION", label: "Negotiation", statuses: ["NEGOTIATION", "WON"] },
    { stage: "WON", label: "Won", statuses: ["WON"] },
  ] as const;
  const NOT_REACHED = new Set(["NOT_CONNECTED", "CONTACT_NOT_CONNECTED"]);

  // Won counts by the day the lead closed, the same day the Leads page filters on.
  const closedOnDay = await closedDays();
  const closedLeadDays = leadPipelineRaw.map((l) => ({ status: l.status, wonAt: closedOnDay.get(l.id)?.at ?? null }));

  const leadPipeline = {} as DashboardFullData["leadPipeline"];
  for (const period of timePeriods) {
    const periodStart = periodStartOf(period);
    const filteredLeads = periodStart ? leadPipelineRaw.filter((l) => l.createdAt && new Date(l.createdAt) >= periodStart) : leadPipelineRaw;
    const map = new Map<string, number>();
    for (const l of filteredLeads) map.set(l.status, (map.get(l.status) || 0) + 1);
    const totalLeads = filteredLeads.length;
    const denominator = totalLeads > 0 ? totalLeads : 1;
    const stages = stageOrder.map((s) => {
      // Won = won in this period, whenever the lead came in (an October lead
      // closed in December is a December win).
      const count =
        s.stage === "NEW"
          ? totalLeads
          : s.stage === "WON"
            ? countWonIn(closedLeadDays, periodStart)
            : s.statuses!.reduce((sum, st) => sum + (map.get(st) || 0), 0);
      return {
        stage: s.stage,
        label: s.label,
        count,
        percentage: Math.round((count / denominator) * 100),
        color: PIPELINE_STAGE_COLORS[s.stage] ?? "#3b82f6",
      };
    });
    let notReached = 0;
    for (const [st, n] of map) if (NOT_REACHED.has(st)) notReached += n;
    leadPipeline[period] = {
      total: totalLeads,
      from: periodStart ? dayOf(periodStart) : null,
      lost: map.get("LOST") ?? 0,
      notReached,
      stages,
    };
  }

  // ---- Sold by occasion: the same bookings as "Sold", grouped by the lead's occasion ----
  const soldLeadIds = [...new Set(allAdvances.flatMap((a) => (a.leadId ? [a.leadId] : [])))];
  const leadTypes = soldLeadIds.length
    ? await prisma.lead.findMany({ where: { id: { in: soldLeadIds } }, select: { id: true, eventType: true } })
    : [];
  const typeOf = new Map(leadTypes.map((l) => [l.id, l.eventType]));
  const bookingsByType = {} as DashboardFullData["bookingsByType"];
  for (const period of timePeriods) {
    const periodStart = periodStartOf(period);
    const sold = soldIn(periodStart ?? EARLIEST, now);
    const typeMap = new Map<string, { label: string; count: number }>();
    for (const a of sold) {
      const key = occasionKey(a.leadId ? typeOf.get(a.leadId) : null) ?? OCCASION_NONE;
      const label = key === OCCASION_NONE ? "Not recorded" : occasionLabel(key);
      const row = typeMap.get(key) ?? { label, count: 0 };
      row.count += 1;
      typeMap.set(key, row);
    }
    const total = sold.length;
    const types = [...typeMap.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([key, t]) => ({
        type: t.label,
        key,
        count: t.count,
        percentage: total > 0 ? Math.round((t.count / total) * 100) : 0,
        fill: EVENT_TYPE_COLORS[t.label] || "#8b5cf6",
      }));
    bookingsByType[period] = { total, from: periodStart ? dayOf(periodStart) : null, types };
  }

  // ---- Needs You Now ----
  // Overdue payments are added by the page from the Collections figures,
  // which follow who may see whose bookings.
  const attentionItems: DashboardFullData["attentionItems"] = [];
  for (const l of slaBreachedLeads) {
    const clientName = `${l.contact?.firstName ?? ""} ${l.contact?.lastName ?? ""}`.trim() || "Lead";
    const daysOverdue = Math.max(1, Math.floor((now.getTime() - new Date(l.firstContactDue!).getTime()) / (1000 * 60 * 60 * 24)));
    attentionItems.push({
      id: `sla-${l.id}`,
      badge: "URGENT",
      title: `${clientName} has waited ${daysOverdue} days past the first-response deadline`,
      subtitle: `Assigned to ${l.assignedTo?.name ?? "Unassigned"}`,
      actionLabel: "Respond now",
      actionHref: `/leads/${l.id}`,
      actionType: "respond",
      name: clientName,
      ownerId: l.assignedTo?.id ?? null,
      ownerName: l.assignedTo?.name ?? null,
      daysLate: daysOverdue,
    });
  }
  for (const q of pendingQuoteApprovals) {
    attentionItems.push({
      id: `quote-${q.id}`,
      badge: "TODAY",
      title: `Quotation ${q.quoteNumber} is waiting for your approval`,
      subtitle: `${q.clientName} · ₹${Number(q.grandTotal).toLocaleString("en-IN")} · raised by ${q.submittedBy?.name ?? "Rep"}`,
      actionLabel: "Review",
      actionHref: `/approvals/quotes`,
      actionType: "review",
      name: q.clientName ?? undefined,
      amount: Number(q.grandTotal),
      raisedBy: q.submittedBy?.name ?? null,
    });
  }

  // ---- Today's events and hall grid: bookings plus sold events with no slot blocked ----
  const formattedEvents = [...(await withoutLapsed(todaysEventsList)).map(bookingRow), ...wonToday.map(wonEventRow)];
  const hallOccupancy = availabilityGridRes.success && availabilityGridRes.data ? hallRows(availabilityGridRes.data, wonToday) : [];

  // ---- Velos leaderboard ----
  const velosLeaderboard = (leaderboardRes.rows ?? []).slice(0, 5).map((r, i) => ({
    userId: r.userId,
    name: r.name,
    image: r.image,
    points: r.points,
    rank: i + 1,
  }));

  // ---- Pending payment proofs ----
  const formattedPaymentProofs: DashboardFullData["pendingPaymentProofs"] = pendingProofsList.map((p) => {
    const contact = p.invoice?.contact;
    const clientName = contact ? `${contact.firstName ?? ""} ${contact.lastName ?? ""}`.trim() : "Client";
    const uploadedMs = now.getTime() - new Date(p.createdAt).getTime();
    const hours = Math.max(1, Math.floor(uploadedMs / (1000 * 60 * 60)));
    const uploadedAgo = hours > 24 ? `${Math.floor(hours / 24)} days ago` : `${hours} hrs ago`;
    return {
      id: p.id,
      clientName,
      amount: Number(p.amount),
      uploadedAgo: `Uploaded ${uploadedAgo}`,
      receiptUrl: p.receiptUrl,
    };
  });

  return serialize({
    user: {
      id: session.user.id,
      name: userName,
      role,
    },
    asOf: now.toISOString(),
    todayFormatted,
    days: {
      today: isoToday,
      monthStart: dayOf(month.start),
      lastMonthStart: dayOf(lastMonth.start),
      lastMonthEnd: lastDayBefore(lastMonth.end),
      weekStart: dayOf(week.start),
      weekEnd: lastDayBefore(week.end),
    },
    kpis: {
      cashCollected: {
        amount: cashThis,
        changePercent: changePct(cashThis, cashLast),
      },
      sold: {
        amount: soldValue(soldThis),
        count: soldThis.length,
        noLead: soldThis.filter((a) => !a.leadId).length,
        changePercent: changePct(soldValue(soldThis), soldValue(soldLast)),
      },
      openLeads: {
        count: openLeadsCount,
        breachedCount: slaBreachedCount,
      },
      eventsThisWeek: {
        total: eventsWeek,
        todayCount: eventsToday,
        upcomingCount: Math.max(0, eventsWeek - eventsToday),
      },
    },
    revenueTrend,
    leadPipeline,
    bookingsByType,
    attentionItems,
    todaysEvents: formattedEvents,
    hallOccupancy,
    velosLeaderboard,
    pendingPaymentProofs: formattedPaymentProofs,
  });
}

export async function getHallOccupancyForDate(dateISO: string) {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  // CRM venue scope: every venue's slots with event names. Company-wide
  // dashboard data, refused for a venue-scoped CRM.
  if (isVenueScopedRole(session.user.role)) return { success: false, error: "Unauthorized" };
  const bounds = dayBounds(dateISO);
  if (!bounds) return { success: false, error: "Invalid date" };

  const [availabilityGridRes, won] = await Promise.all([getAvailabilityGrid(dateISO), safeWonEvents(bounds.start, bounds.end)]);
  if (!availabilityGridRes.success) {
    return { success: false, error: availabilityGridRes.error || "Failed to fetch grid" };
  }
  return { success: true, data: serialize(hallRows(availabilityGridRes.data, won)) };
}

export async function getEventsForDate(dateISO: string) {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "Unauthorized" };
  // The same gate as the dashboard it feeds (getDashboardFullData). Event
  // names carry customer names, so "signed in" is not enough.
  const role = session.user.role;
  if (!isStaffRole(role) || !hasPermission(role, "dashboard:read")) {
    return { success: false, error: "Unauthorized" };
  }
  // CRM venue scope: the company dashboard's event list, every venue.
  if (isVenueScopedRole(role)) return { success: false, error: "Unauthorized" };
  const bounds = dayBounds(dateISO);
  if (!bounds) return { success: false, error: "Invalid date" };

  const [y, m, d] = dateISO.split("-").map(Number) as [number, number, number];
  const utcDateStart = new Date(Date.UTC(y, m - 1, d));
  const utcDateEnd = new Date(Date.UTC(y, m - 1, d + 1));

  const [events, won] = await Promise.all([
    prisma.booking.findMany({
      where: {
        status: { in: [...EVENT_BOOKING_STATUSES] },
        OR: [
          { date: { gte: bounds.start, lt: bounds.end } },
          { date: { gte: utcDateStart, lt: utcDateEnd } },
        ],
      },
      orderBy: [{ timeSlot: "asc" }, { bookingNumber: "asc" }],
      take: 20,
      select: {
        holdExpiresAt: true,
        id: true,
        bookingNumber: true,
        eventName: true,
        timeSlot: true,
        guestCount: true,
        hallBooked: true,
        status: true,
        venue: { select: { name: true } },
        bookingMenu: { select: { id: true } },
      },
    }),
    safeWonEvents(bounds.start, bounds.end),
  ]);

  const formattedEvents: DashboardFullData["todaysEvents"] = [...(await withoutLapsed(events)).map(bookingRow), ...won.map(wonEventRow)];
  return { success: true, data: serialize(formattedEvents) };
}

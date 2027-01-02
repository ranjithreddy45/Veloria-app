"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { serialize } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import { isVenueScopedRole } from "@/lib/roles";
import { subMonths, format, endOfMonth } from "date-fns";
import { wonInWhere, wonLeadsIn, type DayRange } from "@/lib/crm/closed-days.server";
import { dayKeyToDate, istDayKey, istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { istDayWindow } from "@/lib/crm/lead-filters";
import { MONEY_REFUSED, moneyRefused } from "@/lib/finance-ops/server/actor";

// ============================================================
// Types
// ============================================================

export type RevenueAnalyticsData = {
  totalRevenue: number;
  monthlyRevenue: { month: string; revenue: number }[];
  revenueByVenue: { venue: string; revenue: number }[];
  revenueByEventType: { type: string; revenue: number }[];
  averageBookingValue: number;
};

export type BookingAnalyticsData = {
  totalBookings: number;
  bookingsByStatus: Record<string, number>;
  bookingsByMonth: { month: string; count: number }[];
  bookingsByVenue: { venue: string; count: number }[];
  averageGuestCount: number;
};

export type LeadFunnelData = {
  stage: string;
  count: number;
}[];

export type VenueUtilizationData = {
  venueId: string;
  venueName: string;
  totalBookings: number;
  bookedDays: number;
  utilizationPercent: number;
}[];

export type MonthOverMonthData = {
  month: string;
  revenue: number;
  /** Leads won, in the month they closed. */
  dealsClosed: number;
  leads: number;
}[];

export type TopClientData = {
  contactId: string;
  contactName: string;
  totalBookings: number;
  totalSpent: number;
}[];

export type CashflowData = {
  month: string;
  income: number;
  expenses: number;
  net: number;
}[];

// ============================================================
// Dates (India days and months)
// ============================================================

/** The picked days, each a whole India day. A date left out = no limit on that side (All time). */
function pickedRange(params?: { startDate?: string; endDate?: string }): DayRange {
  const range: DayRange = {};
  if (params?.startDate) range.gte = istDayWindow(params.startDate)?.start ?? new Date(params.startDate);
  if (params?.endDate) range.lte = istDayWindow(params.endDate)?.end ?? new Date(params.endDate);
  return range;
}

/**
 * Totals per India month, with a row for every month of the period. "All time"
 * starts at the first record, and never shows less than the last 12 months.
 */
function monthTotals(range: DayRange, items: { at: Date; amount: number }[]): { month: string; total: number }[] {
  const now = new Date();
  const start = range.gte ?? items.reduce((first, i) => (i.at < first ? i.at : first), subMonths(now, 12));
  const end = range.lte ?? items.reduce((last, i) => (i.at > last ? i.at : last), now);
  const lastKey = istDayKey(end).slice(0, 7);
  const totals = new Map<string, number>();
  let [year, month] = istDayKey(start).split("-").map(Number);
  for (;;) {
    const key = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
    if (key > lastKey) break;
    totals.set(key, 0);
    if (++month > 12) [year, month] = [year + 1, 1];
  }
  for (const { at, amount } of items) {
    const key = istDayKey(at).slice(0, 7);
    totals.set(key, (totals.get(key) ?? 0) + amount);
  }
  return [...totals].map(([key, total]) => ({ month: format(dayKeyToDate(`${key}-01`), "MMM yyyy"), total }));
}

// ============================================================
// Revenue Analytics
// ============================================================

export async function getRevenueAnalytics(params?: {
  startDate?: string;
  endDate?: string;
  venueId?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "analytics:read") || isVenueScopedRole(session.user.role)) { // CRM venue scope: company-wide BI
      return { success: false as const, error: "Insufficient permissions" };
    }

    const range = pickedRange(params);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const paymentWhere: any = {
      status: "COMPLETED",
      paidAt: { not: null, ...range },
    };

    if (params?.venueId) {
      paymentWhere.invoice = { booking: { venueId: params.venueId } };
    }

    const payments = await prisma.payment.findMany({
      where: paymentWhere,
      select: {
        amount: true,
        paidAt: true,
        invoice: {
          select: {
            booking: {
              select: {
                id: true,
                eventType: true,
                totalAmount: true,
                venue: { select: { name: true } },
              },
            },
          },
        },
      },
    });

    // Monthly revenue
    const monthlyRevenue = monthTotals(
      range,
      payments.flatMap((p) => (p.paidAt ? [{ at: p.paidAt, amount: Number(p.amount) }] : [])),
    ).map(({ month, total }) => ({ month, revenue: total }));

    // Revenue by venue
    const venueMap = new Map<string, number>();
    for (const p of payments) {
      const venue = p.invoice?.booking?.venue?.name ?? "Unknown";
      venueMap.set(venue, (venueMap.get(venue) ?? 0) + Number(p.amount));
    }
    const revenueByVenue = Array.from(venueMap.entries())
      .map(([venue, revenue]) => ({ venue, revenue }))
      .sort((a, b) => b.revenue - a.revenue);

    // Revenue by event type
    const typeMap = new Map<string, number>();
    for (const p of payments) {
      const type = p.invoice?.booking?.eventType ?? "Other";
      typeMap.set(type, (typeMap.get(type) ?? 0) + Number(p.amount));
    }
    const revenueByEventType = Array.from(typeMap.entries())
      .map(([type, revenue]) => ({ type, revenue }))
      .sort((a, b) => b.revenue - a.revenue);

    const totalRevenue = payments.reduce(
      (sum, p) => sum + Number(p.amount),
      0
    );
    // Average booking value = revenue ÷ the SAME population that produced it, i.e. the
    // distinct bookings that actually received a completed payment in range. Dividing
    // range-revenue by ALL bookings-created-in-range (a different set) understated the
    // KPI; this mirrors the corrected sibling in report.actions.ts.
    const paidBookingIds = new Set<string>();
    for (const p of payments) {
      const bid = p.invoice?.booking?.id;
      if (bid) paidBookingIds.add(bid);
    }
    const averageBookingValue =
      paidBookingIds.size > 0 ? totalRevenue / paidBookingIds.size : 0;

    return serialize({
      success: true as const,
      data: {
        totalRevenue,
        monthlyRevenue,
        revenueByVenue,
        revenueByEventType,
        averageBookingValue,
      } satisfies RevenueAnalyticsData,
    });
  } catch (error) {
    console.error("[REVENUE_ANALYTICS_ERROR]", error);
    return { success: false as const, error: "Failed to load revenue analytics" };
  }
}

// ============================================================
// Booking Analytics: booking RECORDS (every status) by the day they were
// entered. Deals closed are won leads: getWonLeadCount.
// ============================================================

export async function getBookingAnalytics(params?: {
  startDate?: string;
  endDate?: string;
  venueId?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "analytics:read") || isVenueScopedRole(session.user.role)) { // CRM venue scope: company-wide BI
      return { success: false as const, error: "Insufficient permissions" };
    }

    const range = pickedRange(params);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: any = {
      createdAt: range,
    };
    if (params?.venueId) {
      where.venueId = params.venueId;
    }

    const bookings = await prisma.booking.findMany({
      where,
      select: {
        status: true,
        guestCount: true,
        createdAt: true,
        venue: { select: { name: true } },
      },
    });

    // By status
    const statusMap: Record<string, number> = {};
    for (const b of bookings) {
      statusMap[b.status] = (statusMap[b.status] ?? 0) + 1;
    }

    // By month
    const bookingsByMonth = monthTotals(range, bookings.map((b) => ({ at: b.createdAt, amount: 1 }))).map(
      ({ month, total }) => ({ month, count: total }),
    );

    // By venue
    const venueMap = new Map<string, number>();
    for (const b of bookings) {
      const name = b.venue.name;
      venueMap.set(name, (venueMap.get(name) ?? 0) + 1);
    }
    const bookingsByVenue = Array.from(venueMap.entries())
      .map(([venue, count]) => ({ venue, count }))
      .sort((a, b) => b.count - a.count);

    const totalBookings = bookings.length;
    const totalGuests = bookings.reduce((sum, b) => sum + b.guestCount, 0);
    const averageGuestCount =
      totalBookings > 0 ? Math.round(totalGuests / totalBookings) : 0;

    return serialize({
      success: true as const,
      data: {
        totalBookings,
        bookingsByStatus: statusMap,
        bookingsByMonth,
        bookingsByVenue,
        averageGuestCount,
      } satisfies BookingAnalyticsData,
    });
  } catch (error) {
    console.error("[BOOKING_ANALYTICS_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to load booking analytics",
    };
  }
}

// ============================================================
// Leads won in a period
// ============================================================

/**
 * Leads WON in the period, whenever they came in (owner, 21 Dec 2026: an
 * October lead closed in December is a December win). The funnel below is a
 * different question: how far the leads that came in during the period got.
 * Same period rules as the funnel (no dates = all time).
 */
export async function getWonLeadCount(params?: { startDate?: string; endDate?: string }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!hasPermission(session.user.role as string, "analytics:read") || isVenueScopedRole(session.user.role)) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    const count = await prisma.lead.count({ where: { deletedAt: null, ...(await wonInWhere(pickedRange(params))) } });
    return { success: true as const, data: count };
  } catch (error) {
    console.error("[WON_LEAD_COUNT_ERROR]", error);
    return { success: false as const, error: "Failed to count won leads" };
  }
}

// ============================================================
// Lead Conversion Funnel
// ============================================================

export async function getLeadConversionFunnel(params?: {
  startDate?: string;
  endDate?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "analytics:read") || isVenueScopedRole(session.user.role)) { // CRM venue scope: company-wide BI
      return { success: false as const, error: "Insufficient permissions" };
    }

    const range = pickedRange(params);

    const leads = await prisma.lead.findMany({
      where: { deletedAt: null, createdAt: range },
      select: { status: true },
    });

    // Define the funnel order
    const funnelOrder = [
      "NEW",
      "NOT_CONNECTED",
      "CONTACT_NOT_CONNECTED",
      "CONTACTED",
      "QUALIFIED",
      "PROPOSAL_SENT",
      "NEGOTIATION",
      "WON",
      "LOST",
    ];

    const statusCount = new Map<string, number>();
    for (const stage of funnelOrder) {
      statusCount.set(stage, 0);
    }
    for (const l of leads) {
      statusCount.set(l.status, (statusCount.get(l.status) ?? 0) + 1);
    }

    const funnel: LeadFunnelData = funnelOrder.map((stage) => ({
      stage,
      count: statusCount.get(stage) ?? 0,
    }));

    return serialize({
      success: true as const,
      data: funnel,
    });
  } catch (error) {
    console.error("[LEAD_FUNNEL_ERROR]", error);
    return { success: false as const, error: "Failed to load lead funnel" };
  }
}

// ============================================================
// Venue Utilization
// ============================================================

export async function getVenueUtilization(params?: {
  month?: string;
  year?: number;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "analytics:read") || isVenueScopedRole(session.user.role)) { // CRM venue scope: company-wide BI
      return { success: false as const, error: "Insufficient permissions" };
    }

    const now = new Date();
    const year = params?.year ?? now.getFullYear();
    const monthIdx = params?.month ? parseInt(params.month, 10) - 1 : now.getMonth();
    const periodStart = new Date(year, monthIdx, 1);
    const periodEnd = endOfMonth(periodStart);
    const daysInPeriod = periodEnd.getDate();

    const venues = await prisma.venue.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        bookings: {
          where: {
            date: { gte: periodStart, lte: periodEnd },
            status: { notIn: ["CANCELLED"] },
          },
          select: { date: true },
        },
      },
    });

    const utilization: VenueUtilizationData = venues.map((v) => {
      // Count unique booked days
      const uniqueDays = new Set(
        v.bookings.map((b) => format(new Date(b.date), "yyyy-MM-dd"))
      );
      const bookedDays = uniqueDays.size;
      const utilizationPercent =
        daysInPeriod > 0
          ? Math.round((bookedDays / daysInPeriod) * 100)
          : 0;

      return {
        venueId: v.id,
        venueName: v.name,
        totalBookings: v.bookings.length,
        bookedDays,
        utilizationPercent,
      };
    });

    return serialize({
      success: true as const,
      data: utilization,
    });
  } catch (error) {
    console.error("[VENUE_UTILIZATION_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to load venue utilization",
    };
  }
}

// ============================================================
// Month Over Month (last 12 months)
// ============================================================

export async function getMonthOverMonth() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "analytics:read") || isVenueScopedRole(session.user.role)) { // CRM venue scope: company-wide BI
      return { success: false as const, error: "Insufficient permissions" };
    }

    const { month: thisMonth, year } = istMonthOf();
    const windows = Array.from({ length: 12 }, (_, i) => istMonthWindow(year, thisMonth - 11 + i));
    const won = await wonLeadsIn({ gte: windows[0].start, lt: windows[11].end });
    const months: MonthOverMonthData = [];

    for (const { start, end } of windows) {
      const [payments, leadsCount] = await Promise.all([
        prisma.payment.findMany({
          where: {
            status: "COMPLETED",
            paidAt: { gte: start, lt: end },
          },
          select: { amount: true },
        }),
        prisma.lead.count({
          where: { deletedAt: null, createdAt: { gte: start, lt: end } },
        }),
      ]);

      const revenue = payments.reduce(
        (sum, p) => sum + Number(p.amount),
        0
      );

      months.push({
        month: format(dayKeyToDate(istDayKey(start)), "MMM yyyy"),
        revenue,
        dealsClosed: won.filter((w) => w.closedAt >= start && w.closedAt < end).length,
        leads: leadsCount,
      });
    }

    return serialize({
      success: true as const,
      data: months,
    });
  } catch (error) {
    console.error("[MONTH_OVER_MONTH_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to load month-over-month data",
    };
  }
}

// ============================================================
// Top Clients
// ============================================================

export async function getTopClients(limit?: number) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "analytics:advanced") || isVenueScopedRole(session.user.role)) { // CRM venue scope: company-wide BI
      return { success: false as const, error: "Insufficient permissions" };
    }

    const take = limit ?? 10;

    const contacts = await prisma.contact.findMany({
      where: {
        bookings: { some: {} },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        bookings: {
          select: {
            id: true,
            invoices: {
              select: {
                payments: {
                  where: { status: "COMPLETED" },
                  select: { amount: true },
                },
              },
            },
          },
        },
      },
    });

    const clients = contacts.map((c) => {
      let totalSpent = 0;
      for (const booking of c.bookings) {
        for (const invoice of booking.invoices) {
          for (const payment of invoice.payments) {
            totalSpent += Number(payment.amount);
          }
        }
      }

      return {
        contactId: c.id,
        contactName: `${c.firstName} ${c.lastName}`,
        totalBookings: c.bookings.length,
        totalSpent,
      };
    });

    // Sort by totalSpent descending and take top N
    clients.sort((a, b) => b.totalSpent - a.totalSpent);
    const topClients = clients.slice(0, take);

    return serialize({
      success: true as const,
      data: topClients,
    });
  } catch (error) {
    console.error("[TOP_CLIENTS_ERROR]", error);
    return { success: false as const, error: "Failed to load top clients" };
  }
}

// ============================================================
// Cashflow
// ============================================================

export async function getCashflow(params?: { months?: number }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "analytics:advanced") || isVenueScopedRole(session.user.role)) { // CRM venue scope: company-wide BI
      return { success: false as const, error: "Insufficient permissions" };
    }
    // Money out is payments: with finance_ops on, the MD and Finance only (F19).
    if (await moneyRefused()) return { success: false as const, error: MONEY_REFUSED };

    const thisMonth = istMonthOf();
    const monthCount = params?.months ?? 12;
    const cashflow: CashflowData = [];

    for (let i = monthCount - 1; i >= 0; i--) {
      // India's month, as on the revenue reports.
      const { start: monthStart, end: monthEnd } = istMonthWindow(thisMonth.year, thisMonth.month - i);
      const label = format(dayKeyToDate(istDayKey(monthStart)), "MMM yyyy");

      const [payments, payouts] = await Promise.all([
        // Income = completed payments received
        prisma.payment.findMany({
          where: {
            status: "COMPLETED",
            paidAt: { gte: monthStart, lt: monthEnd },
          },
          select: { amount: true },
        }),
        // Expenses = payouts made
        prisma.payout.findMany({
          where: {
            status: "PAID",
            paidAt: { gte: monthStart, lt: monthEnd },
          },
          select: { amount: true },
        }),
      ]);

      const income = payments.reduce(
        (sum, p) => sum + Number(p.amount),
        0
      );
      const expenses = payouts.reduce(
        (sum, p) => sum + Number(p.amount),
        0
      );

      cashflow.push({
        month: label,
        income,
        expenses,
        net: income - expenses,
      });
    }

    return serialize({
      success: true as const,
      data: cashflow,
    });
  } catch (error) {
    console.error("[CASHFLOW_ERROR]", error);
    return { success: false as const, error: "Failed to load cashflow data" };
  }
}

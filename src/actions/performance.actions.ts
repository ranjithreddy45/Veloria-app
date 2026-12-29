"use server";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { bookingSellers } from "@/lib/crm/booking-seller.server";
import { serialize } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import { venueScopeFor } from "@/lib/crm-venue/scope";
import { INTERNAL_ROLES, isVenueScopedRole } from "@/lib/roles";
import { wonInWhere } from "@/lib/crm/closed-days.server";
import { istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";

// ============================================================
// Types
// ============================================================

export type TeamMemberPerformance = {
  userId: string;
  userName: string;
  role: string;
  bookingsWon: number;
  revenueGenerated: number;
  leadsConverted: number;
  avgDealSize: number;
  conversionRate: number;
};

export type VenuePerformanceData = {
  venueId: string;
  venueName: string;
  totalBookings: number;
  totalRevenue: number;
  avgBookingValue: number;
  utilizationRate: number;
  topEventType: string;
  averageRating: number;
};

export type LeaderboardEntry = {
  userId: string;
  userName: string;
  role: string;
  metricValue: number;
};

export type IndividualMetrics = {
  bookingsManaged: number;
  revenueGenerated: number;
  leadsAssigned: number;
  leadsConverted: number;
  conversionRate: number;
  avgResponseTime: number;
  tasksCompleted: number;
  rating: number;
};

// ============================================================
// Helpers
// ============================================================

function buildDateFilter(startDate?: string, endDate?: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filter: any = {};
  if (startDate) filter.gte = new Date(startDate);
  if (endDate) filter.lte = new Date(endDate);
  return Object.keys(filter).length > 0 ? filter : undefined;
}

// ============================================================
// 1. Team Performance
// ============================================================

export async function getTeamPerformance(params?: {
  startDate?: string;
  endDate?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "performance:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    // CRM venue scope: company-wide team analytics are not for a venue-scoped user.
    if (isVenueScopedRole(session.user.role as string)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const dateFilter = buildDateFilter(params?.startDate, params?.endDate);

    // Fetch the four independent reads concurrently. None depends on a prior
    // result, so running them in parallel makes total latency the max of the
    // queries rather than their sum. allLeads is computed via groupBy so we
    // count totals per user in the DB instead of pulling every lead row.
    const [users, wonLeads, cohortWon, leadTotals, bookings] = await Promise.all([
      // Get all active internal users (staff by allowlist)
      prisma.user.findMany({
        where: {
          isActive: true,
          role: { in: [...INTERNAL_ROLES] },
        },
        select: { id: true, name: true, role: true },
      }),
      // "Leads Won": leads WON in the period, whenever they came in — an
      // October lead closed in December is a December win (owner, 21 Dec 2026).
      prisma.lead.findMany({
        where: { deletedAt: null, ...(await wonInWhere(dateFilter)) },
        select: {
          assignedToId: true,
          estimatedValue: true,
        },
      }),
      // Conversion is a different question: of the leads that CAME IN in the
      // period, how many are Won. Numerator and denominator (leadTotals below)
      // both filter on createdAt so they cover the same leads.
      prisma.lead.groupBy({
        by: ["assignedToId"],
        where: {
          deletedAt: null,
          status: "WON",
          assignedToId: { not: null },
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        _count: { _all: true },
      }),
      // Count all leads per assignedTo for conversion calculation
      prisma.lead.groupBy({
        by: ["assignedToId"],
        where: {
          deletedAt: null,
          assignedToId: { not: null },
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        _count: { _all: true },
      }),
      // Get bookings with invoices for revenue calculation
      prisma.booking.findMany({
        where: {
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        select: { id: true },
      }),
    ]);

    // Build a map per user
    const userMap = new Map<
      string,
      {
        bookingsWon: number;
        revenueGenerated: number;
        leadsConverted: number;
        cohortWon: number;
        totalLeads: number;
      }
    >();

    for (const u of users) {
      userMap.set(u.id, {
        bookingsWon: 0,
        revenueGenerated: 0,
        leadsConverted: 0,
        cohortWon: 0,
        totalLeads: 0,
      });
    }

    // Count won leads and revenue from estimated values
    for (const lead of wonLeads) {
      if (lead.assignedToId && userMap.has(lead.assignedToId)) {
        const entry = userMap.get(lead.assignedToId)!;
        entry.leadsConverted += 1;
        entry.revenueGenerated += Number(lead.estimatedValue ?? 0);
      }
    }

    for (const group of cohortWon) {
      const entry = group.assignedToId ? userMap.get(group.assignedToId) : undefined;
      if (entry) entry.cohortWon += group._count._all;
    }

    // Count total leads per user for conversion rate
    for (const group of leadTotals) {
      if (group.assignedToId && userMap.has(group.assignedToId)) {
        const entry = userMap.get(group.assignedToId)!;
        entry.totalLeads += group._count._all;
      }
    }

    // Count bookings
    for (const seller of (await bookingSellers(bookings.map((b) => b.id))).values()) {
      const entry = userMap.get(seller);
      if (entry) entry.bookingsWon += 1;
    }

    const result: TeamMemberPerformance[] = users.map((u) => {
      const data = userMap.get(u.id)!;
      return {
        userId: u.id,
        userName: u.name ?? "Unknown",
        role: u.role,
        bookingsWon: data.bookingsWon,
        revenueGenerated: data.revenueGenerated,
        leadsConverted: data.leadsConverted,
        avgDealSize:
          data.leadsConverted > 0
            ? data.revenueGenerated / data.leadsConverted
            : 0,
        conversionRate:
          data.totalLeads > 0
            ? Math.round((data.cohortWon / data.totalLeads) * 100)
            : 0,
      };
    });

    // Sort by revenue descending
    result.sort((a, b) => b.revenueGenerated - a.revenueGenerated);

    return serialize({ success: true as const, data: result });
  } catch (error) {
    console.error("[TEAM_PERFORMANCE_ERROR]", error);
    return { success: false as const, error: "Failed to load team performance" };
  }
}

// ============================================================
// 2. Venue Performance
// ============================================================

export async function getVenuePerformance(params?: {
  startDate?: string;
  endDate?: string;
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "performance:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const dateFilter = buildDateFilter(params?.startDate, params?.endDate);

    // CRM venue scope: only their own venues (no filter for other roles).
    const scope = await venueScopeFor(session.user);
    const venues = await prisma.venue.findMany({
      where: scope.scoped ? { isActive: true, id: { in: scope.venueIds } } : { isActive: true },
      select: {
        id: true,
        name: true,
        capacity: true,
        bookings: {
          where: dateFilter ? { createdAt: dateFilter } : undefined,
          select: {
            id: true,
            totalAmount: true,
            eventType: true,
            date: true,
            reviews: {
              select: { rating: true },
            },
          },
        },
      },
    });

    // Calculate the date range for utilization
    const now = new Date();
    const startDate = params?.startDate ? new Date(params.startDate) : new Date(now.getFullYear(), 0, 1);
    const endDate = params?.endDate ? new Date(params.endDate) : now;
    const totalDays = Math.max(
      1,
      Math.ceil(
        (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)
      )
    );
    // Each day can have up to 3 time slots (MORNING, AFTERNOON, EVENING)
    const totalSlots = totalDays * 3;

    const result: VenuePerformanceData[] = venues.map((venue) => {
      const totalBookings = venue.bookings.length;
      const totalRevenue = venue.bookings.reduce(
        (sum, b) => sum + Number(b.totalAmount),
        0
      );
      const avgBookingValue =
        totalBookings > 0 ? totalRevenue / totalBookings : 0;

      // Utilization: number of bookings / total possible slots
      const utilizationRate =
        totalSlots > 0
          ? Math.min(100, Math.round((totalBookings / totalSlots) * 100))
          : 0;

      // Top event type
      const eventTypeCounts = new Map<string, number>();
      for (const b of venue.bookings) {
        eventTypeCounts.set(
          b.eventType,
          (eventTypeCounts.get(b.eventType) ?? 0) + 1
        );
      }
      let topEventType = "N/A";
      let maxCount = 0;
      for (const [type, count] of eventTypeCounts) {
        if (count > maxCount) {
          topEventType = type;
          maxCount = count;
        }
      }

      // Average rating from reviews
      const allRatings = venue.bookings.flatMap((b) =>
        b.reviews.map((r) => r.rating)
      );
      const averageRating =
        allRatings.length > 0
          ? allRatings.reduce((s, r) => s + r, 0) / allRatings.length
          : 0;

      return {
        venueId: venue.id,
        venueName: venue.name,
        totalBookings,
        totalRevenue,
        avgBookingValue,
        utilizationRate,
        topEventType,
        averageRating,
      };
    });

    // Sort by revenue descending
    result.sort((a, b) => b.totalRevenue - a.totalRevenue);

    return serialize({ success: true as const, data: result });
  } catch (error) {
    console.error("[VENUE_PERFORMANCE_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to load venue performance",
    };
  }
}

// ============================================================
// 3. Leaderboard
// ============================================================

export async function getLeaderboard(params?: {
  metric?: "revenue" | "bookings" | "leads";
  period?: "month" | "quarter" | "year";
}) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "performance:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    // CRM venue scope: company-wide team analytics are not for a venue-scoped user.
    if (isVenueScopedRole(session.user.role as string)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const metric = params?.metric ?? "revenue";
    const period = params?.period ?? "month";

    // Calculate date range based on period
    // India's month / quarter / year (the server clock is UTC).
    const now = new Date();
    const { month: istMonth, year: istYear } = istMonthOf(now);
    const startMonth =
      period === "month" ? istMonth : period === "quarter" ? Math.floor((istMonth - 1) / 3) * 3 + 1 : 1;
    const startDate = istMonthWindow(istYear, startMonth).start;

    // Get internal users
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: [...INTERNAL_ROLES] },
      },
      select: { id: true, name: true, role: true },
    });

    const userMetrics = new Map<string, number>();
    for (const u of users) {
      userMetrics.set(u.id, 0);
    }

    if (metric === "revenue") {
      // Sum estimated value of leads WON in the period (by the day won; the
      // last-edited date moved a win into whatever month it was touched).
      const wonLeads = await prisma.lead.findMany({
        where: {
          deletedAt: null,
          ...(await wonInWhere({ gte: startDate, lte: now })),
        },
        select: { assignedToId: true, estimatedValue: true },
      });
      for (const lead of wonLeads) {
        if (lead.assignedToId && userMetrics.has(lead.assignedToId)) {
          userMetrics.set(
            lead.assignedToId,
            (userMetrics.get(lead.assignedToId) ?? 0) +
              Number(lead.estimatedValue ?? 0)
          );
        }
      }
    } else if (metric === "bookings") {
      // Count bookings sold by each user
      const bookings = await prisma.booking.findMany({
        where: {
          createdAt: { gte: startDate, lte: now },
        },
        select: { id: true },
      });
      for (const seller of (await bookingSellers(bookings.map((b) => b.id))).values()) {
        if (userMetrics.has(seller)) userMetrics.set(seller, (userMetrics.get(seller) ?? 0) + 1);
      }
    } else {
      // leads: count of leads WON in the period
      const wonLeads = await prisma.lead.findMany({
        where: {
          deletedAt: null,
          ...(await wonInWhere({ gte: startDate, lte: now })),
        },
        select: { assignedToId: true },
      });
      for (const lead of wonLeads) {
        if (lead.assignedToId && userMetrics.has(lead.assignedToId)) {
          userMetrics.set(
            lead.assignedToId,
            (userMetrics.get(lead.assignedToId) ?? 0) + 1
          );
        }
      }
    }

    // Build sorted leaderboard (top 10)
    const leaderboard: LeaderboardEntry[] = users
      .map((u) => ({
        userId: u.id,
        userName: u.name ?? "Unknown",
        role: u.role,
        metricValue: userMetrics.get(u.id) ?? 0,
      }))
      .sort((a, b) => b.metricValue - a.metricValue)
      .slice(0, 10);

    return serialize({ success: true as const, data: leaderboard });
  } catch (error) {
    console.error("[LEADERBOARD_ERROR]", error);
    return { success: false as const, error: "Failed to load leaderboard" };
  }
}

// ============================================================
// 4. Individual Metrics
// ============================================================

export async function getIndividualMetrics(
  userId: string,
  params?: { startDate?: string; endDate?: string }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "performance:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    // IDOR guard: a user may only view their OWN detailed metrics unless they
    // hold the elevated performance:manage permission (HR / managers / admins).
    const isSelf = userId === session.user.id;
    const canViewAny = hasPermission(
      session.user.role as string,
      "performance:manage"
    );
    if (!isSelf && !canViewAny) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const dateFilter = buildDateFilter(params?.startDate, params?.endDate);

    // Bookings this person sold
    const made = await prisma.booking.findMany({
      where: dateFilter ? { createdAt: dateFilter } : {},
      select: { id: true, totalAmount: true },
    });
    const sellers = await bookingSellers(made.map((b) => b.id));
    const bookings = made.filter((b) => sellers.get(b.id) === userId);
    const bookingsManaged = bookings.length;
    const revenueGenerated = bookings.reduce(
      (sum, b) => sum + Number(b.totalAmount),
      0
    );

    // Leads assigned and converted
    const leadsAssigned = await prisma.lead.count({
      where: {
        deletedAt: null,
        assignedToId: userId,
        ...(dateFilter ? { createdAt: dateFilter } : {}),
      },
    });

    // Conversion rate semantics: cohort = leads CREATED in the period. The WON
    // count must filter on the same date field (createdAt) as leadsAssigned
    // above so numerator and denominator cover the same lead cohort.
    const leadsConverted = await prisma.lead.count({
      where: {
        deletedAt: null,
        assignedToId: userId,
        status: "WON",
        ...(dateFilter ? { createdAt: dateFilter } : {}),
      },
    });

    const conversionRate =
      leadsAssigned > 0 ? Math.round((leadsConverted / leadsAssigned) * 100) : 0;

    // Tasks completed
    const tasksCompleted = await prisma.task.count({
      where: {
        assigneeId: userId,
        status: "DONE",
        ...(dateFilter ? { completedAt: dateFilter } : {}),
      },
    });

    // Average response time: time between lead creation and first status change
    // Approximated by average time from creation to updatedAt for leads that have been actioned
    const actionedLeads = await prisma.lead.findMany({
      where: {
        deletedAt: null,
        assignedToId: userId,
        status: { not: "NEW" },
        ...(dateFilter ? { createdAt: dateFilter } : {}),
      },
      select: { createdAt: true, updatedAt: true },
    });

    let avgResponseTime = 0;
    if (actionedLeads.length > 0) {
      const totalHours = actionedLeads.reduce((sum, lead) => {
        const diff =
          new Date(lead.updatedAt).getTime() -
          new Date(lead.createdAt).getTime();
        return sum + diff / (1000 * 60 * 60); // Convert to hours
      }, 0);
      avgResponseTime = Math.round(totalHours / actionedLeads.length);
    }

    // Rating: average review rating for bookings created by this user
    const reviews = await prisma.review.findMany({
      where: {
        booking: {
          createdById: userId,
        },
        ...(dateFilter ? { createdAt: dateFilter } : {}),
      },
      select: { rating: true },
    });
    const rating =
      reviews.length > 0
        ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
        : 0;

    const data: IndividualMetrics = {
      bookingsManaged,
      revenueGenerated,
      leadsAssigned,
      leadsConverted,
      conversionRate,
      avgResponseTime,
      tasksCompleted,
      rating,
    };

    return serialize({ success: true as const, data });
  } catch (error) {
    console.error("[INDIVIDUAL_METRICS_ERROR]", error);
    return {
      success: false as const,
      error: "Failed to load individual metrics",
    };
  }
}

// ============================================================
// 5. Get Team Members (for selection dropdown)
// ============================================================

export async function getTeamMembers() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }

    if (!hasPermission(session.user.role as string, "performance:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    // CRM venue scope: company-wide team analytics are not for a venue-scoped user.
    if (isVenueScopedRole(session.user.role as string)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: [...INTERNAL_ROLES] },
      },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    });

    return serialize({ success: true as const, data: users });
  } catch (error) {
    console.error("[TEAM_MEMBERS_ERROR]", error);
    return { success: false as const, error: "Failed to load team members" };
  }
}

// ============================================================
// 6. Daily Accountability Scorecard (EOD Management View)
// ============================================================

export interface DailyAccountabilityRow {
  userId: string;
  name: string;
  role: string;
  assignedToday: number;
  uncontactedNew: number;
  contactedToday: number;
  slaBreached: number;
  wonToday: number;
}

export async function getDailyAccountabilityScorecard() {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Unauthorized" };
    }
    if (!hasPermission(session.user.role as string, "performance:read")) {
      return { success: false as const, error: "Insufficient permissions" };
    }
    // CRM venue scope: company-wide team analytics are not for a venue-scoped user.
    if (isVenueScopedRole(session.user.role as string)) {
      return { success: false as const, error: "Insufficient permissions" };
    }

    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);

    const reps = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: ["SALES_EXEC", "SALES_HEAD"] },
      },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    });

    if (reps.length === 0) {
      return serialize({ success: true as const, data: [] as DailyAccountabilityRow[] });
    }

    const repIds = reps.map((r) => r.id);

    const [assignedTodayRows, openNewRows, contactedTodayRows, slaBreachRows, wonTodayRows] =
      await Promise.all([
        prisma.lead.groupBy({
          by: ["assignedToId"],
          where: {
            deletedAt: null,
            assignedToId: { in: repIds },
            createdAt: { gte: startOfDay },
          },
          _count: { _all: true },
        }),
        prisma.lead.groupBy({
          by: ["assignedToId"],
          where: {
            deletedAt: null,
            assignedToId: { in: repIds },
            status: "NEW",
          },
          _count: { _all: true },
        }),
        prisma.lead.groupBy({
          by: ["assignedToId"],
          where: {
            deletedAt: null,
            assignedToId: { in: repIds },
            status: { not: "NEW" },
            updatedAt: { gte: startOfDay },
          },
          _count: { _all: true },
        }),
        prisma.lead.groupBy({
          by: ["assignedToId"],
          where: {
            deletedAt: null,
            assignedToId: { in: repIds },
            status: "NEW",
            firstContactDue: { lt: now },
          },
          _count: { _all: true },
        }),
        prisma.lead.groupBy({
          by: ["assignedToId"],
          where: {
            deletedAt: null,
            assignedToId: { in: repIds },
            ...(await wonInWhere({ gte: startOfDay })),
          },
          _count: { _all: true },
        }),
      ]);

    const toMap = (rows: { assignedToId: string | null; _count: { _all: number } }[]) => {
      const m = new Map<string, number>();
      for (const r of rows) {
        if (r.assignedToId) m.set(r.assignedToId, r._count._all);
      }
      return m;
    };

    const mAssigned = toMap(assignedTodayRows);
    const mNew = toMap(openNewRows);
    const mContacted = toMap(contactedTodayRows);
    const mSla = toMap(slaBreachRows);
    const mWon = toMap(wonTodayRows);

    const data: DailyAccountabilityRow[] = reps.map((r) => ({
      userId: r.id,
      name: r.name || "Unnamed Rep",
      role: r.role,
      assignedToday: mAssigned.get(r.id) ?? 0,
      uncontactedNew: mNew.get(r.id) ?? 0,
      contactedToday: mContacted.get(r.id) ?? 0,
      slaBreached: mSla.get(r.id) ?? 0,
      wonToday: mWon.get(r.id) ?? 0,
    }));

    return serialize({ success: true as const, data });
  } catch (error) {
    console.error("[DAILY_ACCOUNTABILITY_ERROR]", error);
    return { success: false as const, error: "Failed to load daily accountability" };
  }
}

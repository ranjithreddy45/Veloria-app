import "server-only";
import { istDayOfMonth, istMonthOf, istMonthWindow } from "@/lib/crm/ist-month";
import { managesLeads } from "@/lib/crm/lead-filters";
import { NO_OWNER } from "@/lib/crm/lead-queue-params";
import { NO_MONTH, sumMonth, type TeamTarget } from "@/lib/crm/lead-team";
import { bookingsToGo, targetPlan, type TargetPlan } from "@/lib/crm/target-plan";
import { prisma } from "@/lib/prisma";

/**
 * Each person's target for this month. A target stays in force until it is
 * changed, so a month nobody has typed yet uses the latest earlier one. It ends
 * with the month a person leaves: an old target of theirs is not carried on.
 */
export async function targetsInForce(userId: string | null, now: Date) {
  const { year, month } = istMonthOf(now);
  const latest = await prisma.salesTarget.findMany({
    where: { ...(userId ? { userId } : {}), OR: [{ year: { lt: year } }, { year, month: { lte: month } }] },
    orderBy: [{ year: "desc" }, { month: "desc" }],
    distinct: ["userId"],
    select: { userId: true, year: true, month: true, bookings: true, bookingValue: true, achieved: true, achievedAt: true },
  });
  const carried = latest.filter((t) => t.year !== year || t.month !== month).map((t) => t.userId);
  if (carried.length === 0) return latest;
  const here = new Set((await prisma.user.findMany({ where: { id: { in: carried }, isActive: true }, select: { id: true } })).map((u) => u.id));
  return latest.filter((t) => (t.year === year && t.month === month) || here.has(t.userId));
}

/**
 * Leads marked Won this month (India time) and their booking value, per owner,
 * against their target. `userId` null = everyone.
 */
export async function monthAgainstTarget(userId: string | null, now: Date): Promise<Map<string, TeamTarget>> {
  const { year, month } = istMonthOf(now);
  const { start, end } = istMonthWindow(year, month);
  const [targets, won] = await Promise.all([
    targetsInForce(userId, now),
    prisma.lead.groupBy({
      by: ["assignedToId"],
      where: { deletedAt: null, status: "WON", wonAt: { gte: start, lt: end }, ...(userId ? { assignedToId: userId } : {}) },
      _count: { _all: true },
      _sum: { bookingValue: true },
    }),
  ]);
  const out = new Map<string, TeamTarget>();
  const of = (id: string) => {
    const t = out.get(id) ?? { ...NO_MONTH };
    out.set(id, t);
    return t;
  };
  for (const w of won) {
    Object.assign(of(w.assignedToId ?? NO_OWNER), { bookings: w._count._all, value: Number(w._sum.bookingValue ?? 0) });
  }
  for (const t of targets) {
    const entered = typedAmount(t, year, month);
    // Cleared targets (0 and 0) say nothing about this person.
    if (t.bookings === 0 && Number(t.bookingValue) === 0 && entered === null) continue;
    const row = of(t.userId);
    row.targetBookings = t.bookings;
    row.targetValue = Number(t.bookingValue);
    if (entered !== null) {
      row.value = entered;
      row.enteredAt = t.achievedAt;
    }
  }
  return out;
}

/** The amount a manager typed, for its own month only: unlike a target it never carries forward. */
export function typedAmount(
  t: { year: number; month: number; achieved: unknown },
  year: number,
  month: number,
): number | null {
  return t.year === year && t.month === month && t.achieved !== null ? Number(t.achieved) : null;
}

/**
 * The Head of Sales. The whole team's target is theirs: they make it when the
 * team does and miss it when the team does. Null = nobody chosen, or they left.
 */
export async function loadSalesHead(): Promise<{ id: string; name: string } | null> {
  const rules = await prisma.leadRules.findUnique({ where: { id: "default" }, select: { salesHeadId: true } });
  if (!rules?.salesHeadId) return null;
  const u = await prisma.user.findUnique({ where: { id: rules.salesHeadId }, select: { id: true, name: true, email: true, isActive: true } });
  return u?.isActive ? { id: u.id, name: u.name ?? u.email ?? "Unnamed" } : null;
}

export interface TargetBoard {
  /** "December" */
  month: string;
  /** The team's plan for a manager, the viewer's own for a salesperson. */
  plan: TargetPlan;
  team: boolean;
  /** Head of Sales: the team's plan is theirs, so they lead the list with it. */
  head: { name: string; isViewer: boolean } | null;
  bookings: { count: number; each: number } | null;
  /** Everyone with a target, furthest behind first. */
  people: { id: string; name: string; plan: TargetPlan }[];
  /** Booked by people without a target: in the team's total, in no row. */
  others: number;
  /** Some amounts were typed, not counted from the Won leads. */
  typed: boolean;
}

/**
 * What is left to do this month. A lead manager sees the team and each person;
 * a salesperson sees only their own. Null = nothing to aim at, so no panel.
 */
export async function loadTargetBoard(viewer: { id: string; role: string }, now: Date = new Date()): Promise<TargetBoard | null> {
  const team = managesLeads(viewer.role);
  const { day, days } = istDayOfMonth(now);
  const { year, month } = istMonthOf(now);
  const months = await monthAgainstTarget(team ? null : viewer.id, now);
  const whole = team ? sumMonth(months.values()) : (months.get(viewer.id) ?? null);
  const plan = targetPlan(whole, day, days);
  if (!whole || !plan) return null;

  const { start, end } = istMonthWindow(year, month);
  const rows = team
    ? [...months].flatMap(([id, m]) => {
        const p = targetPlan(m, day, days);
        return p ? [{ id, plan: p }] : [];
      })
    : [];
  const [won, head] = await Promise.all([
    prisma.lead.aggregate({
      where: { deletedAt: null, status: "WON", wonAt: { gte: start, lt: end }, bookingValue: { gt: 0 } },
      _count: { _all: true },
      _sum: { bookingValue: true },
    }),
    team ? loadSalesHead() : null,
  ]);
  const users = team
    ? await prisma.user.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const named = new Map(users.map((u) => [u.id, u]));
  // The Head of Sales's own bookings, if they have a target of their own, are one part of the team's.
  const nameOf = (id: string) => `${named.get(id)?.name ?? named.get(id)?.email ?? "Unknown"}${id === head?.id ? " (own bookings)" : ""}`;
  return {
    month: new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" }).format(now),
    plan,
    team,
    head: head && { name: head.name, isViewer: head.id === viewer.id },
    bookings: bookingsToGo(plan, { count: won._count._all, value: Number(won._sum.bookingValue ?? 0) }),
    people: rows
      .map((r) => ({ ...r, name: nameOf(r.id) }))
      .sort((a, b) => b.plan.behind / b.plan.target - a.plan.behind / a.plan.target || b.plan.toGo - a.plan.toGo || a.name.localeCompare(b.name)),
    others: plan.unit === "value" ? [...months].reduce((n, [, m]) => n + (targetPlan(m, day, days) ? 0 : m.value), 0) : 0,
    typed: whole.enteredAt !== null || !!whole.partTyped,
  };
}

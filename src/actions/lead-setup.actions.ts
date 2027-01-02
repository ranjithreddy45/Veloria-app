"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { logActivity } from "@/lib/activity-logger";
import { istMonthOf } from "@/lib/crm/ist-month";
import { leadRulesError, type LeadRuleSet } from "@/lib/crm/lead-rules";
import { loadLeadRules } from "@/lib/crm/lead-rules.server";
import { targetsInForce, typedAmount } from "@/lib/crm/sales-targets.server";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { isManagement, mayChangeTargets, ONLY_SALES_LEADERS, salesAccountabilityOn } from "@/lib/sales-ops/access.server";

// ============================================================
// Leads page → Rules and targets. For whoever may assign leads (Sales Heads,
// Admins, CRMs), the same people who see everyone's numbers.
// ============================================================

type Result<T> = { success: true; data: T } | { success: false; error: string };

const SALES_ROLES = ["SALES_HEAD", "SALES_EXEC", "CUSTOMER_RELATIONSHIP_MANAGER"];
/** People who see the whole team's numbers. */
const HEAD_ROLES = ["SALES_HEAD", "ADMIN", "SUPER_ADMIN"];
const MAX_VALUE = 10_000_000_000; // ₹1,000 crore a month: anything above is a typo

async function manager() {
  const session = await auth();
  if (!session?.user?.id || !hasPermission(session.user.role, "leads:assign")) return null;
  // Salespeople also hold the Sales Head role: nobody sets their own target.
  return (await mayChangeTargets(session.user)) ? session.user.id : null;
}

/** May the viewer open Rules and targets? */
export async function canChangeLeadSetup(): Promise<boolean> {
  return (await manager()) !== null;
}

export interface LeadSetup {
  rules: LeadRuleSet;
  venues: { id: string; name: string }[];
  /** `achieved` is the amount typed for this month, or null to count the Won leads. */
  people: { id: string; name: string; bookings: number; value: number; achieved: number | null; /** Margin to earn this month; null = none set. */ margin: number | null }[];
  /** Who can be Head of Sales, accountable for the team's target, and who is. */
  heads: { id: string; name: string }[];
  salesHeadId: string | null;
}

export async function getLeadSetup(): Promise<Result<LeadSetup>> {
  if (!(await manager())) return { success: false, error: ONLY_SALES_LEADERS };
  try {
    const now = new Date();
    const { year, month } = istMonthOf(now);
    const [rules, saved, heads, venues, targets, owners] = await Promise.all([
      loadLeadRules(),
      prisma.leadRules.findUnique({ where: { id: "default" }, select: { salesHeadId: true } }),
      prisma.user.findMany({ where: { isActive: true, role: { in: HEAD_ROLES as never } }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
      prisma.venue.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      targetsInForce(null, now),
      prisma.lead.findMany({
        where: { deletedAt: null, status: { notIn: ["WON", "LOST"] }, assignedToId: { not: null } },
        distinct: ["assignedToId"],
        select: { assignedToId: true },
      }),
    ]);
    // Everyone who sells, plus anyone else holding open leads or a target.
    const ids = [...owners.map((o) => o.assignedToId!), ...targets.map((t) => t.userId)];
    const users = await prisma.user.findMany({
      where: { isActive: true, OR: [{ role: { in: SALES_ROLES as never } }, { id: { in: ids } }] },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    });
    const target = new Map(targets.map((t) => [t.userId, t]));
    return {
      success: true,
      data: {
        rules,
        venues,
        heads: heads.map((u) => ({ id: u.id, name: u.name ?? u.email ?? "Unnamed" })),
        salesHeadId: heads.some((u) => u.id === saved?.salesHeadId) ? saved!.salesHeadId : null,
        people: users.map((u) => ({
          id: u.id,
          name: u.name ?? u.email ?? "Unnamed",
          bookings: target.get(u.id)?.bookings ?? 0,
          value: Number(target.get(u.id)?.bookingValue ?? 0),
          achieved: target.has(u.id) ? typedAmount(target.get(u.id)!, year, month) : null,
          margin: target.get(u.id)?.marginTarget == null ? null : Number(target.get(u.id)!.marginTarget),
        })),
      },
    };
  } catch (e) {
    console.error("[GET_LEAD_SETUP_ERROR]", e);
    return { success: false, error: "The rules could not be loaded." };
  }
}

export async function saveLeadRules(input: LeadRuleSet): Promise<Result<null>> {
  const userId = await manager();
  if (!userId) return { success: false, error: ONLY_SALES_LEADERS };
  const rules: LeadRuleSet = {
    staleNewHours: Number(input?.staleNewHours),
    staleOpenDays: Number(input?.staleOpenDays),
    minGuests: Number(input?.minGuests),
    byVenue: Object.fromEntries(Object.entries(input?.byVenue ?? {}).map(([id, n]) => [id, Number(n)])),
  };
  const wrong = leadRulesError(rules);
  if (wrong) return { success: false, error: wrong };
  try {
    const known = await prisma.venue.count({ where: { id: { in: Object.keys(rules.byVenue) } } });
    if (known !== Object.keys(rules.byVenue).length) return { success: false, error: "One of the properties no longer exists. Reopen this and try again." };
    const { byVenue, ...main } = rules;
    await prisma.$transaction([
      prisma.leadRules.upsert({
        where: { id: "default" },
        create: { id: "default", ...main, updatedById: userId },
        update: { ...main, updatedById: userId },
      }),
      prisma.leadPropertyRule.deleteMany({ where: { venueId: { notIn: Object.keys(byVenue) } } }),
      ...Object.entries(byVenue).map(([venueId, minGuests]) =>
        prisma.leadPropertyRule.upsert({ where: { venueId }, create: { venueId, minGuests }, update: { minGuests } }),
      ),
    ]);
    await logActivity({ userId, action: "lead_rules_set", entityType: "LeadRules", entityId: "default", changes: { ...main, byVenue } });
    revalidatePath("/leads");
    return { success: true, data: null };
  } catch (e) {
    console.error("[SAVE_LEAD_RULES_ERROR]", e);
    return { success: false, error: "The rules could not be saved. Please try again." };
  }
}

/** Head of Sales: whose name the team's target carries. Null = nobody. */
export async function saveSalesHead(userId: string | null): Promise<Result<null>> {
  const actorId = await manager();
  if (!actorId) return { success: false, error: ONLY_SALES_LEADERS };
  // Who answers for the team's target is management's decision.
  if ((await salesAccountabilityOn()) && !isManagement((await auth())?.user)) return { success: false, error: "Only management can change the Head of Sales." };
  try {
    if (userId !== null && !(await prisma.user.count({ where: { id: String(userId), isActive: true, role: { in: HEAD_ROLES as never } } }))) {
      return { success: false, error: "The Head of Sales must be an active Sales Head or Admin." };
    }
    const before = await prisma.leadRules.findUnique({ where: { id: "default" }, select: { salesHeadId: true } });
    await prisma.leadRules.upsert({ where: { id: "default" }, create: { id: "default", salesHeadId: userId, updatedById: actorId }, update: { salesHeadId: userId, updatedById: actorId } });
    await logActivity({ userId: actorId, action: "sales_head_set", entityType: "LeadRules", entityId: "default", changes: { from: before?.salesHeadId ?? null, to: userId } });
    revalidatePath("/dashboard");
    return { success: true, data: null };
  } catch (e) {
    console.error("[SAVE_SALES_HEAD_ERROR]", e);
    return { success: false, error: "The Head of Sales could not be saved. Please try again." };
  }
}

/** Targets from this month on. Earlier months keep the targets they had. */
export async function saveSalesTargets(input: { userId: string; bookings: number; value: number; achieved: number | null }[]): Promise<Result<null>> {
  const actorId = await manager();
  if (!actorId) return { success: false, error: ONLY_SALES_LEADERS };
  const rows = (Array.isArray(input) ? input : []).slice(0, 200).map((r) => ({
    userId: String(r.userId),
    bookings: Number(r.bookings),
    value: Number(r.value),
    achieved: r.achieved === null || r.achieved === undefined ? null : Number(r.achieved),
  }));
  const amount = (n: number) => Number.isFinite(n) && n >= 0 && n <= MAX_VALUE;
  if (rows.some((r) => !Number.isInteger(r.bookings) || r.bookings < 0 || r.bookings > 1000 || !amount(r.value) || (r.achieved !== null && !amount(r.achieved)))) {
    return { success: false, error: "Targets must be 0 or more: up to 1,000 bookings a month and a sensible amount in rupees." };
  }
  if (rows.length === 0) return { success: true, data: null };
  try {
    if ((await prisma.user.count({ where: { id: { in: rows.map((r) => r.userId) } } })) !== new Set(rows.map((r) => r.userId)).size) {
      return { success: false, error: "One of these people no longer exists. Reopen this and try again." };
    }
    const { year, month } = istMonthOf();
    const before = new Map(
      (await prisma.salesTarget.findMany({ where: { year, month, userId: { in: rows.map((r) => r.userId) } } })).map((t) => [t.userId, t]),
    );
    const now = new Date();
    // A month's first row replaces the one carried from an earlier month, so it takes the margin target along.
    const inForce = new Map((await targetsInForce(null, now)).map((t) => [t.userId, t]));
    /** The date shown beside the amount is when the amount itself last changed. */
    const typed = (r: (typeof rows)[number]) => {
      const old = before.get(r.userId);
      const same = old && old.achieved !== null && r.achieved !== null && Number(old.achieved) === r.achieved;
      return { achieved: r.achieved, achievedAt: r.achieved === null ? null : same ? old.achievedAt : now };
    };
    await prisma.$transaction(
      rows.map((r) =>
        prisma.salesTarget.upsert({
          where: { userId_year_month: { userId: r.userId, year, month } },
          create: { userId: r.userId, year, month, bookings: r.bookings, bookingValue: r.value, marginTarget: inForce.get(r.userId)?.marginTarget ?? null, ...typed(r), setById: actorId },
          update: { bookings: r.bookings, bookingValue: r.value, ...typed(r), setById: actorId },
        }),
      ),
    );
    await logActivity({ userId: actorId, action: "sales_targets_set", entityType: "SalesTarget", entityId: `${year}-${month}`, changes: { rows } });
    revalidatePath("/leads");
    return { success: true, data: null };
  } catch (e) {
    console.error("[SAVE_SALES_TARGETS_ERROR]", e);
    return { success: false, error: "The targets could not be saved. Please try again." };
  }
}

/** Margin targets from this month on, in rupees without GST. 0 clears one. The sales targets beside them stay as they are. */
export async function saveMarginTargets(input: { userId: string; margin: number }[]): Promise<Result<null>> {
  const actorId = await manager();
  if (!actorId) return { success: false, error: ONLY_SALES_LEADERS };
  const rows = (Array.isArray(input) ? input : []).slice(0, 200).map((r) => ({ userId: String(r.userId), margin: Number(r.margin) }));
  if (rows.some((r) => !Number.isFinite(r.margin) || r.margin < 0 || r.margin > MAX_VALUE)) return { success: false, error: "Margin targets must be 0 or more, in rupees." };
  if (rows.length === 0) return { success: true, data: null };
  try {
    const ids = [...new Set(rows.map((r) => r.userId))];
    if (ids.length !== rows.length || (await prisma.user.count({ where: { id: { in: ids } } })) !== ids.length) {
      return { success: false, error: "One of these people no longer exists. Reopen this and try again." };
    }
    const now = new Date();
    const { year, month } = istMonthOf(now);
    // A month's first row replaces the one carried from an earlier month, so it takes the sales target along.
    const inForce = new Map((await targetsInForce(null, now)).map((t) => [t.userId, t]));
    await prisma.$transaction(
      rows.map((r) => {
        const marginTarget = r.margin > 0 ? Math.round(r.margin * 100) / 100 : null;
        const old = inForce.get(r.userId);
        return prisma.salesTarget.upsert({
          where: { userId_year_month: { userId: r.userId, year, month } },
          create: { userId: r.userId, year, month, bookings: old?.bookings ?? 0, bookingValue: old?.bookingValue ?? 0, marginTarget, setById: actorId },
          update: { marginTarget, setById: actorId },
        });
      }),
    );
    await logActivity({ userId: actorId, action: "margin_targets_set", entityType: "SalesTarget", entityId: `${year}-${month}`, changes: { rows } });
    revalidatePath("/dashboard");
    return { success: true, data: null };
  } catch (e) {
    console.error("[SAVE_MARGIN_TARGETS_ERROR]", e);
    return { success: false, error: "The targets could not be saved. Please try again." };
  }
}

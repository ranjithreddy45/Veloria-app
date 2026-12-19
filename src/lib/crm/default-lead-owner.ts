import { prisma } from "@/lib/prisma";

// ============================================================
// Who owns a lead nothing else routed.
//
// When no assignment rule (or team rotation) picks an owner, an inbound lead
// still needs one: the Leads list opens on "My leads", so an unowned lead is
// invisible. That fallback used to be "the first active admin" from a query
// with no ORDER BY, i.e. whichever admin row Postgres returned first. In
// production that was Venkat, which nobody chose.
//
// Now it is named people: DEFAULT_LEAD_OWNER_EMAIL, one address or several with
// commas (Sunitha and Nayana since Dec 2026). Several take turns, one lead each.
// Anyone deactivated or not in a role that can own leads is skipped; if nobody
// is left it falls back to the longest-standing active admin, in a fixed order,
// so the answer never depends on row order.
// ============================================================

export const DEFAULT_LEAD_OWNER_ENV = "DEFAULT_LEAD_OWNER_EMAIL";

/** Roles that can own a sales lead (mirrors ASSIGNABLE_ROLES in lead.actions.ts). */
const OWNER_ROLES = [
  "SALES_EXEC",
  "SALES_HEAD",
  "EVENT_COORDINATOR",
  "ADMIN",
  "SUPER_ADMIN",
  // A Customer Relationship Manager can own leads (CRM venue scope).
  "CUSTOMER_RELATIONSHIP_MANAGER",
] as const;

const CACHE_MS = 5 * 60 * 1000;
let cached: { ids: string[]; at: number } | null = null;

/** Test hook. */
export function resetDefaultLeadOwnerCache(): void {
  cached = null;
}

/** Everyone who takes leads nothing else routed, in the order they are named. */
export async function getDefaultLeadOwnerIds(now: number = Date.now()): Promise<string[]> {
  if (cached && now - cached.at < CACHE_MS) return cached.ids;

  let ids: string[] = [];
  const emails = [...new Set((process.env[DEFAULT_LEAD_OWNER_ENV] ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (emails.length > 0) {
    const named = await prisma.user.findMany({
      where: {
        OR: emails.map((e) => ({ email: { equals: e, mode: "insensitive" as const } })),
        isActive: true,
        role: { in: [...OWNER_ROLES] },
      },
      select: { id: true, email: true },
    });
    ids = emails.flatMap((e) => named.find((u) => u.email?.toLowerCase() === e)?.id ?? []);
    if (ids.length < emails.length) {
      console.warn(`[DEFAULT_LEAD_OWNER] ${emails.length - ids.length} of ${emails.length} people in ${DEFAULT_LEAD_OWNER_ENV} cannot own leads${ids.length ? "" : "; using the first admin"}`);
    }
  }
  if (ids.length === 0) {
    const admin = await prisma.user.findFirst({
      where: { role: { in: ["SUPER_ADMIN", "ADMIN"] }, isActive: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    if (admin) ids = [admin.id];
  }
  if (ids.length > 0) cached = { ids, at: now };
  return ids;
}

/**
 * Who takes one new lead (or one customer to call back). Takes a turn when there
 * are several, so never call it just to find out who the default owners are.
 */
export async function getDefaultLeadOwnerId(now: number = Date.now()): Promise<string | null> {
  const ids = await getDefaultLeadOwnerIds(now);
  if (ids.length < 2) return ids[0] ?? null;
  try {
    // One atomic step, so two leads arriving together get different people.
    const { defaultOwnerTurn } = await prisma.leadRules.upsert({
      where: { id: "default" },
      create: { id: "default", defaultOwnerTurn: 1 },
      update: { defaultOwnerTurn: { increment: 1 } },
      select: { defaultOwnerTurn: true },
    });
    return ids[(defaultOwnerTurn - 1) % ids.length];
  } catch (e) {
    // A lead with an owner matters more than whose turn it was.
    console.error("[DEFAULT_LEAD_OWNER] turn not taken:", e);
    return ids[0];
  }
}

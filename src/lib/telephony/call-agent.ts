import { prisma } from "@/lib/prisma";

/** Roles a call can be credited to. Admins are excluded so a key can't file calls (or earn points) as them. */
export const CALL_AGENT_ROLES = [
  "SALES_EXEC",
  "SALES_HEAD",
  "EVENT_COORDINATOR",
  "STAFF",
  "BD_EXECUTIVE",
  "BD_HEAD",
  "OPERATIONS",
  "OPERATIONS_HEAD",
  "PROPERTY_MANAGER",
  "MARKETING",
  // Customer Relationship Manager — their calls are credited to them.
  "CUSTOMER_RELATIONSHIP_MANAGER",
] as const;

/**
 * CallVibe often holds only a first name ("Rishav") for someone the app knows
 * by full name. Credit the call when exactly one active rep has that first
 * name; with two, credit neither. Asked only after email and exact name fail.
 */
export async function findAgentByFirstName(name: string | null | undefined): Promise<string | null> {
  const first = name?.trim();
  if (!first || /[\s%_\\]/.test(first)) return null;
  const reps = await prisma.user.findMany({
    where: {
      isActive: true,
      role: { in: [...CALL_AGENT_ROLES] },
      name: { startsWith: `${first} `, mode: "insensitive" },
    },
    select: { id: true },
    take: 2,
  });
  return reps.length === 1 ? reps[0]!.id : null;
}

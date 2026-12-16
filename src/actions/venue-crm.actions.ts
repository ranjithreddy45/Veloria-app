"use server";

// ============================================================
// Settings → Venue CRMs & targets: allocate each venue's Customer
// Relationship Manager and set its monthly targets.
// ------------------------------------------------------------
// One CRM per venue (VenueCrmAssignment.venueId is unique); one CRM can own
// several venues. Targets are per venue per India calendar month.
//
// Every action requires settings:venues (Admin, Super Admin, Finance), checked
// with the override-aware rule middleware applies. A CRM's own home page reads
// targets through src/lib/crm-venue/targets.ts, not through these actions.
// ============================================================

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { sessionAllows } from "@/lib/permission-claims";
import { isVenueScopedRole } from "@/lib/roles";
import { logActivity } from "@/lib/activity-logger";
import { getVenueMonthProgress, type VenueMonthProgress } from "@/lib/crm-venue/targets";

type Result<T> = { success: true; data: T } | { success: false; error: string };

const PAGE_PATH = "/settings/venue-crm";
const CRM_ROLE = "CUSTOMER_RELATIONSHIP_MANAGER";
const MAX_MONEY = 1_000_000_000_000; // ₹1 lakh crore: anything above is a typo
const MAX_EVENTS = 100_000;

async function requireManager(): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Unauthorized" };
  // A CRM never allocates venues or sets targets, even if a Settings → Roles
  // override grants it settings:venues: it could hand itself another venue.
  if (isVenueScopedRole(session.user.role)) {
    return { ok: false, error: "You don't have permission to manage venue CRMs and targets." };
  }
  if (!sessionAllows(session, "settings:venues")) {
    return { ok: false, error: "You don't have permission to manage venue CRMs and targets." };
  }
  return { ok: true, userId: session.user.id };
}

function validMonth(year: unknown, month: unknown): { year: number; month: number } | null {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || !Number.isInteger(m) || y < 2020 || y > 2100 || m < 1 || m > 12) return null;
  return { year: y, month: m };
}

export interface VenueCrmOverview {
  year: number;
  month: number;
  venues: VenueMonthProgress[];
  /** Active staff with the Customer Relationship Manager role. */
  crmUsers: { id: string; name: string | null; email: string | null }[];
}

/** Every active venue with its CRM, the month's targets and actuals, and the CRMs to choose from. */
export async function getVenueCrmOverview(year: number, month: number): Promise<Result<VenueCrmOverview>> {
  const gate = await requireManager();
  if (!gate.ok) return { success: false, error: gate.error };
  const ym = validMonth(year, month);
  if (!ym) return { success: false, error: "Pick a valid month." };

  const [venues, crmUsers] = await Promise.all([
    prisma.venue.findMany({ where: { isActive: true }, select: { id: true } }),
    prisma.user.findMany({
      where: { role: CRM_ROLE, isActive: true },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const progress = await getVenueMonthProgress(venues.map((v) => v.id), ym.year, ym.month);
  return { success: true, data: { ...ym, venues: progress, crmUsers } };
}

/**
 * Give a venue its CRM, or take it away (userId null). Replaces any earlier
 * CRM of that venue; the user must be an active Customer Relationship Manager.
 */
export async function setVenueCrm(venueId: string, userId: string | null): Promise<Result<null>> {
  const gate = await requireManager();
  if (!gate.ok) return { success: false, error: gate.error };
  if (typeof venueId !== "string" || !venueId) return { success: false, error: "Pick a venue." };

  const venue = await prisma.venue.findUnique({ where: { id: venueId }, select: { id: true, name: true } });
  if (!venue) return { success: false, error: "Venue not found." };

  const before = await prisma.venueCrmAssignment.findUnique({ where: { venueId }, select: { userId: true } });

  if (!userId) {
    if (before) await prisma.venueCrmAssignment.delete({ where: { venueId } });
  } else {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } });
    if (!user || user.role !== CRM_ROLE || !user.isActive) {
      return { success: false, error: "Choose an active user with the Customer Relationship Manager role." };
    }
    await prisma.venueCrmAssignment.upsert({
      where: { venueId },
      create: { venueId, userId, assignedById: gate.userId },
      update: { userId, assignedById: gate.userId },
    });
  }

  await logActivity({
    userId: gate.userId,
    action: userId ? "VENUE_CRM_ASSIGNED" : "VENUE_CRM_REMOVED",
    entityType: "Venue",
    entityId: venueId,
    changes: { venue: venue.name, from: before?.userId ?? null, to: userId ?? null },
  });
  revalidatePath(PAGE_PATH);
  return { success: true, data: null };
}

export interface VenueTargetInput {
  venueId: string;
  year: number;
  month: number;
  bookedValueTarget: number;
  eventsTarget: number;
  collectedTarget: number;
}

/** Set (or overwrite) one venue's targets for one month. All three at once; zero means "no target". */
export async function setVenueMonthlyTarget(input: VenueTargetInput): Promise<Result<null>> {
  const gate = await requireManager();
  if (!gate.ok) return { success: false, error: gate.error };
  const ym = validMonth(input?.year, input?.month);
  if (!ym) return { success: false, error: "Pick a valid month." };

  const booked = Number(input.bookedValueTarget);
  const events = Number(input.eventsTarget);
  const collected = Number(input.collectedTarget);
  if (![booked, collected].every((n) => Number.isFinite(n) && n >= 0 && n <= MAX_MONEY)) {
    return { success: false, error: "Enter rupee targets of zero or more." };
  }
  if (!Number.isInteger(events) || events < 0 || events > MAX_EVENTS) {
    return { success: false, error: "Enter a whole number of events, zero or more." };
  }

  const venue = await prisma.venue.findUnique({ where: { id: input.venueId }, select: { id: true, name: true } });
  if (!venue) return { success: false, error: "Venue not found." };

  const data = {
    bookedValueTarget: Math.round(booked * 100) / 100,
    eventsTarget: events,
    collectedTarget: Math.round(collected * 100) / 100,
    setById: gate.userId,
  };
  await prisma.venueMonthlyTarget.upsert({
    where: { venueId_year_month: { venueId: venue.id, year: ym.year, month: ym.month } },
    create: { venueId: venue.id, ...ym, ...data },
    update: data,
  });

  await logActivity({
    userId: gate.userId,
    action: "VENUE_TARGET_SET",
    entityType: "Venue",
    entityId: venue.id,
    changes: { venue: venue.name, ...ym, bookedValueTarget: data.bookedValueTarget, eventsTarget: events, collectedTarget: data.collectedTarget },
  });
  revalidatePath(PAGE_PATH);
  revalidatePath("/dashboard");
  return { success: true, data: null };
}

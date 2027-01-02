import "server-only";
import type { Prisma } from "@prisma/client";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { shiftDayKey } from "@/lib/crm/ist-month";
import { istTodayKey } from "@/lib/india-time";
import { loadBookingMenu } from "@/lib/ops/beo-content";
import { eventGaps, handoverWords } from "@/lib/ops/event-gaps";
import { computeOperationReadiness } from "@/lib/ops/state-machine";
import { prisma } from "@/lib/prisma";
import { slotLabel } from "@/lib/sales/slot";

// Upcoming events with what each still lacks. Reads only; the caller checks
// operations:read. Carries no amounts and no customer contact details.

/** Booking.date is a plain day (@db.Date), so a day is its UTC midnight. */
const dayAt = (key: string) => new Date(`${key}T00:00:00Z`);

/** Not over and not called off, from today in India to `days` days ahead. */
export function upcomingWhere(days: number | null): Prisma.BookingWhereInput {
  const today = istTodayKey();
  return {
    date: { gte: dayAt(today), ...(days === null ? {} : { lte: dayAt(shiftDayKey(today, days)) }) },
    status: { notIn: ["CANCELLED", "COMPLETED"] },
  };
}

const SELECT = {
  id: true, bookingNumber: true, eventName: true, eventType: true, date: true, timeSlot: true, guestCount: true, status: true, hallBooked: true,
  venue: { select: { name: true } },
  handoverMeeting: { select: { status: true, scheduledAt: true, slaDueAt: true } },
  _count: { select: { shifts: true } },
  bookingVendors: { select: { status: true } },
  operation: {
    select: {
      id: true, signedOffAt: true,
      staffAssignments: { select: { status: true } },
      vendorAssignments: { select: { status: true } },
      kitchenPlans: { select: { status: true }, take: 1 },
      beos: { select: { status: true }, take: 1 },
    },
  },
} satisfies Prisma.BookingSelect;

const CONFIRMED = new Set(["CONFIRMED", "IN_PROGRESS"]);

export interface EventReadiness {
  id: string;
  bookingNumber: string;
  event: string;
  eventType: string;
  date: string;
  slot: string;
  hall: string;
  guests: number;
  status: string;
  handover: string;
  /** The booking page's own checklist. Null = no event plan. */
  checks: { ready: number; of: number; canGoLive: boolean } | null;
  notReady: string[];
  noStaff: boolean;
  noVendors: boolean;
}

/** These bookings, soonest first, each with what it lacks. */
export async function loadEventReadiness(where: Prisma.BookingWhereInput, take: number, now: Date = new Date()): Promise<EventReadiness[]> {
  const bookings = await prisma.booking.findMany({ where, select: SELECT, orderBy: [{ date: "asc" }, { id: "asc" }], take });
  const out: EventReadiness[] = [];
  for (const b of bookings) {
    const op = b.operation;
    const confirmed = CONFIRMED.has(b.status);
    const openTask: Prisma.ExecutionTaskWhereInput = { isMandatory: true, status: { not: "COMPLETED" }, phase: { plan: { bookingId: b.id } } };
    const [readiness, menu, openMandatoryTasks, unassignedMandatoryTasks, openRequisitions, openDispatches, looseBeo, looseKitchen] = confirmed
      ? await Promise.all([
          op ? computeOperationReadiness(op.id) : null,
          loadBookingMenu(b.id, b.guestCount),
          prisma.executionTask.count({ where: openTask }),
          prisma.executionTask.count({ where: { ...openTask, assigneeId: null } }),
          prisma.purchaseRequisition.count({ where: { bookingId: b.id, status: { in: ["PENDING", "APPROVED", "ORDERED"] } } }),
          prisma.dispatchOrder.count({ where: { bookingId: b.id, status: { in: ["PLANNED", "DISPATCHED"] } } }),
          // Older sheets and plans hang off the booking, not the event plan.
          op?.beos[0] ?? prisma.beo.findFirst({ where: { bookingId: b.id }, select: { status: true } }),
          op?.kitchenPlans[0] ?? prisma.kitchenPlan.findFirst({ where: { bookingId: b.id }, select: { status: true } }),
        ])
      : [null, null, 0, 0, 0, 0, null, null];
    const staff = (op?.staffAssignments.length ?? 0) + b._count.shifts;
    const placed = op?.vendorAssignments ?? [];
    const vendors = Math.max(b.bookingVendors.length, placed.length);
    const h = b.handoverMeeting;
    out.push({
      id: b.id,
      bookingNumber: b.bookingNumber,
      event: b.eventName,
      eventType: b.eventType,
      date: b.date.toISOString().slice(0, 10),
      slot: slotLabel(b.timeSlot),
      hall: [b.venue.name, b.hallBooked].filter(Boolean).join(", "),
      guests: b.guestCount,
      status: b.status,
      handover: !confirmed
        ? "Not due until the booking is confirmed"
        : handoverWords(h && { status: h.status, scheduledAt: h.scheduledAt && formatFollowUp(h.scheduledAt), late: !!h.slaDueAt && h.slaDueAt < now }),
      checks: readiness && { ready: readiness.readyCount, of: readiness.totalCount, canGoLive: readiness.canGoLive },
      notReady: eventGaps({
        confirmed,
        guestCount: b.guestCount,
        hasOperation: !!op,
        functionSheet: looseBeo?.status ?? null,
        openMandatoryTasks,
        unassignedMandatoryTasks,
        staff,
        staffUnconfirmed: (op?.staffAssignments ?? []).filter((s) => s.status === "ASSIGNED").length,
        vendors,
        vendorsUnconfirmed: placed.length ? placed.filter((v) => v.status !== "CONFIRMED").length : b.bookingVendors.filter((v) => v.status === "PENDING").length,
        kitchenPlan: looseKitchen?.status ?? null,
        hasMenu: !!menu,
        openRequisitions,
        openDispatches,
        signedOff: !!op?.signedOffAt,
      }),
      noStaff: confirmed && staff === 0,
      noVendors: confirmed && vendors === 0,
    });
  }
  return out;
}

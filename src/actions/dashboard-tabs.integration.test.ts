import { afterAll, beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";

// Real database, synthetic rows. Only against a database whose name ends in _test.
const live = /_test(\?|$)/.test(process.env.DATABASE_URL ?? "");
const describe = vitestDescribe.skipIf(!live);

let session: { user: Record<string, unknown> } | null = null;
vi.mock("@/../auth", () => ({ auth: async () => session }));

import { getFollowUpsFor } from "@/actions/dashboard-attention.actions";
import { getDashboardDay, getEventsForDate, getEventWeek } from "@/actions/dashboard-full.actions";
import { buildLeadListWhere } from "@/lib/crm/lead-filters";
import { loadFollowUpHolders, loadFollowUps } from "@/lib/home/needs-attention.server";

const tag = `dash-tabs-${Date.now()}`;
const HOUR = 3_600_000;
const users: string[] = [];
const leads: string[] = [];
let contactId = "";
let venueId = "";

const lead = async (over: Record<string, unknown>) => {
  const l = await prisma.lead.create({ data: { title: tag, contactId, createdById: users[0]!, assignedToId: users[0]!, status: "CONTACTED", ...over } as never });
  leads.push(l.id);
  return l.id;
};
const booking = (date: string, n: number) =>
  prisma.booking.create({
    data: { bookingNumber: `${tag}-${n}`, eventName: `${tag} ${n}`, eventType: "Wedding", status: "CONFIRMED", date: new Date(`${date}T00:00:00Z`), timeSlot: "EVENING", guestCount: 100, totalAmount: 1, venueId, contactId, createdById: users[0]! },
  });

describe("dashboard tabs", () => {
  beforeAll(async () => {
    for (const n of ["a", "b"]) users.push((await prisma.user.create({ data: { email: `${tag}-${n}@example.test`, name: `${tag} ${n}`, role: "SALES_EXEC" } })).id);
    contactId = (await prisma.contact.create({ data: { firstName: "Test", lastName: tag } })).id;
    venueId = (await prisma.venue.create({ data: { name: tag, capacity: 100, pricePerSlot: 1 } })).id;
  });
  afterAll(async () => {
    await prisma.booking.deleteMany({ where: { bookingNumber: { startsWith: tag } } });
    await prisma.lead.deleteMany({ where: { id: { in: leads } } });
    await prisma.contact.deleteMany({ where: { id: contactId } });
    await prisma.venue.deleteMany({ where: { id: venueId } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  });

  it("counts a waiting lead once, and leaves out future, closed and deleted ones", async () => {
    const past = (h: number) => new Date(Date.now() - h * HOUR);
    const both = await lead({ followUpDate: past(5), firstContactDue: past(9) }); // late AND overdue: one row
    const due = await lead({ followUpDate: past(2) });
    await lead({ followUpDate: new Date(Date.now() + HOUR) });
    await lead({ followUpDate: past(2), status: "WON" });
    await lead({ followUpDate: past(2), deletedAt: new Date() });
    await lead({ followUpDate: past(2), assignedToId: users[1]! });

    const mine = await loadFollowUps(users[0]!);
    expect(mine.total).toBe(2);
    expect(mine.rows.map((r) => r.id)).toEqual([`lead-${both}`, `lead-${due}`]);
    expect(mine.rows[0]!.what).toMatch(/no first reply yet/i);

    // "Open the full list" (/leads?due=waiting) holds exactly these leads.
    const { where } = buildLeadListWhere({ due: "waiting", scope: "all" }, { id: users[0]!, role: "SUPER_ADMIN" });
    expect((await prisma.lead.findMany({ where: { AND: [where, { assignedToId: users[0]! }] }, select: { id: true } })).map((l) => l.id).sort()).toEqual([both, due].sort());

    const holders = await loadFollowUpHolders();
    expect(holders.find((h) => h.id === users[0])?.count).toBe(2);
    expect(holders.find((h) => h.id === users[1])?.count).toBe(1);
  });

  it("the person picker answers staff who may see leads, and nobody else", async () => {
    session = null;
    expect((await getFollowUpsFor(null)).success).toBe(false);
    session = { user: { id: users[0], role: "CLIENT" } };
    expect((await getFollowUpsFor(null)).success).toBe(false);
    session = { user: { id: users[0], role: "SALES_EXEC", permsDel: ["leads:read"] } };
    expect((await getFollowUpsFor(null)).success).toBe(false);
    session = { user: { id: users[0], role: "SALES_EXEC" } };
    expect((await getFollowUpsFor(users[1]!)).success).toBe(true);
    expect((await getFollowUpsFor("no such/id")).success).toBe(false);
  });

  it("a lead named after its phone number shows only the last 4 digits", async () => {
    const c = await prisma.contact.create({ data: { firstName: "919800000123", lastName: "" } });
    const id = await lead({ contactId: c.id, assignedToId: users[1]!, followUpDate: new Date(Date.now() - HOUR) });
    const { rows } = await loadFollowUps(users[1]!);
    expect(rows.find((r) => r.id === `lead-${id}`)?.name).toBe("Caller ••••0123");
    await prisma.lead.delete({ where: { id } });
    await prisma.contact.delete({ where: { id: c.id } });
  });

  // Booking.date is a calendar date (UTC midnight); the week starts Monday 00:00
  // in India, which is still Sunday in UTC.
  it("a week holds Monday to Sunday, and a day only its own events", async () => {
    session = { user: { id: users[0], role: "SUPER_ADMIN" } };
    await booking("2031-03-02", 1); // the Sunday before
    await booking("2031-03-03", 2); // Monday
    await booking("2031-03-09", 3); // Sunday
    await booking("2031-03-10", 4); // the Monday after
    const week = await getEventWeek("2031-03-05");
    expect(week.success && week.data.map((d) => [d.key, d.count])).toEqual([
      ["2031-03-03", 1],
      ["2031-03-04", 0],
      ["2031-03-05", 0],
      ["2031-03-06", 0],
      ["2031-03-07", 0],
      ["2031-03-08", 0],
      ["2031-03-09", 1],
    ]);
    const monday = await getEventsForDate("2031-03-03");
    expect(monday.success && monday.data?.map((e) => e.eventName)).toEqual([`${tag} 2`]);
    // Someone who may not see hall bookings still gets the day, without halls.
    session = { user: { id: users[0], role: "HR_MANAGER" } };
    const day = await getDashboardDay("2031-03-09");
    expect(day.success && [day.data.events.map((e) => e.eventName), day.data.halls]).toEqual([[`${tag} 3`], []]);
    session = { user: { id: users[0], role: "CLIENT" } };
    expect((await getDashboardDay("2031-03-09")).success).toBe(false);
    expect((await getEventWeek("2031-03-05")).success).toBe(false);
  });
});

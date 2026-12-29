// ============================================================
// A win counts in the month the customer closed, not the month someone pressed
// Won. Real code against the test DB: the Leads page filter, the counts that
// share it, marking Won with an earlier day, and who may change the day.
// ============================================================

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const authMock = vi.fn();
vi.mock("@/../auth", () => ({ auth: () => authMock() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { setLeadClosedOn, updateLeadStatus } from "@/actions/lead.actions";
import { getWonLeadCount } from "@/actions/analytics.actions";
import { closedDays } from "@/lib/crm/closed-days.server";
import { istDayKey } from "@/lib/crm/ist-month";
import { loadLeadQueue } from "@/lib/crm/lead-queue.server";
import { parseLeadQueueParams } from "@/lib/crm/lead-queue-params";
import { withOccasionValues } from "@/lib/crm/occasion-values";

const TAG = `Closed${Date.now()}`;
// Years nobody else's test data uses, so the counts are only these leads.
const NOV = { wonFrom: "2024-11-01", wonTo: "2024-11-30" };
const DEC = { wonFrom: "2024-12-01", wonTo: "2024-12-31" };
const PRESSED = new Date("2024-12-07T06:00:00Z");
const ids: Record<string, string> = {};
let admin = "";
let rep = "";
let contactId = "";

const as = (id: string, role: string) => authMock.mockResolvedValue({ user: { id, role, name: TAG } });
const wonIn = async (period: typeof NOV) => {
  const { wonLeadIds } = (await withOccasionValues({ ...period })) as { wonLeadIds?: string[] };
  return Object.keys(ids).filter((k) => wonLeadIds!.includes(ids[k]!)).sort();
};

async function lead(key: string, data: Record<string, unknown> = {}) {
  const l = await prisma.lead.create({
    data: { title: `${TAG} ${key}`, contactId, createdById: admin, assignedToId: rep, status: "WON", wonAt: PRESSED, ...data } as never,
    select: { id: true },
  });
  ids[key] = l.id;
}

async function pay(key: string, paidAt: string, status: "SENT" | "CANCELLED" = "SENT") {
  const q = await prisma.salesQuotation.findFirstOrThrow({ where: { leadId: ids[key] }, select: { id: true } });
  await prisma.invoice.create({
    data: {
      invoiceNumber: `${TAG}-${key}-${status}`, status, dueDate: new Date(paidAt), subtotal: 100, totalAmount: 100, balanceDue: 0,
      contactId, createdById: admin, salesQuotationId: q.id,
      payments: { create: { amount: 100, status: "COMPLETED", method: "CASH", paidAt: new Date(paidAt) } },
    },
  });
}

async function quote(key: string) {
  await prisma.salesQuotation.create({ data: { quoteNumber: `${TAG}-${key}`, leadId: ids[key], contactId, createdById: admin, inputsJson: {} } });
}

beforeAll(async () => {
  admin = (await prisma.user.create({ data: { name: TAG, email: `${TAG}a@t.local`, role: "ADMIN", isActive: true }, select: { id: true } })).id;
  rep = (await prisma.user.create({ data: { name: TAG, email: `${TAG}r@t.local`, role: "SALES_EXEC", isActive: true }, select: { id: true } })).id;
  contactId = (await prisma.contact.create({ data: { firstName: TAG, lastName: "C", phone: `+9197${String(Date.now()).slice(-8)}` }, select: { id: true } })).id;
  await lead("paidInNov");
  await lead("eventInNov", { eventDate: new Date("2024-11-24T18:30:00Z") });
  await lead("cancelledInvoiceInNov");
  await lead("onlyMarked");
  await lead("lostAgain", { status: "LOST" });
  for (const k of ["paidInNov", "cancelledInvoiceInNov"]) await quote(k);
  await pay("paidInNov", "2024-11-18T06:00:00Z");
  await pay("cancelledInvoiceInNov", "2024-11-18T06:00:00Z", "CANCELLED");
}, 60_000);

afterAll(async () => {
  const leadId = { in: Object.values(ids) };
  await prisma.payment.deleteMany({ where: { invoice: { contactId } } });
  await prisma.invoice.deleteMany({ where: { contactId } });
  await prisma.salesQuotation.deleteMany({ where: { contactId } });
  await prisma.leadHistory.deleteMany({ where: { leadId } });
  await prisma.deal.deleteMany({ where: { leadId } });
  await prisma.lead.deleteMany({ where: { id: leadId } });
  await prisma.contact.deleteMany({ where: { id: contactId } });
  await prisma.activityLog.deleteMany({ where: { userId: { in: [admin, rep] } } });
  await prisma.user.deleteMany({ where: { id: { in: [admin, rep] } } });
  await prisma.$disconnect();
});

describe("a win counts in the month it closed", () => {
  it("the Won filter: November closes marked in December show in November only", async () => {
    expect(await wonIn(NOV)).toEqual(["eventInNov", "paidInNov"]);
    expect(await wonIn(DEC)).toEqual(["cancelledInvoiceInNov", "onlyMarked"]);
  });

  it("the Analytics count agrees with the filter", async () => {
    as(admin, "ADMIN");
    const nov = await getWonLeadCount({ startDate: "2024-10-31T18:30:00Z", endDate: "2024-11-30T18:29:59Z" });
    const dec = await getWonLeadCount({ startDate: "2024-11-30T18:30:00Z", endDate: "2024-12-31T18:29:59Z" });
    expect([nov.data, dec.data]).toEqual([2, 2]);
  });

  it("a salesperson can enter the day when no payment says it, and undo it", async () => {
    as(rep, "SALES_EXEC");
    expect(await setLeadClosedOn(ids.onlyMarked!, "2024-11-30")).toMatchObject({ success: true });
    expect(await wonIn(NOV)).toContain("onlyMarked");
    expect(await wonIn(DEC)).not.toContain("onlyMarked");
    // The time Google Ads is sent must never move.
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: ids.onlyMarked } })).wonAt).toEqual(PRESSED);
    expect(await setLeadClosedOn(ids.onlyMarked!, null)).toMatchObject({ success: true });
    expect(await wonIn(DEC)).toContain("onlyMarked");
  });

  it("a recorded payment decides the day: only a manager may overrule it", async () => {
    as(rep, "SALES_EXEC");
    expect(await setLeadClosedOn(ids.paidInNov!, "2024-12-05")).toMatchObject({ success: false });
    as(admin, "ADMIN");
    expect(await setLeadClosedOn(ids.paidInNov!, "2024-12-05")).toMatchObject({ success: true });
    expect(await wonIn(DEC)).toContain("paidInNov");
    await setLeadClosedOn(ids.paidInNov!, null);
  });

  it("refuses a future day, a day after the event, and a lead that is not Won", async () => {
    as(admin, "ADMIN");
    expect(await setLeadClosedOn(ids.onlyMarked!, "2999-01-01")).toMatchObject({ success: false });
    expect(await setLeadClosedOn(ids.eventInNov!, "2024-11-26")).toMatchObject({ success: false });
    expect(await setLeadClosedOn(ids.lostAgain!, "2024-11-20")).toMatchObject({ success: false });
  });

  it("marking Won keeps the day given; without one it is today", async () => {
    as(admin, "ADMIN");
    const open = { status: "NEGOTIATION", wonAt: null, eventType: "Wedding", guestCount: 100, eventDate: new Date(Date.now() + 90 * 86_400_000) };
    await lead("wonEarlier", open);
    await lead("wonToday", open);
    expect(await updateLeadStatus(ids.wonEarlier!, "WON", { bookingValue: 1000, closedOn: "2024-11-12" })).toMatchObject({ success: true });
    expect(await updateLeadStatus(ids.wonToday!, "WON", { bookingValue: 1000 })).toMatchObject({ success: true });
    const days = await closedDays([ids.wonEarlier!, ids.wonToday!]);
    expect(istDayKey(days.get(ids.wonEarlier!)!.at)).toBe("2024-11-12");
    expect(istDayKey(days.get(ids.wonToday!)!.at)).toBe(istDayKey(new Date()));
    const saved = await prisma.lead.findUniqueOrThrow({ where: { id: ids.wonEarlier } });
    expect(istDayKey(saved.wonAt!)).toBe(istDayKey(new Date()));
  });
});

describe("the numbers on top of the Leads page (owner, 29 Dec 2026)", () => {
  const strip = async (params: Record<string, string>) =>
    loadLeadQueue({ id: admin, role: "ADMIN", salesTeam: null } as never, parseLeadQueueParams({ scope: "all", q: TAG, ...params }));

  it("a lead that came in in September and closed in December is a December booking, and the number opens that lead", async () => {
    const l = await prisma.lead.create({
      data: { title: `${TAG} SeptToDec`, contactId, createdById: admin, assignedToId: rep, status: "WON", createdAt: new Date("2023-09-10T06:00:00Z"), wonAt: new Date("2023-12-12T06:00:00Z") } as never,
      select: { id: true },
    });
    ids.septToDec = l.id;
    const sept = await strip({ createdFrom: "2023-09-01", createdTo: "2023-09-30", by: "person" });
    const dec = await strip({ createdFrom: "2023-12-01", createdTo: "2023-12-31", by: "person" });
    expect(sept.team.total).toMatchObject({ leads: 1, won: 0, conversion: 100 });
    expect(dec.team.total).toMatchObject({ leads: 0, won: 1, conversion: null });
    expect(dec.team.rows.find((r) => r.key === rep)?.numbers.won).toBe(1);
    expect((await strip({ createdFrom: "2023-12-01", createdTo: "2023-12-31", by: "property" })).team.rows.map((r) => r.numbers.won)).toEqual([1]);

    // What pressing Bookings opens: the same dates as closing days.
    const opened = await strip({ status: "WON", wonFrom: "2023-12-01", wonTo: "2023-12-31" });
    expect(opened.total).toBe(1);
    expect(opened.team.total).toMatchObject({ leads: 0, won: 1 });
  });
});

describe("a lead won a second time", () => {
  it("is dated by the second win, not the first, and wonAt stays for Google Ads", async () => {
    const first = new Date("2023-09-05T06:00:00Z");
    const l = await prisma.lead.create({
      data: { title: `${TAG} again`, contactId, createdById: admin, assignedToId: rep, status: "NEGOTIATION", wonAt: first, closedOn: first, bookingValue: 50_000, eventDate: new Date("2030-01-10"), guestCount: 100, eventType: "Wedding" } as never,
      select: { id: true },
    });
    ids.again = l.id;
    as(admin, "ADMIN");
    const r = await updateLeadStatus(l.id, "WON" as never);
    expect(r).toMatchObject({ success: true });
    const after = await prisma.lead.findUniqueOrThrow({ where: { id: l.id }, select: { wonAt: true } });
    expect(after.wonAt).toEqual(first);
    expect(istDayKey((await closedDays([l.id])).get(l.id)!.at)).toBe(istDayKey(new Date()));
  });
});

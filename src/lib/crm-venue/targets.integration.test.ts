import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { prisma } from "@/lib/prisma";
import { getVenueMonthProgress } from "./targets";

// A venue's target counts bookings the way every other sales target does: each
// lead once, in the month of its first payment, without GST. Test databases only.
const ready = /_test(\?|$)/.test(process.env.DATABASE_URL ?? "");
const tag = `vt-${Date.now()}`;

describe.skipIf(!ready)("venue month progress", () => {
  let user = "";
  let hall = "";
  let other = "";
  let n = 0;

  async function sale(venueId: string, paid: string[]) {
    n++;
    const c = await prisma.contact.create({ data: { firstName: tag, lastName: String(n), phone: `+9181${String(Date.now()).slice(-6)}${String(n).padStart(2, "0")}` } });
    const l = await prisma.lead.create({ data: { title: `${tag} ${n}`, contactId: c.id, createdById: user, assignedToId: user, source: "PHONE_INQUIRY", eventType: "WEDDING", preferredVenueId: venueId } as never });
    const i = await prisma.invoice.create({ data: { invoiceNumber: `${tag}-${n}`, contactId: c.id, subtotal: 1000, cgstAmount: 90, sgstAmount: 90, totalAmount: 1180, balanceDue: 1180, dueDate: new Date("2031-06-20"), status: "SENT", createdById: user } as never });
    await prisma.salesQuotation.create({ data: { quoteNumber: `${tag}-${n}`, status: "APPROVED", leadId: l.id, invoiceId: i.id, eventDate: new Date("2031-08-01"), grandTotal: 1180, taxAmount: 180, inputsJson: {}, createdById: user } as never });
    for (const day of paid) await prisma.payment.create({ data: { invoiceId: i.id, amount: 100, method: "UPI", status: "COMPLETED", paidAt: new Date(`${day}T06:00:00Z`) } as never });
  }

  beforeAll(async () => {
    user = (await prisma.user.create({ data: { name: tag, email: `${tag}@example.test`, role: "SALES_EXEC" } })).id;
    const halls = await prisma.venue.findMany({ where: { isActive: true }, take: 2, select: { id: true }, orderBy: { name: "asc" } });
    [hall, other] = [halls[0]!.id, halls[1]!.id];
    await sale(hall, ["2031-05-02", "2031-05-20"]); // two payments, one booking
    await sale(hall, ["2031-04-28", "2031-05-10"]); // closed in April; its second payment is not a May booking
    await sale(other, ["2031-05-05"]);
    await sale(hall, []); // nothing paid: not closed
  });
  afterAll(async () => {
    const mine = { invoiceNumber: { startsWith: tag } };
    await prisma.payment.deleteMany({ where: { invoice: mine } });
    await prisma.salesQuotation.deleteMany({ where: { quoteNumber: { startsWith: tag } } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.lead.deleteMany({ where: { title: { startsWith: tag } } });
  });

  it("counts a closed booking once, at its own venue, without GST", async () => {
    const may = new Map((await getVenueMonthProgress([hall, other], 2031, 5)).map((v) => [v.venueId, v.actual]));
    expect(may.get(hall)).toMatchObject({ events: 1, bookedValue: 1000 });
    expect(may.get(other)).toMatchObject({ events: 1, bookedValue: 1000 });
    const april = await getVenueMonthProgress([hall], 2031, 4);
    expect(april[0]!.actual).toMatchObject({ events: 1, bookedValue: 1000 });
  });
});

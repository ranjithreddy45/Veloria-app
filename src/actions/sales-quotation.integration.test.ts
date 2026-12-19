// End-to-end test of the Sales quotation → booking → payment → confirm → ops
// pipeline against the real local DB. Mocks auth + next/cache + the outbound
// channels (email/SMS/WhatsApp) and drives the REAL server actions + the
// payment-confirm + ops-handoff wiring.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const authMock = vi.fn();
vi.mock("@/../auth", () => ({ auth: () => authMock() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn().mockResolvedValue({ success: true }) }));
vi.mock("@/lib/sms", () => ({ sendSMSFireAndForget: vi.fn(), sendSMS: vi.fn().mockResolvedValue({ success: true }) }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp: vi.fn().mockResolvedValue({ success: false }) }));
// next/server `after()` is used by createBooking — run the callback inline.
vi.mock("next/server", async (orig) => {
  const actual = await (orig() as Promise<Record<string, unknown>>);
  return { ...actual, after: (fn: () => unknown) => Promise.resolve().then(fn) };
});

import { prisma } from "@/lib/prisma";
import { PAYMENT_TERMS, REDUCED_ADVANCE_PCT } from "@/lib/sales/quotation-calc";
import { createSalesQuotation, submitSalesQuotation, approveSalesQuotation } from "./sales-quotation.actions";
import { blockSlotFromQuotation } from "./quotation-booking.actions";
import { createBookingInvoiceFromQuotation } from "./booking-invoice.actions";
import { recordPayment } from "./payment.actions";

const U = Date.now();
let adminId: string;
let approverId: string;
let contactId: string;
let venueId: string;
let templateId: string;
let quotationId: string;
let bookingId: string;
let invoiceId: string;
const TEST_EVENT_TYPE = `TESTEVT-${U}`;
// Always ahead of today, so the test doesn't age into booking a past date.
const EVENT_DATE = `${new Date().getFullYear() + 1}-09-01`;
/** The smallest part payment Finance may block a slot on, for the ₹1,40,574 quote. */
const REDUCED = Math.ceil(140574 * (REDUCED_ADVANCE_PCT / 100));

const setActor = (id: string, role: string) => authMock.mockResolvedValue({ user: { id, role, name: role } });

beforeAll(async () => {
  const admin = await prisma.user.create({
    data: { name: "Quote Admin", email: `quote-admin-${U}@t.local`, role: "ADMIN", phone: "+919900000000", isActive: true },
    select: { id: true },
  });
  adminId = admin.id;

  // A second approver — quotations now require approver ≠ submitter (SCRM-007).
  const approver = await prisma.user.create({
    data: { name: "Quote Approver", email: `quote-approver-${U}@t.local`, role: "ADMIN", phone: "+919900000001", isActive: true },
    select: { id: true },
  });
  approverId = approver.id;

  const contact = await prisma.contact.create({
    data: { firstName: "Ravi", lastName: "Kumar", phone: `+9198${String(U).slice(-8)}`, email: `cust-${U}@t.local` },
    select: { id: true },
  });
  contactId = contact.id;

  const venue = await prisma.venue.create({
    data: { name: `Grand Hall ${U}`, capacity: 300, pricePerSlot: 50000, amenities: [], isActive: true },
    select: { id: true },
  });
  venueId = venue.id;

  // SOP template for the ops-handoff step: 1 phase, 2 task definitions.
  // Use a unique eventType so seeded templates (which use real occasion names
  // like "Birthday") can't shadow this test's expected match.
  const tmpl = await prisma.sOPTemplate.create({
    data: {
      name: `Test SOP ${U}`,
      eventType: TEST_EVENT_TYPE,
      isActive: true,
      isDefault: false,
      phases: {
        create: [
          {
            name: "Setup",
            phase: "SETUP",
            order: 0,
            taskDefinitions: {
              create: [
                { title: "Arrange decor", category: "DECOR", priority: "HIGH", order: 0, isMandatory: true },
                { title: "Test AV", category: "AV", priority: "MEDIUM", order: 1 },
              ],
            },
          },
        ],
      },
    },
    select: { id: true },
  });
  templateId = tmpl.id;

  setActor(adminId, "ADMIN");
});

afterAll(async () => {
  // Unwind in FK-safe order.
  if (bookingId) {
    await prisma.executionTask.deleteMany({ where: { phase: { plan: { bookingId } } } });
    await prisma.executionPhase.deleteMany({ where: { plan: { bookingId } } });
    await prisma.executionPlan.deleteMany({ where: { bookingId } });
  }
  await prisma.installment.deleteMany({ where: { invoice: { contactId } } });
  await prisma.payment.deleteMany({ where: { invoice: { contactId } } });
  await prisma.invoiceLineItem.deleteMany({ where: { invoice: { contactId } } });
  await prisma.invoice.deleteMany({ where: { contactId } });
  await prisma.salesQuotationTransition.deleteMany({ where: { quotation: { contactId } } });
  await prisma.salesQuotation.deleteMany({ where: { contactId } });
  if (bookingId) await prisma.booking.deleteMany({ where: { id: bookingId } });
  await prisma.sOPTaskDefinition.deleteMany({ where: { phase: { templateId } } });
  await prisma.sOPPhase.deleteMany({ where: { templateId } });
  await prisma.sOPTemplate.deleteMany({ where: { id: templateId } });
  // Workflows fired on booking-create may attach comms to the contact.
  await prisma.communication.deleteMany({ where: { contactId } });
  await prisma.whatsAppMessage.deleteMany({ where: { contactId } });
  await prisma.notification.deleteMany({ where: { actionUrl: { contains: bookingId || "__none__" } } });
  await prisma.contact.deleteMany({ where: { id: contactId } });
  await prisma.venue.deleteMany({ where: { id: venueId } });
  await prisma.activityLog.deleteMany({ where: { userId: adminId } });
  await prisma.notification.deleteMany({ where: { userId: adminId } });
  // Booking-create workflows may spawn tasks owned by the actor / booking.
  const taskWhere = { OR: [{ creatorId: adminId }, ...(bookingId ? [{ bookingId }] : [])] };
  await prisma.checklistItem.deleteMany({ where: { task: taskWhere } });
  await prisma.task.deleteMany({ where: taskWhere });
  await prisma.activityLog.deleteMany({ where: { userId: approverId } });
  await prisma.notification.deleteMany({ where: { userId: approverId } });
  await prisma.user.deleteMany({ where: { id: { in: [adminId, approverId] } } });
});

describe("Sales quotation → booking → payment → confirm → ops (E2E)", () => {
  it("creates and approves a quotation built from the planner", async () => {
    const created = await createSalesQuotation(
      { guestCount: 120, foodPackageId: "veg_gold", decorId: "babyshower_premium", photographyId: "bday" },
      { clientName: "Ravi Kumar", clientPhone: "+919812345678", clientEmail: `cust-${U}@t.local`, occasion: TEST_EVENT_TYPE, eventDate: EVENT_DATE, contactId, venueId }
    );
    expect(created.success).toBe(true);
    if (!created.success) return;
    quotationId = created.data.id;

    // Planner oracle: 83,880 + 35,000 + 15,000 = 133,880 → +5% = 140,574
    // (Baby Shower premium decor is 35,000)
    const row = await prisma.salesQuotation.findUnique({ where: { id: quotationId }, select: { grandTotal: true } });
    expect(Math.round(Number(row!.grandTotal))).toBe(140574);

    expect((await submitSalesQuotation(quotationId)).success).toBe(true);
    setActor(approverId, "ADMIN"); // approver must differ from submitter
    expect((await approveSalesQuotation(quotationId)).success).toBe(true);
    setActor(adminId, "ADMIN");
    const approved = await prisma.salesQuotation.findUnique({ where: { id: quotationId }, select: { status: true, outputsJson: true } });
    expect(approved!.status).toBe("APPROVED");
    expect(approved!.outputsJson).toBeTruthy(); // frozen snapshot
  });

  it("generates a 5%-tax, per-plate invoice on the canonical payment terms", async () => {
    const res = await createBookingInvoiceFromQuotation(quotationId);
    expect(res.success).toBe(true);
    if (!res.success) return;
    invoiceId = res.data.invoiceId;

    const inv = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { totalAmount: true, cgstRate: true, sgstRate: true, lineItems: true, installments: { orderBy: { order: "asc" } } },
    });
    // 5% total tax (2.5 + 2.5) → invoice total equals the quotation grand total.
    expect(Number(inv!.cgstRate) + Number(inv!.sgstRate)).toBe(5);
    expect(Math.round(Number(inv!.totalAmount))).toBe(140574);
    // Food line is per-plate: quantity = guests (120), unit price = 699.
    const food = inv!.lineItems.find((l) => l.description.startsWith("Food Plan"))!;
    expect(Number(food.quantity)).toBe(120);
    expect(Number(food.unitPrice)).toBe(699);
    // Installments follow the canonical PAYMENT_TERMS and sum to the total.
    expect(inv!.installments.length).toBe(PAYMENT_TERMS.length);
    const sum = inv!.installments.reduce((s, i) => s + Number(i.amount), 0);
    expect(Math.round(sum)).toBe(140574);
    // Derived from the shared constant, so changing the terms updates the oracle.
    expect(Math.round(Number(inv!.installments[0].amount))).toBe(
      Math.round(140574 * (PAYMENT_TERMS[0].pct / 100))
    );
  });

  it("nobody blocks the slot with nothing paid, not even Super Admin", async () => {
    for (const role of ["ADMIN", "FINANCE", "SUPER_ADMIN"]) {
      setActor(adminId, role);
      const res = await blockSlotFromQuotation(quotationId, { venueId, dateISO: EVENT_DATE, timeSlot: "EVENING" });
      expect(res.success).toBe(false);
      if (!res.success) expect(res.error).toMatch(/advance|received/i);
    }
    setActor(adminId, "ADMIN");
    expect(await prisma.booking.count({ where: { contactId } })).toBe(0);
  });

  it("on the reduced advance Finance blocks the slot (a HOLD booking); Sales still can't", async () => {
    const pay = await recordPayment({ invoiceId, amount: REDUCED, method: "UPI", notes: "Part advance" });
    expect(pay.success).toBe(true);

    setActor(adminId, "SALES_EXEC");
    const sales = await blockSlotFromQuotation(quotationId, { venueId, dateISO: EVENT_DATE, timeSlot: "EVENING" });
    expect(sales.success).toBe(false);

    setActor(adminId, "FINANCE");
    const res = await blockSlotFromQuotation(quotationId, { venueId, dateISO: EVENT_DATE, timeSlot: "EVENING" });
    setActor(adminId, "ADMIN");
    expect(res.success ? null : res.error).toBeNull();
    if (!res.success) return;
    bookingId = res.data.bookingId;
    const b = await prisma.booking.findUnique({ where: { id: bookingId }, select: { status: true, timeSlot: true } });
    expect(b!.status).toBe("HOLD"); // confirmed only once the full advance is in
    expect(b!.timeSlot).toBe("EVENING");
  });

  it("rejects a double-book of the same venue/date/slot", async () => {
    const res = await blockSlotFromQuotation(quotationId, { venueId, dateISO: EVENT_DATE, timeSlot: "EVENING" });
    expect(res.success).toBe(false); // quote already has a booking
  });

  it("rejects a FULL_DAY block that overlaps an existing partial-slot booking", async () => {
    // A second quote tries to take the WHOLE day the EVENING slot is already on.
    const q2 = await createSalesQuotation(
      { guestCount: 50, foodPackageId: "veg_silver" },
      { clientName: "Overlap Test", contactId, venueId, eventDate: EVENT_DATE }
    );
    expect(q2.success).toBe(true);
    if (!q2.success) return;
    await submitSalesQuotation(q2.data.id);
    setActor(approverId, "ADMIN");
    await approveSalesQuotation(q2.data.id);
    setActor(adminId, "ADMIN");
    // Pay its full advance, so the refusal below is the taken slot and not the
    // advance gate.
    const inv2 = await createBookingInvoiceFromQuotation(q2.data.id);
    expect(inv2.success).toBe(true);
    if (!inv2.success) return;
    const { totalAmount } = await prisma.invoice.findUniqueOrThrow({ where: { id: inv2.data.invoiceId }, select: { totalAmount: true } });
    const pay = await recordPayment({
      invoiceId: inv2.data.invoiceId,
      amount: Math.ceil(Number(totalAmount) * (PAYMENT_TERMS[0].pct / 100)),
      method: "UPI",
    });
    expect(pay.success).toBe(true);

    const res = await blockSlotFromQuotation(q2.data.id, { venueId, dateISO: EVENT_DATE, timeSlot: "FULL_DAY" });
    expect(res.success).toBe(false); // FULL_DAY conflicts with the existing EVENING booking
    if (!res.success) expect(res.error).not.toMatch(/advance|received/i);
    expect(await prisma.booking.count({ where: { venueId } })).toBe(1);
    // The refused quote is left free to block another date.
    const after = await prisma.salesQuotation.findUniqueOrThrow({ where: { id: q2.data.id }, select: { slotBlockedAt: true, bookingId: true } });
    expect(after).toEqual({ slotBlockedAt: null, bookingId: null });
  });

  it("auto-confirms the slot and stamps ops tasks once the advance is paid", async () => {
    // The rest of the FIRST canonical installment (30% → 42,172 in all).
    const advance = Math.round(140574 * (PAYMENT_TERMS[0].pct / 100));
    const pay = await recordPayment({ invoiceId, amount: advance - REDUCED, method: "UPI", notes: "Booking advance" });
    expect(pay.success).toBe(true);

    // BookMyShow-style: booking flips HOLD → CONFIRMED.
    const b = await prisma.booking.findUnique({ where: { id: bookingId }, select: { status: true } });
    expect(b!.status).toBe("CONFIRMED");

    // Ops auto-tasks from the SOP template are now live on the booking.
    const plan = await prisma.executionPlan.findUnique({
      where: { bookingId },
      select: { sopTemplateId: true, phases: { include: { tasks: true } } },
    });
    expect(plan).toBeTruthy();
    expect(plan!.sopTemplateId).toBe(templateId);
    expect(plan!.phases.length).toBe(1);
    expect(plan!.phases[0].tasks.length).toBe(2);
    expect(plan!.phases[0].tasks.map((t) => t.title).sort()).toEqual(["Arrange decor", "Test AV"]);
    // Every SOP task is auto-routed to a team owner (no orphaned tasks).
    expect(plan!.phases[0].tasks.every((t) => !!t.assigneeId)).toBe(true);
  });
});

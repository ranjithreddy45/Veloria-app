// Removing a wrong quotation and putting it back, through the real actions and
// a real Postgres. Synthetic data; needs a database whose name ends in _test.
import { beforeAll, describe as vitestDescribe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: { id: "", role: "FINANCE", name: "Finance" } }));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => session) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { pickLiveQuote } from "@/lib/sales/lead-journey";
import { quoteSeq } from "@/lib/sales/quote-removal";
import { getQuoteRemovalCheck, getRemovedQuotations, removeSalesQuotation, restoreRemovedQuotation } from "./quote-removal.actions";
import { createSalesQuotation } from "./sales-quotation.actions";

const describe = vitestDescribe.skipIf(!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test"));
const U = Date.now();
let n = 0;
let seq = 50_000 + (U % 40_000);
const why = { reason: "NOT_NEEDED" };

async function lead() {
  n++;
  const c = await prisma.contact.create({ data: { firstName: "Sample", lastName: `Rq${U}-${n}`, phone: `+91${String(U + n).slice(-10)}` } });
  return prisma.lead.create({ data: { title: `Rq ${n}`, contactId: c.id, status: "WON", createdById: session.user.id, assignedToId: session.user.id } });
}
async function quote(l: { id: string; contactId: string }, extra: Record<string, unknown> = {}) {
  const quoteNumber = `VG-Q-${++seq}`;
  const q = await prisma.salesQuotation.create({
    data: {
      quoteNumber, status: "APPROVED", inputsJson: { guests: 100, foodMode: "WITH_FOOD" }, outputsJson: { total: 52500 }, grandTotal: "52500.50", eventDate: new Date("2027-01-09T00:00:00Z"),
      leadId: l.id, contactId: l.contactId, createdById: session.user.id, createdAt: new Date(U - 86_400_000 + ++n * 1000), ...extra,
      transitions: { create: { fromStatus: null, toStatus: "DRAFT", actorId: session.user.id, note: `${quoteNumber} created` } },
    } as never,
  });
  return q;
}
async function invoice(q: { id: string; contactId: string | null }, extra: Record<string, unknown> = {}) {
  const i = await prisma.invoice.create({
    data: { invoiceNumber: `INV-RQ-${U}-${++n}`, status: "SENT", dueDate: new Date("2030-01-15"), subtotal: "94990", totalAmount: "94990", paidAmount: "0", balanceDue: "94990", contactId: q.contactId!, createdById: session.user.id, salesQuotationId: q.id, ...extra } as never,
  });
  await prisma.salesQuotation.update({ where: { id: q.id }, data: { invoiceId: i.id } });
  return i;
}
const full = (id: string) => prisma.salesQuotation.findUnique({ where: { id }, include: { transitions: { orderBy: { createdAt: "asc" } }, revisions: true, lineCosts: true } });
const live = async (leadId: string) => pickLiveQuote(await prisma.salesQuotation.findMany({ where: { leadId } }))?.quoteNumber ?? null;
const removedId = async (quotationId: string) => (await prisma.removedQuotation.findFirstOrThrow({ where: { quotationId, restoredAt: null } })).id;

describe("remove a wrong quotation", { timeout: 30_000 }, () => {
  beforeAll(async () => {
    session.user.id = (await prisma.user.create({ data: { name: "Finance", email: `rq-${U}@example.test`, role: "FINANCE" } })).id;
  });

  it("four quotations on a lead, an invoice on the wrong one: only the right one is left, and it is live", async () => {
    const l = await lead();
    const first = await quote(l);
    const second = await quote(l);
    const right = await quote(l, { version: 2 });
    const draft = await quote(l, { version: 3, status: "DRAFT", outputsJson: undefined });
    await prisma.salesQuotation.update({ where: { id: second.id }, data: { supersededById: right.id, supersededAt: new Date() } });
    await prisma.salesQuotation.update({ where: { id: right.id }, data: { supersededById: draft.id, supersededAt: new Date() } });
    const inv = await invoice(first);
    expect(await live(l.id)).toBe(first.quoteNumber);

    expect((await removeSalesQuotation({ id: draft.id, ...why })).success).toBe(true);
    expect((await full(right.id))?.supersededById).toBeNull();
    expect((await full(right.id))?.transitions.at(-1)?.note).toContain(draft.quoteNumber);
    expect((await removeSalesQuotation({ id: second.id, ...why })).success).toBe(true);

    // The invoice is named first, and nothing happens until it is agreed.
    expect(await getQuoteRemovalCheck(first.id)).toMatchObject({
      success: true,
      data: { blockers: [], isLive: true, nextLive: right.quoteNumber, invoices: [{ invoiceNumber: inv.invoiceNumber, total: 94990 }] },
    });
    const no = await removeSalesQuotation({ id: first.id, ...why });
    expect(!no.success && no.error).toContain(inv.invoiceNumber);
    expect((await prisma.invoice.findUnique({ where: { id: inv.id } }))?.status).toBe("SENT");

    expect((await removeSalesQuotation({ id: first.id, ...why, cancelInvoices: [inv.invoiceNumber] })).success).toBe(true);
    expect((await prisma.invoice.findUnique({ where: { id: inv.id } }))?.status).toBe("CANCELLED");
    expect((await prisma.salesQuotation.findMany({ where: { leadId: l.id } })).map((q) => q.id)).toEqual([right.id]);
    expect(await live(l.id)).toBe(right.quoteNumber);
    const list = await getRemovedQuotations();
    const mine = list.success ? list.data.filter((r) => r.leadId === l.id) : [];
    expect(mine).toHaveLength(3);
    expect(mine.find((r) => r.quoteNumber === first.quoteNumber)).toMatchObject({ cancelledInvoice: inv.invoiceNumber, reason: "NOT_NEEDED", removedByName: "Finance" });
  });

  it("puts it back exactly as it was, with its history, edits and costs", async () => {
    const l = await lead();
    const q = await quote(l, { notes: "Hall only", tierLabel: null, outputsJson: undefined, status: "DRAFT" });
    const old = await quote(l, { supersededById: q.id, supersededAt: new Date() });
    await prisma.salesQuotationRevision.create({ data: { quotationId: q.id, revisionNo: 1, reason: "food", editedById: session.user.id, statusAtEdit: "APPROVED", beforeJson: { a: 1 }, afterJson: { a: [2, null] }, grandTotalBefore: "10.25", grandTotalAfter: "20" } });
    await prisma.salesQuoteLineCost.create({ data: { quotationId: q.id, lineKey: "hall", cost: "1234.56", setById: session.user.id } });
    const before = await full(q.id);
    expect((await removeSalesQuotation({ id: q.id, ...why })).success).toBe(true);
    expect(await full(q.id)).toBeNull();
    const id = await removedId(q.id);
    const both = await Promise.all([restoreRemovedQuotation(id), restoreRemovedQuotation(id)]);
    expect(both.filter((r) => r.success)).toHaveLength(1);
    const after = await full(q.id);
    expect(after?.transitions.pop()?.note).toContain("Put back");
    expect(after).toEqual(before);
    expect((await full(old.id))?.supersededById).toBe(q.id);
  });

  it("removing a middle version keeps the older one superseded by the newest", async () => {
    const l = await lead();
    const newest = await quote(l);
    const middle = await quote(l, { supersededById: newest.id, supersededAt: new Date() });
    const oldest = await quote(l, { supersededById: middle.id, supersededAt: new Date() });
    expect((await removeSalesQuotation({ id: middle.id, ...why })).success).toBe(true);
    expect((await full(oldest.id))?.supersededById).toBe(newest.id);
    // Remove the newest as well: the oldest is current. Then the middle comes back on top of it.
    expect((await removeSalesQuotation({ id: newest.id, ...why })).success).toBe(true);
    expect((await full(oldest.id))?.supersededById).toBeNull();
    expect((await restoreRemovedQuotation(await removedId(middle.id))).success).toBe(true);
    expect((await full(middle.id))?.supersededById).toBeNull();
    expect((await full(oldest.id))?.supersededById).toBe(middle.id);
  });

  it("refuses when money came in, a slot is blocked or a vendor bill exists, and touches nothing", async () => {
    const l = await lead();
    const paid = await quote(l);
    const inv = await invoice(paid, { status: "PARTIALLY_PAID", paidAmount: "5000", balanceDue: "89990" });
    const r = await removeSalesQuotation({ id: paid.id, ...why, cancelInvoices: [inv.invoiceNumber] });
    expect(!r.success && r.error).toContain("5,000");
    expect((await prisma.invoice.findUnique({ where: { id: inv.id } }))?.status).toBe("PARTIALLY_PAID");
    expect(await full(paid.id)).not.toBeNull();

    const vendor = await prisma.vendor.create({ data: { name: `Rq vendor ${U}`, category: "DECORATION" } });
    const billed = await quote(l);
    const bill = await prisma.vendorBill.create({ data: { billNumber: `VB-RQ-${U}`, vendorId: vendor.id, amount: "100", quotationId: billed.id } });
    const b = await removeSalesQuotation({ id: billed.id, ...why });
    expect(!b.success && b.error).toContain(bill.billNumber);
    await prisma.vendorBill.update({ where: { id: bill.id }, data: { status: "CANCELLED" } });
    expect((await removeSalesQuotation({ id: billed.id, ...why })).success).toBe(true);

    const venue = await prisma.venue.create({ data: { name: `Rq hall ${U}`, capacity: 300, pricePerSlot: 50000, amenities: [] } });
    const booking = await prisma.booking.create({
      data: { bookingNumber: `BK-RQ-${U}`, eventName: "Sample", eventType: "Other", date: new Date("2027-01-09"), timeSlot: "MORNING", guestCount: 100, totalAmount: "52500", status: "HOLD", venueId: venue.id, contactId: l.contactId, createdById: session.user.id },
    });
    const held = await quote(l, { bookingId: booking.id });
    const h = await removeSalesQuotation({ id: held.id, ...why });
    expect(!h.success && h.error).toContain("blocked slot");
    expect(await full(held.id)).not.toBeNull();
  });

  it("stops the customer's link, and never gives the number to a new quotation", async () => {
    const l = await lead();
    const q = await quote(l);
    const link = await prisma.quoteShareLink.create({ data: { token: `rq-${U}`, primaryQuotationId: q.id } });
    expect((await removeSalesQuotation({ id: q.id, reason: "OTHER", note: "typed twice" })).success).toBe(true);
    expect((await prisma.quoteShareLink.findUnique({ where: { id: link.id } }))?.status).toBe("REVOKED");
    const next = await createSalesQuotation({ guestCount: 50, foodPackageId: "veg_silver" }, { clientName: "Sample", contactId: l.contactId, eventDate: "2030-01-09" });
    const made = next.success ? await full(next.data.id) : null;
    expect(quoteSeq(made?.quoteNumber)).toBeGreaterThan(quoteSeq(q.quoteNumber));
  });

  it("needs a reason, and Finance or an admin", async () => {
    const l = await lead();
    const q = await quote(l);
    expect((await removeSalesQuotation({ id: q.id, reason: "" })).success).toBe(false);
    expect((await removeSalesQuotation({ id: q.id, reason: "OTHER", note: " " })).success).toBe(false);
    for (const role of ["SALES_EXEC", "SALES_HEAD", "STAFF", "CUSTOMER_RELATIONSHIP_MANAGER"]) {
      session.user.role = role;
      expect((await getQuoteRemovalCheck(q.id)).success).toBe(false);
      expect((await removeSalesQuotation({ id: q.id, ...why })).success).toBe(false);
      expect((await getRemovedQuotations()).success).toBe(false);
    }
    session.user.role = "FINANCE";
    expect(await full(q.id)).not.toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// Report money figures follow finance's two invoice rules
// (src/lib/finance/issued-invoices.ts): invoiced and revenue count BILLED
// invoices (a DRAFT is unsent, a CANCELLED one void); outstanding and balance
// count OWED ones (SENT, PARTIALLY_PAID, OVERDUE), so a fully refunded invoice
// is billed but not owed.
// Prisma and auth are mocked; the real server actions run.
// ============================================================

const { db, authMock } = vi.hoisted(() => ({
  db: {
    booking: { findMany: vi.fn() },
    venue: { findMany: vi.fn() },
    contact: { findUnique: vi.fn(), findMany: vi.fn() },
    deal: { findMany: vi.fn() },
    lead: { findMany: vi.fn() },
    invoice: { findMany: vi.fn() },
    payment: { findMany: vi.fn() },
    invoiceLineItem: { findMany: vi.fn() },
  },
  authMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/../auth", () => ({ auth: () => authMock() }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));

import { NOT_ISSUED_INVOICE_STATUSES } from "@/lib/finance/issued-invoices";
import {
  getBookingReport,
  getBookingsBySourceReport,
  getClientLedger,
  getClientTypeReport,
  getDepositReport,
  getGSTReport,
  getPipelineReport,
  getRevenueBreakdownReport,
  getSettlementReport,
} from "./report.actions";

beforeEach(() => {
  for (const table of Object.values(db)) for (const fn of Object.values(table)) fn.mockReset();
  authMock.mockResolvedValue({ user: { id: "u1", role: "ADMIN" } });
});

describe("getSettlementReport", () => {
  it("invoices billed invoices and counts as outstanding only what the customer still owes", async () => {
    db.booking.findMany.mockResolvedValue([
      {
        id: "b1",
        eventName: "Wedding",
        status: "CONFIRMED",
        invoices: [
          { status: "PARTIALLY_PAID", totalAmount: 100000, balanceDue: 70000, payments: [{ amount: 30000 }] },
          { status: "PAID", totalAmount: 10000, balanceDue: 0, payments: [{ amount: 10000 }] },
          { status: "DRAFT", totalAmount: 50000, balanceDue: 50000, payments: [] },
          { status: "CANCELLED", totalAmount: 20000, balanceDue: 0, payments: [] },
          // Paid, then fully refunded: billed, but its restored balance is not owed.
          { status: "REFUNDED", totalAmount: 40000, balanceDue: 40000, payments: [] },
        ],
      },
      // Two ₹10,000 payments, one refunded: the invoice reopens and the refunded ₹10,000 is owed again.
      {
        id: "b2",
        eventName: "Sangeet",
        status: "CONFIRMED",
        invoices: [{ status: "OVERDUE", totalAmount: 60000, balanceDue: 50000, payments: [{ amount: 10000 }] }],
      },
      { id: "b3", eventName: "Birthday", status: "HOLD", invoices: [{ status: "DRAFT", totalAmount: 25000, balanceDue: 25000, payments: [] }] },
    ]);

    const res = await getSettlementReport("12m");
    if (!res.success) throw new Error(res.error);

    expect(res.data.bookings).toEqual([
      { bookingId: "b1", eventName: "Wedding", invoiced: 150000, paid: 40000, outstanding: 70000, status: "CONFIRMED" },
      { bookingId: "b2", eventName: "Sangeet", invoiced: 60000, paid: 10000, outstanding: 50000, status: "CONFIRMED" },
      { bookingId: "b3", eventName: "Birthday", invoiced: 0, paid: 0, outstanding: 0, status: "HOLD" },
    ]);
    expect(res.data).toMatchObject({ totalInvoiced: 210000, totalPaid: 50000, totalOutstanding: 120000 });
    expect(db.booking.findMany.mock.calls[0][0].select.invoices.select).toMatchObject({ status: true, balanceDue: true });
  });
});

describe("getClientLedger", () => {
  it("bills issued invoices, and the balance is only what the customer still owes", async () => {
    db.contact.findUnique.mockResolvedValue({ firstName: "Priya", lastName: "Sharma", email: "priya@example.com" });
    db.invoice.findMany.mockResolvedValue([
      { id: "i1", invoiceNumber: "INV-001", totalAmount: 100000, balanceDue: 75000, status: "PARTIALLY_PAID", issueDate: new Date("2026-08-01T06:00:00Z") },
      { id: "i2", invoiceNumber: "INV-002", totalAmount: 50000, balanceDue: 50000, status: "DRAFT", issueDate: new Date("2026-08-02T06:00:00Z") },
      { id: "i3", invoiceNumber: "INV-003", totalAmount: 20000, balanceDue: 0, status: "CANCELLED", issueDate: new Date("2026-08-03T06:00:00Z") },
      { id: "i4", invoiceNumber: "INV-004", totalAmount: 15000, balanceDue: 0, status: "PAID", issueDate: new Date("2026-08-04T06:00:00Z") },
      // Paid, then fully refunded: billed, but its restored balance is not owed.
      { id: "i5", invoiceNumber: "INV-005", totalAmount: 30000, balanceDue: 30000, status: "REFUNDED", issueDate: new Date("2026-08-05T06:00:00Z") },
    ]);
    db.payment.findMany.mockResolvedValue([
      { id: "p1", amount: 25000, method: "UPI", paidAt: new Date("2026-08-05T06:00:00Z") },
      { id: "p2", amount: 15000, method: "CASH", paidAt: new Date("2026-08-06T06:00:00Z") },
    ]);

    const res = await getClientLedger("c1");
    if (!res.success) throw new Error(res.error);

    expect(res.data.invoices.map((i) => i.number)).toEqual(["INV-001", "INV-004", "INV-005"]);
    expect(res.data).toMatchObject({ totalInvoiced: 145000, totalPaid: 40000, balance: 75000 });
    expect(db.invoice.findMany.mock.calls[0][0].where).toEqual({ contactId: "c1" });
    expect(db.invoice.findMany.mock.calls[0][0].select).toMatchObject({ status: true, balanceDue: true });
  });
});

describe("revenue breakdown and GST reports", () => {
  it("read issued invoices only, through finance's shared list of non-issued statuses", async () => {
    db.invoiceLineItem.findMany.mockResolvedValue([{ description: "Venue Rental", amount: 1000 }]);
    db.invoice.findMany.mockResolvedValue([]);

    await getRevenueBreakdownReport("12m");
    await getGSTReport("12m");

    const notIssued = { notIn: ["DRAFT", "CANCELLED"] };
    expect([...NOT_ISSUED_INVOICE_STATUSES]).toEqual(notIssued.notIn);
    expect(db.invoiceLineItem.findMany.mock.calls[0][0].where.invoice.status).toEqual(notIssued);
    expect(db.invoice.findMany.mock.calls[0][0].where.status).toEqual(notIssued);
  });
});

describe("wins count in the period they closed", () => {
  // Came in September, closed 20 December. And one that closed in September but was typed up in December.
  const LEADS = [
    { id: "sep-dec", status: "WON", closedOn: null, wonAt: new Date("2026-12-20T06:00:00Z"), eventDate: null, assignedToId: "u1", source: "REFERRAL", contactId: "c1", createdAt: new Date("2026-09-10T06:00:00Z"), bookingValue: 500000, estimatedValue: 300000 },
    { id: "today", status: "WON", closedOn: new Date("2026-12-29T06:30:00Z"), wonAt: new Date("2026-12-29T04:00:00Z"), eventDate: null, assignedToId: "u1", source: "WEBSITE", contactId: "c2", createdAt: new Date("2026-12-01T06:00:00Z"), bookingValue: null, estimatedValue: 100000 },
    { id: "sep-sep", status: "WON", closedOn: new Date("2026-09-20T06:30:00Z"), wonAt: new Date("2026-12-21T06:00:00Z"), eventDate: null, assignedToId: "u1", source: "WEBSITE", contactId: "c1", createdAt: new Date("2026-12-21T06:00:00Z"), bookingValue: 900000, estimatedValue: null },
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T04:30:00Z")); // 10 am in India, before the noon a typed day is kept as
    db.invoice.findMany.mockResolvedValue([]);
    db.lead.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) =>
      LEADS.filter((l) => !where.id || where.id.in.includes(l.id)),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("puts a September lead won in December in the last 30 days, on every tab", async () => {
    db.deal.findMany.mockResolvedValue([
      { value: 50000, stage: { name: "Lost", color: "red", isLostStage: true } },
      { value: 150000, stage: { name: "Proposal", color: "blue", isLostStage: false } },
    ]);
    db.contact.findMany.mockResolvedValue([{ id: "c1", type: "CORPORATE" }, { id: "c2", type: "INDIVIDUAL" }]);

    const [pipeline, sources, types] = await Promise.all([
      getPipelineReport("30d"),
      getBookingsBySourceReport("30d"),
      getClientTypeReport("30d"),
    ]);
    if (!pipeline.success || !sources.success || !types.success) throw new Error("report failed");

    expect(pipeline.data).toMatchObject({ wonDeals: 2, lostDeals: 1, conversionRate: 67, totalPipelineValue: 800000, averageDealValue: 200000 });
    expect(pipeline.data.dealsByStage).toContainEqual(expect.objectContaining({ stage: "Won", count: 2, value: 600000 }));
    const [open, lost] = db.deal.findMany.mock.calls[0][0].where.OR;
    expect(Object.keys(open)).toContain("createdAt");
    expect(Object.keys(lost)).toEqual(["stage", "lostDate"]);

    expect(sources.data).toMatchObject({ totalDeals: 2, totalValue: 600000 });
    expect(sources.data.sources).toContainEqual(expect.objectContaining({ source: "REFERRAL", count: 1, value: 500000 }));
    expect(types.data.totalClients).toBe(2);
    expect(types.data.types).toContainEqual(expect.objectContaining({ type: "CORPORATE", dealCount: 1, value: 500000 }));
  });

  it("lists an advance by the day the first payment came in", async () => {
    const booking = (id: string, days: string[]) => ({
      id,
      eventName: id,
      contact: { firstName: "Priya", lastName: "Sharma" },
      invoices: days.map((d) => ({ payments: [{ amount: 1000, method: "UPI", paidAt: new Date(d) }] })),
    });
    db.booking.findMany.mockResolvedValue([
      booking("first paid in December", ["2026-12-19T20:00:00Z", "2026-12-28T06:00:00Z"]),
      booking("first paid in September", ["2026-12-20T06:00:00Z", "2026-09-05T06:00:00Z"]),
    ]);

    const res = await getDepositReport("30d");
    if (!res.success) throw new Error(res.error);
    // 1:30 am on 20 December in India.
    expect(res.data.deposits.map((d) => [d.bookingId, d.paidAt])).toEqual([["first paid in December", "2026-12-20"]]);
    expect(res.data.totalDeposits).toBe(1000);
    expect(db.booking.findMany.mock.calls[0][0].where).not.toHaveProperty("createdAt");
  });

  it("puts a booking record in the India month it was typed in, oldest month first", async () => {
    db.booking.findMany.mockResolvedValue([
      { status: "HOLD", createdAt: new Date("2026-11-30T19:00:00Z"), venue: { name: "Hall" } }, // 12:30 am, 1 December
      { status: "HOLD", createdAt: new Date("2026-11-30T18:00:00Z"), venue: { name: "Hall" } }, // 11:30 pm, 30 November
    ]);
    const res = await getBookingReport("30d");
    if (!res.success) throw new Error(res.error);
    expect(res.data.bookingsByMonth).toEqual([{ month: "Nov 2026", count: 1 }, { month: "Dec 2026", count: 1 }]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Payments and payouts count in India's month on the cash flow report, the
// assistant's revenue figures and the invoice stats; the portal Documents page
// shows a lapsed contract as expired. The database is mocked: these check the
// windows asked for.

const db = vi.hoisted(() => ({
  payment: { findMany: vi.fn(), aggregate: vi.fn() },
  payout: { findMany: vi.fn() },
  invoice: { findMany: vi.fn(), aggregate: vi.fn() },
  contract: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "u1", role: "SUPER_ADMIN" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/finance-ops/server/actor", async (original) => ({
  ...(await original<object>()),
  moneyRefused: async () => false,
}));
vi.mock("@/lib/portal-identity", () => ({ getVerifiedContactIds: async () => ["c1"] }));
vi.mock("@/lib/crm-venue/scope", async (original) => ({
  ...(await original<object>()),
  venueScopeFor: async () => null,
  invoiceScopeWhere: async () => ({}),
  paymentScopeWhere: async () => ({}),
}));

import { getCashflow } from "./analytics.actions";
import { getInvoiceStats } from "./invoice.actions";
import { getPortalDocuments } from "./portal.actions";
import { executeCRMTool } from "@/lib/ai/crm-tools";

const JAN = { gte: new Date("2026-12-31T18:30:00.000Z"), lt: new Date("2027-01-31T18:30:00.000Z") };
const DEC = { gte: new Date("2026-11-30T18:30:00.000Z"), lt: JAN.gte };

beforeEach(() => {
  // 00:30 on 1 January in India, still 31 December in UTC.
  vi.useFakeTimers({ now: new Date("2026-12-31T19:00:00.000Z"), toFake: ["Date"] });
  for (const model of Object.values(db)) for (const fn of Object.values(model)) fn.mockReset();
  db.payment.findMany.mockResolvedValue([]);
  db.payout.findMany.mockResolvedValue([]);
  db.invoice.findMany.mockResolvedValue([]);
  db.payment.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
  db.invoice.aggregate.mockResolvedValue({ _sum: { balanceDue: 0 } });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("money by India's month", () => {
  it("cash flow ends on January with January's window", async () => {
    const res = await getCashflow({ months: 2 });
    expect(res.success && res.data.map((m: { month: string }) => m.month)).toEqual(["Dec 2026", "Jan 2027"]);
    expect(db.payment.findMany.mock.calls.map(([q]) => q.where.paidAt)).toEqual([DEC, JAN]);
    expect(db.payout.findMany.mock.calls.map(([q]) => q.where.paidAt)).toEqual([DEC, JAN]);
  });

  it("the assistant's revenue uses India's month, last month and quarter", async () => {
    await executeCRMTool("getRevenueStats", {}, { userId: "u1", userName: "Test Person", role: "SUPER_ADMIN" });
    const windows = db.payment.aggregate.mock.calls.map(([q]) => q.where.paidAt);
    expect(windows).toEqual([JAN, DEC, { gte: JAN.gte, lt: new Date("2027-03-31T18:30:00.000Z") }, undefined]);
  });

  it("collected this month runs to the end of the last day", async () => {
    await getInvoiceStats();
    expect(db.payment.aggregate.mock.calls[0][0].where.paidAt).toEqual(JAN);
  });
});

describe("the portal Documents page", () => {
  const row = (status: string, expiresAt: Date | null) => ({ id: "k", title: "T", status, signedAt: null, sentAt: null, expiresAt, booking: null });

  it("shows a sent contract as expired only after its expiry day", async () => {
    const yesterday = new Date("2026-12-30T18:30:00.000Z");
    const today = new Date("2026-12-31T18:30:00.000Z");
    db.contract.findMany.mockResolvedValue([
      row("SENT", yesterday), row("VIEWED", yesterday), row("VIEWED", today), row("SENT", null), row("SIGNED", yesterday),
    ]);
    const docs = await getPortalDocuments("u1");
    expect(docs.contracts.map((c: { status: string }) => c.status)).toEqual(["EXPIRED", "EXPIRED", "VIEWED", "SENT", "SIGNED"]);
  });
});

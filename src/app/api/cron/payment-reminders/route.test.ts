import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================
// The staff reminder says "overdue" from the day after the due date, by India's
// calendar. Who is reminded, and in which window, does not depend on it.
// ============================================================

const h = vi.hoisted(() => ({
  invoices: [] as unknown[],
  sent: [] as { userId: string; title: string; metadata: { window: string } }[],
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { invoice: { findMany: async () => h.invoices }, notification: { findFirst: async () => null } },
}));
vi.mock("@/lib/notify", () => ({ notifyAwait: async (n: (typeof h.sent)[number]) => void h.sent.push(n) }));
vi.mock("@/lib/crm-venue/scope", () => ({ crmUserIdsForVenue: async () => ["crm"], invoiceVenueIds: async () => new Map() }));

import { GET } from "./route";

async function remind(due: string, now: string) {
  vi.setSystemTime(new Date(now));
  h.invoices = [
    { id: "i1", invoiceNumber: "INV-1", dueDate: new Date(due), balanceDue: 5000, createdById: "owner", booking: { id: "b1", venueId: "v1" }, salesQuotationId: null },
  ];
  h.sent = [];
  await GET(new Request("http://localhost/api/cron/payment-reminders", { headers: { authorization: "Bearer test-secret" } }));
  return h.sent.map((n) => [n.userId, n.title, n.metadata.window]);
}

const both = (title: string) => [["crm", title, "T2"], ["owner", title, "T2"]];

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-secret");
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// 15 Jan 2027 saved at India midnight, at UTC midnight, and as an afternoon moment.
describe.each(["2027-01-14T18:30:00.000Z", "2027-01-15T00:00:00.000Z", "2027-01-15T09:30:00.000Z"])("due 15 Jan saved as %s", (due) => {
  it("is due soon all through 15 Jan", async () => {
    expect(await remind(due, "2027-01-15T02:00:00.000Z")).toEqual(both("Payment due soon"));
    expect(await remind(due, "2027-01-15T18:29:00.000Z")).toEqual(both("Payment due soon"));
  });

  it("is overdue on the morning of 16 Jan, for the same people", async () => {
    expect(await remind(due, "2027-01-16T02:00:00.000Z")).toEqual(both("Overdue payment needs chasing"));
  });
});

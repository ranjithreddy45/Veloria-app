import { beforeEach, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ lead: { findMany: vi.fn() }, salesQuotation: { findMany: vi.fn() }, invoice: { findMany: vi.fn() }, user: { findMany: vi.fn() }, velosLedger: { groupBy: vi.fn() } }));
const months = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm/lead-queue.server", () => ({ lastContacts: async () => new Map() }));
vi.mock("@/lib/crm/sales-targets.server", () => ({ monthAgainstTarget: months }));
import { loadSalesGame } from "./sales-game.server";

const now = new Date("2026-12-19T06:00:00Z");
const lead = (id: string) => ({ id, contactId: id, status: "QUALIFIED", title: id, eventDate: null, followUpDate: null, lastTouchedAt: null, contact: { firstName: id, lastName: "", phone: null } });
const quote = (leadId: string, invoiceId: string | null) => ({ leadId, invoiceId, grandTotal: 100, approvedAt: now, sentAt: null });
const invoice = (id: string, amount: number) => ({ id, totalAmount: 100, payments: [{ amount, paidAt: now, createdAt: now }] });

beforeEach(() => {
  vi.clearAllMocks();
  for (const t of [db.lead, db.salesQuotation, db.invoice, db.user]) t.findMany.mockResolvedValue([]);
  db.velosLedger.groupBy.mockResolvedValue([]);
  months.mockResolvedValue(new Map());
});

it("a lead whose advance is in is off the Close today list, one with only a token is not", async () => {
  db.lead.findMany.mockResolvedValue([lead("paid"), lead("token"), lead("quoted")]);
  db.salesQuotation.findMany.mockResolvedValue([quote("paid", "i1"), quote("token", "i2"), quote("quoted", null)]);
  db.invoice.findMany.mockResolvedValue([invoice("i1", 30), invoice("i2", 10)]);
  expect((await loadSalesGame("me", now))!.close!.items.map((i) => i.id)).toEqual(["quoted", "token"]);
});

it("nothing to show without targets or leads; people without a target are not in the race", async () => {
  expect(await loadSalesGame("me", now)).toBeNull();
  const m = (value: number, targetValue: number) => ({ bookings: 1, value, targetBookings: 0, targetValue, enteredAt: null });
  months.mockResolvedValue(new Map([["a", m(50, 100)], ["helper", m(9, 0)]]));
  db.user.findMany.mockResolvedValue([{ id: "a", name: "A", email: null }]);
  const g = (await loadSalesGame("me", now))!;
  expect(g.racers.map((r) => r.id)).toEqual(["a"]);
  expect(g).toMatchObject({ close: null, daysLeft: 13, team: { achieved: 59, target: 100 } });
});

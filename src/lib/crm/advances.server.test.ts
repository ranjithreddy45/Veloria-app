import { beforeEach, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ invoice: { findMany: vi.fn() }, salesQuotation: { findMany: vi.fn() } }));
// The lead's own history (second findMany of each) defaults to the same rows.
vi.mock("@/lib/prisma", () => ({ prisma: db }));
import { advancesBetween, beforeGst, closedLeads, type Advance } from "./advances.server";

const start = new Date("2026-11-30T18:30:00Z");
const end = new Date("2026-12-31T18:30:00Z");
const day = (d: string) => new Date(`${d}T06:00:00Z`);
const inv = (id: string, total: number, pays: [number, string][], over = {}) => ({ id, totalAmount: total, salesQuotationId: null, booking: null, payments: pays.map(([amount, d]) => ({ amount, paidAt: day(d), createdAt: day(d) })), ...over });
const quote = (invoiceId: string | null, over = {}) => ({ id: `q-${invoiceId}`, invoiceId, leadId: `l-${invoiceId}`, eventDate: day("2027-01-10"), lead: { assignedToId: "nay", deletedAt: null, eventDate: null }, ...over });

beforeEach(() => vi.clearAllMocks());

it("credits the whole booking to the owner of the lead, whoever entered the payment", async () => {
  db.invoice.findMany.mockResolvedValue([inv("a", 100_000, [[30_000, "2026-12-10"]])]);
  db.salesQuotation.findMany.mockResolvedValue([quote("a")]);
  expect(await advancesBetween(start, end)).toEqual([{ invoiceId: "a", leadId: "l-a", ownerId: "nay", value: 100_000, at: day("2026-12-10"), leadFirstPaidAt: day("2026-12-10") }]);
});

it("leaves GST out of the value: it goes to the government, not to anyone's target", async () => {
  db.invoice.findMany.mockResolvedValue([inv("gst", 126_212.8, [[40_000, "2026-12-02"]], { cgstAmount: "9626.40", sgstAmount: "9626.40", igstAmount: "0" })]);
  db.salesQuotation.findMany.mockResolvedValue([quote("gst")]);
  expect((await advancesBetween(start, end))[0]!.value).toBe(106_960);
  expect(beforeGst({ totalAmount: 118, cgstAmount: 0, sgstAmount: 0, igstAmount: 18 })).toBe(100);
});

it("leaves out a balance paid on last month's booking, an old event, and a hidden lead", async () => {
  db.invoice.findMany.mockResolvedValue([
    inv("balance", 100, [[30, "2026-11-10"], [70, "2026-12-10"]]),
    inv("old", 100, [[100, "2026-12-18"]]),
    inv("hidden", 100, [[100, "2026-12-18"]]),
  ]);
  db.salesQuotation.findMany.mockResolvedValue([quote("balance"), quote("old", { eventDate: day("2026-10-01") }), quote("hidden", { lead: { assignedToId: "x", deletedAt: new Date(), eventDate: null } })]);
  expect(await advancesBetween(start, end)).toEqual([]);
});

it("a booking counts the day its first payment came in, even a small token; a balance after an old token does not", async () => {
  db.invoice.findMany.mockResolvedValue([
    inv("token", 100_000, [[10_000, "2026-12-21"]]),
    inv("sept", 100_000, [[19_000, "2026-09-28"], [81_000, "2026-12-21"]]),
  ]);
  db.salesQuotation.findMany.mockResolvedValue([quote("token"), quote("sept")]);
  expect((await advancesBetween(start, end)).map((a) => [a.invoiceId, a.at])).toEqual([["token", day("2026-12-21")]]);
});

it("finds the quotation from either side, and keeps money with no lead under nobody", async () => {
  db.invoice.findMany.mockResolvedValue([inv("a", 100, [[100, "2026-12-10"]], { salesQuotationId: "q-null" }), inv("b", 50, [[50, "2026-12-10"]], { booking: { date: day("2026-12-20") } })]);
  db.salesQuotation.findMany.mockResolvedValue([quote(null)]);
  expect((await advancesBetween(start, end)).map((a) => [a.invoiceId, a.ownerId])).toEqual([["a", "nay"], ["b", null]]);
});

it("a lead closes once, in the month of its first-ever payment", () => {
  const adv = (invoiceId: string, leadId: string | null, at: string, first: string | null): Advance => ({ invoiceId, leadId, ownerId: "nay", value: 100, at: day(at), leadFirstPaidAt: first ? day(first) : null });
  const got = closedLeads(
    [
      adv("dup-2", "a", "2026-12-07", "2026-12-05"),
      adv("dup-1", "a", "2026-12-05", "2026-12-05"),
      adv("second", "nov", "2026-12-07", "2026-11-18"),
      adv("no-lead", null, "2026-12-09", null),
    ],
    start,
    end,
  );
  expect(got.map((a) => a.invoiceId)).toEqual(["dup-1", "no-lead"]);
});

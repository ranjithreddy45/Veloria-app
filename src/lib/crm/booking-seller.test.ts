import { expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ booking: { findMany: vi.fn() }, salesQuotation: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
import { bookingSellers } from "./booking-seller.server";

it("credits who sold a booking, never finance for typing it in", async () => {
  const finance = { id: "amr", role: "FINANCE" };
  db.booking.findMany.mockResolvedValue([
    { id: "quoted", createdBy: finance, deal: null },
    { id: "deal", createdBy: finance, deal: { assignedToId: "x", lead: { assignedToId: "ans" } } },
    { id: "own", createdBy: { id: "jab", role: "SALES_HEAD" }, deal: null },
    { id: "unknown", createdBy: finance, deal: null },
  ]);
  db.salesQuotation.findMany.mockResolvedValue([{ bookingId: "quoted", lead: { assignedToId: "nay" } }]);
  expect([...(await bookingSellers(["quoted", "deal", "own", "unknown"]))]).toEqual([["quoted", "nay"], ["deal", "ans"], ["own", "jab"]]);
});

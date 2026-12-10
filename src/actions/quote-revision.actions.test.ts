import { describe, it, expect, vi, beforeEach } from "vitest";

// ============================================================
// reviseSalesQuotation — editing an approved / sent / booked quote in place.
// Prisma, auth and the two finance syncs are stubbed; the pricing engine and
// change-summary builder are real. What must hold:
//   - only quotes:revise holders, only APPROVED / SENT / CONVERTED, reason required;
//   - a booked quote's date / hall / slot are refused ("move the booking");
//   - totals are re-priced on the server, never taken from the client;
//   - an invoice that can't take the change (BLOCKED) aborts the whole edit;
//   - a booked quote refreshes its vendor payment entries in the same transaction.
// ============================================================

const h = vi.hoisted(() => {
  const tx = {
    salesQuotation: { updateMany: vi.fn() },
    salesQuotationRevision: { create: vi.fn() },
    salesQuotationTransition: { create: vi.fn() },
    quoteShareLink: { updateMany: vi.fn() },
    quoteTier: { updateMany: vi.fn() },
  };
  return {
    auth: vi.fn(),
    tx,
    db: {
      salesQuotation: { findUnique: vi.fn() },
      salesQuotationRevision: { findMany: vi.fn() },
      vendorPackage: { findMany: vi.fn() },
      venue: { findUnique: vi.fn() },
      deal: { findUnique: vi.fn() },
      user: { findMany: vi.fn() },
      $transaction: vi.fn(),
    },
    syncInvoice: vi.fn(),
    syncVendor: vi.fn(),
    validateLines: vi.fn(),
    getVenueSlabs: vi.fn(),
  };
});

vi.mock("@/../auth", () => ({ auth: () => h.auth() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: h.db }));
vi.mock("@/lib/notify", () => ({ notify: vi.fn() }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/actions/pipeline.actions", () => ({ updateDeal: vi.fn() }));
vi.mock("@/actions/quote-packages.actions", () => ({ validatePackageLinesAgainstCatalog: h.validateLines }));
vi.mock("@/lib/sales/venue-tax", () => ({ getVenueSlabs: (...a: unknown[]) => h.getVenueSlabs(...a) }));
vi.mock("@/lib/finance/quote-invoice-sync", () => ({ syncInvoiceFromQuotation: h.syncInvoice }));
vi.mock("@/lib/finance/vendor-payables", () => ({ syncVendorBillsFromQuotation: h.syncVendor }));

import { reviseSalesQuotation } from "./quote-revision.actions";

const LINE = {
  vendorPackageId: "pkg-veg",
  name: "Veg buffet",
  category: "Catering",
  unitPrice: 1200,
  revisedUnitPrice: 1200,
  qty: 300,
};
const STORED_INPUT = { guestCount: 300, packageLines: [LINE], taxRate: 0.05 };
const ROW = {
  id: "q-1",
  quoteNumber: "VG-Q-00100",
  status: "APPROVED",
  bookingId: null as string | null,
  invoiceId: "inv-1" as string | null,
  supersededById: null as string | null,
  revisionCount: 0,
  inputsJson: STORED_INPUT,
  outputsJson: null,
  venueId: "v-1",
  venue: { name: "Grand Hall" },
  taxSlabId: null,
  eventDate: new Date("2027-01-10T00:00:00.000Z"),
  timeSlot: "Evening",
  guestCount: 300,
  grandTotal: 378000,
  clientName: "Asha",
  clientPhone: null,
  clientEmail: null,
  clientAddress: null,
  occasion: "Wedding",
  notes: null,
  leadId: null,
  createdById: "rep-1",
};

const meta = { venueId: "v-1", eventDate: "2027-01-10", timeSlot: "Evening", taxSlabId: null, notes: "" };

beforeEach(() => {
  vi.clearAllMocks();
  h.auth.mockResolvedValue({ user: { id: "head-1", role: "SALES_HEAD", name: "Head" } });
  h.getVenueSlabs.mockResolvedValue([]);
  h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW });
  h.db.vendorPackage.findMany.mockResolvedValue([{ id: "pkg-veg", vendorId: "vendor-1", vendorPrice: 900 }]);
  h.validateLines.mockImplementation(async (lines: unknown[]) => ({ errors: [], lines }));
  h.tx.salesQuotation.updateMany.mockResolvedValue({ count: 1 });
  h.syncInvoice.mockResolvedValue({ status: "SYNCED", note: "Invoice INV-1 updated." });
  h.syncVendor.mockResolvedValue({ created: 0, updated: 1, cancelled: 0, skipped: 0, notes: [] });
  h.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(h.tx));
});

describe("reviseSalesQuotation", () => {
  it("refuses users without quotes:revise", async () => {
    h.auth.mockResolvedValue({ user: { id: "rep-1", role: "SALES_EXEC" } });
    const res = await reviseSalesQuotation("q-1", { guestCount: 350, packageLines: [{ ...LINE, qty: 350 }] }, "Customer added guests", meta);
    expect(res.success).toBe(false);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("needs a reason", async () => {
    const res = await reviseSalesQuotation("q-1", { guestCount: 350, packageLines: [LINE] }, " ok ", meta);
    expect(res).toMatchObject({ success: false });
  });

  it("refuses a draft and a superseded quote", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValueOnce({ ...ROW, status: "DRAFT" });
    expect((await reviseSalesQuotation("q-1", STORED_INPUT, "Change guests", meta)).success).toBe(false);
    h.db.salesQuotation.findUnique.mockResolvedValueOnce({ ...ROW, supersededById: "q-2" }).mockResolvedValueOnce({ quoteNumber: "VG-Q-00101" });
    const res = await reviseSalesQuotation("q-1", STORED_INPUT, "Change guests", meta);
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error).toContain("VG-Q-00101");
  });

  it("refuses moving a booked quote's date — move the booking instead", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW, status: "CONVERTED", bookingId: "b-1" });
    const res = await reviseSalesQuotation("q-1", STORED_INPUT, "Customer moved date", { ...meta, eventDate: "2027-01-11" });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error).toMatch(/event date.*Move the booking/);
  });

  it("re-prices on the server, freezes vendor cost, writes the revision and syncs the invoice", async () => {
    // A forged client total / vendor cost is ignored: only the inputs matter.
    const forged = { guestCount: 350, packageLines: [{ ...LINE, qty: 350, revisedUnitPrice: 1150, vendorUnitCost: 1 }] };
    const res = await reviseSalesQuotation("q-1", forged, "Customer confirmed 350 guests", meta);
    expect(res.success).toBe(true);
    if (!res.success) return;
    // 350 × 1150 = 4,02,500 + 5% GST (frozen rate kept) = 4,22,625
    expect(res.data.grandTotal).toBe(422625);
    expect(res.data.revisionNo).toBe(1);
    expect(res.data.changeSummary).toContain("Guests 300→350");

    const upd = h.tx.salesQuotation.updateMany.mock.calls[0][0];
    expect(upd.where).toMatchObject({ id: "q-1", status: "APPROVED", revisionCount: 0, supersededById: null });
    expect(upd.data.inputsJson.packageLines[0]).toMatchObject({ vendorId: "vendor-1", vendorUnitCost: 900 });
    expect(Number(upd.data.grandTotal)).toBe(422625);
    expect(upd.data.revisionCount).toEqual({ increment: 1 });

    expect(h.syncInvoice).toHaveBeenCalledWith(h.tx, { quotationId: "q-1", revisionNo: 1, actorId: "head-1" });
    const rev = h.tx.salesQuotationRevision.create.mock.calls[0][0].data;
    expect(rev).toMatchObject({ revisionNo: 1, reason: "Customer confirmed 350 guests", invoiceSyncStatus: "SYNCED", guestsBefore: 300, guestsAfter: 350 });
    expect(Number(rev.grandTotalBefore)).toBe(378000);
    expect(h.syncVendor).not.toHaveBeenCalled(); // not booked
    expect(h.db.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: "Serializable" });
  });

  it("aborts the whole edit when the invoice blocks it", async () => {
    h.syncInvoice.mockResolvedValue({ status: "BLOCKED", note: "₹2,00,000 has already been paid; the total can't go below that." });
    const res = await reviseSalesQuotation("q-1", { guestCount: 50, packageLines: [{ ...LINE, qty: 50 }] }, "Guests dropped", meta);
    expect(res).toEqual({ success: false, error: "₹2,00,000 has already been paid; the total can't go below that.", code: 409 });
    expect(h.tx.salesQuotationRevision.create).not.toHaveBeenCalled();
  });

  it("refreshes vendor payment entries for a booked quote", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW, status: "CONVERTED", bookingId: "b-1" });
    const res = await reviseSalesQuotation("q-1", { guestCount: 320, packageLines: [{ ...LINE, qty: 320 }] }, "Final guest count", meta);
    expect(res.success).toBe(true);
    expect(h.syncVendor).toHaveBeenCalledWith(h.tx, { quotationId: "q-1", actorId: "head-1" });
  });

  it("pins the invoice link in the optimistic guard (a proforma claimed mid-edit makes the edit retry)", async () => {
    await reviseSalesQuotation("q-1", { guestCount: 320, packageLines: [{ ...LINE, qty: 320 }] }, "Final guest count", meta);
    expect(h.tx.salesQuotation.updateMany.mock.calls[0][0].where).toMatchObject({ invoiceId: "inv-1" });
  });

  it("never returns vendor-cost notes to a reviser without payouts:read", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW, status: "CONVERTED", bookingId: "b-1" });
    h.syncVendor.mockResolvedValue({ created: 0, updated: 1, cancelled: 0, skipped: 0, notes: ["VB-1 updated (₹90,000 → ₹96,000)."] });
    const res = await reviseSalesQuotation("q-1", { guestCount: 320, packageLines: [{ ...LINE, qty: 320 }] }, "Final guest count", meta);
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.vendorNotes).toEqual([]);

    h.auth.mockResolvedValue({ user: { id: "fin-1", role: "ADMIN", name: "Admin" } });
    const res2 = await reviseSalesQuotation("q-1", { guestCount: 330, packageLines: [{ ...LINE, qty: 330 }] }, "Final guest count", meta);
    expect(res2.success).toBe(true);
    if (res2.success) expect(res2.data.vendorNotes).toEqual(["VB-1 updated (₹90,000 → ₹96,000)."]);
  });

  it("ignores a GST rate sent by the browser", async () => {
    // Moved to a hall with no GST rate of its own: the planner's 5% applies,
    // not the forged 0% from the form.
    h.db.venue.findUnique.mockResolvedValue({ name: "Garden" });
    const res = await reviseSalesQuotation(
      "q-1",
      { guestCount: 320, packageLines: [{ ...LINE, qty: 320 }], taxRate: 0 },
      "Moved to the garden",
      { ...meta, venueId: "v-2" }
    );
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.grandTotal).toBe(403200); // 320 × 1200 = 3,84,000 + 5%
  });

  it("keeps a legacy quote's frozen GST (from its output) even if the property now charges 18%", async () => {
    h.getVenueSlabs.mockResolvedValue([
      { id: "slab-18", name: "Hotel", cgstRate: 9, sgstRate: 9, igstRate: 0, isDefault: true, isActive: true },
    ]);
    h.db.salesQuotation.findUnique.mockResolvedValue({
      ...ROW,
      inputsJson: { guestCount: 300, packageLines: [LINE] },
      outputsJson: { lines: [], subtotal: 360000, discountPct: 0, discountAmount: 0, lineDiscountsTotal: 0, taxableAmount: 360000, taxRate: 0.05, tax: 18000, grandTotal: 378000, paymentSchedule: [] },
    });
    const res = await reviseSalesQuotation("q-1", { guestCount: 320, packageLines: [{ ...LINE, qty: 320 }] }, "Final guest count", meta);
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.grandTotal).toBe(403200);
  });

  it("refuses while the slot is being blocked", async () => {
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW, slotBlockedAt: new Date() });
    const res = await reviseSalesQuotation("q-1", { guestCount: 320, packageLines: [{ ...LINE, qty: 320 }] }, "Final guest count", meta);
    expect(res.success).toBe(false);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("refuses a no-op edit", async () => {
    const res = await reviseSalesQuotation("q-1", STORED_INPUT, "Nothing really", meta);
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error).toMatch(/Nothing has changed/);
  });

  it("an unrelated edit keeps a booked line's frozen vendor terms and agreed customer price", async () => {
    // Approved at ₹1,200 with vendor-old at ₹800/unit. Today the catalogue says
    // ₹1,300 to the customer and vendor-1 at ₹900 — neither may leak in.
    const frozen = { ...LINE, id: "L1", unitPrice: 1200, revisedUnitPrice: undefined, vendorId: "vendor-old", vendorUnitCost: 800 };
    h.db.salesQuotation.findUnique.mockResolvedValue({
      ...ROW,
      status: "CONVERTED",
      bookingId: "b-1",
      inputsJson: { guestCount: 300, packageLines: [frozen], taxRate: 0.05 },
    });
    const edited = { guestCount: 300, packageLines: [{ ...frozen, unitPrice: 1300, vendorId: undefined, vendorUnitCost: undefined }] };
    const res = await reviseSalesQuotation("q-1", edited, "Updated notes", { ...meta, notes: "Stage on the left" });
    expect(res.success).toBe(true);
    if (!res.success) return;
    const upd = h.tx.salesQuotation.updateMany.mock.calls[0][0];
    expect(upd.data.inputsJson.packageLines[0]).toMatchObject({ vendorId: "vendor-old", vendorUnitCost: 800, unitPrice: 1200 });
    expect(res.data.grandTotal).toBe(378000); // 300 × 1200 + 5%, unchanged
    expect(res.data.changeSummary).not.toMatch(/Veg buffet/);
  });

  it("re-checks the discount cap against a kept price that is below today's catalogue", async () => {
    const stored = { ...LINE, unitPrice: 1200, revisedUnitPrice: undefined };
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW, inputsJson: { guestCount: 300, packageLines: [stored], taxRate: 0.05 } });
    h.db.vendorPackage.findMany.mockResolvedValue([
      { id: "pkg-veg", vendorId: "vendor-1", vendorPrice: 900, maxDiscountType: "PERCENT", maxDiscountValue: 10 },
    ]);
    // 20% off: passed the (mocked) catalogue check, but is beyond the 10% cap of the kept ₹1,200.
    const edited = { guestCount: 300, packageLines: [{ ...stored, unitPrice: 1300, discountType: "PERCENT" as const, discountValue: 20 }] };
    const res = await reviseSalesQuotation("q-1", edited, "Extra discount", meta);
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error).toMatch(/cap of 10%/);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("caps a kept line's discount against its agreed price, not today's higher catalogue price", async () => {
    // Approved at ₹1,000 with 10% off under a ₹100 cap (₹100 off — within cap).
    // Today's catalogue says ₹1,300: 10% of that (₹130) would break the cap,
    // but the customer still pays the agreed ₹1,000 less ₹100.
    const stored = { ...LINE, id: "L1", qty: 1, unitPrice: 1000, revisedUnitPrice: undefined, discountType: "PERCENT" as const, discountValue: 10 };
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW, inputsJson: { guestCount: 300, packageLines: [stored], taxRate: 0.05 } });
    h.db.vendorPackage.findMany.mockResolvedValue([
      { id: "pkg-veg", vendorId: "vendor-1", vendorPrice: 900, maxDiscountType: "AMOUNT", maxDiscountValue: 100 },
    ]);
    const edited = { guestCount: 300, packageLines: [{ ...stored, unitPrice: 1300 }] };
    const res = await reviseSalesQuotation("q-1", edited, "Updated notes", { ...meta, notes: "Stage on the left" });
    expect(res.success).toBe(true);
    // The catalogue check saw the kept line undiscounted; its discount was capped against ₹1,000.
    const sentToCatalogue = h.validateLines.mock.calls[0][0] as { discountValue?: number }[];
    expect(sentToCatalogue[0].discountValue).toBeUndefined();
    const upd = h.tx.salesQuotation.updateMany.mock.calls[0][0];
    expect(upd.data.inputsJson.packageLines[0]).toMatchObject({ unitPrice: 1000, discountType: "PERCENT", discountValue: 10 });
  });

  it("refuses a kept line whose discount breaks the cap of its agreed price, even when the catalogue fell", async () => {
    const stored = { ...LINE, id: "L1", qty: 1, unitPrice: 1000, revisedUnitPrice: undefined };
    h.db.salesQuotation.findUnique.mockResolvedValue({ ...ROW, inputsJson: { guestCount: 300, packageLines: [stored], taxRate: 0.05 } });
    h.db.vendorPackage.findMany.mockResolvedValue([
      { id: "pkg-veg", vendorId: "vendor-1", vendorPrice: 900, maxDiscountType: "PERCENT", maxDiscountValue: 10 },
    ]);
    const edited = { guestCount: 300, packageLines: [{ ...stored, unitPrice: 800, discountType: "AMOUNT" as const, discountValue: 250 }] };
    const res = await reviseSalesQuotation("q-1", edited, "Extra discount", meta);
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error).toMatch(/cap of 10%/);
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it("reports a concurrent edit instead of overwriting it", async () => {
    h.tx.salesQuotation.updateMany.mockResolvedValue({ count: 0 });
    const res = await reviseSalesQuotation("q-1", { guestCount: 320, packageLines: [{ ...LINE, qty: 320 }] }, "Final guest count", meta);
    expect(res.success).toBe(false);
    expect(h.syncInvoice).not.toHaveBeenCalled();
  });
});

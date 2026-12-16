import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  deal: { findUnique: vi.fn() },
  payment: { findUnique: vi.fn() },
  quote: { findUnique: vi.fn() },
  task: { findUnique: vi.fn() },
}));
const helpers = vi.hoisted(() => ({
  leadInScope: vi.fn(),
  bookingInScope: vi.fn(),
  contactInScope: vi.fn(),
  invoiceInScope: vi.fn(),
  quotationInScope: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm-venue/scope", () => ({
  ...helpers,
  venueInScope: (scope: { scoped: boolean; venueIds: string[] }, venueId: string | null) =>
    !scope.scoped || (!!venueId && scope.venueIds.includes(venueId)),
}));

import { documentInVenueScope, entityInVenueScope, normaliseEntityKind } from "./entity-scope";

const UNSCOPED = { scoped: false, venueIds: [], userId: "u_admin" };
const CRM = { scoped: true, venueIds: ["v1"], userId: "u_crm" };

beforeEach(() => {
  vi.resetAllMocks();
});

describe("normaliseEntityKind", () => {
  it("folds the spellings used across the app", () => {
    expect(normaliseEntityKind("Lead")).toBe("lead");
    expect(normaliseEntityKind("LEAD")).toBe("lead");
    expect(normaliseEntityKind("lead")).toBe("lead");
    expect(normaliseEntityKind("SalesQuotation")).toBe("quotation");
    expect(normaliseEntityKind("QUOTE")).toBe("quotation");
    expect(normaliseEntityKind("DEAL")).toBe("deal");
    expect(normaliseEntityKind("Booking")).toBe("booking");
    expect(normaliseEntityKind("site_visit")).toBeNull();
    expect(normaliseEntityKind("EMPLOYEE")).toBeNull();
    expect(normaliseEntityKind(undefined)).toBeNull();
  });
});

describe("entityInVenueScope", () => {
  it("is always true for an unscoped viewer, without touching the DB", async () => {
    expect(await entityInVenueScope(UNSCOPED, "EMPLOYEE", "x")).toBe(true);
    expect(helpers.leadInScope).not.toHaveBeenCalled();
  });

  it("fails closed for unknown types and missing ids", async () => {
    expect(await entityInVenueScope(CRM, "Campaign", "c1")).toBe(false);
    expect(await entityInVenueScope(CRM, "Lead", "")).toBe(false);
  });

  it("routes each kind to the right scope check", async () => {
    helpers.leadInScope.mockResolvedValue(true);
    expect(await entityInVenueScope(CRM, "lead", "l1")).toBe(true);
    expect(helpers.leadInScope).toHaveBeenCalledWith(CRM, "l1");

    db.deal.findUnique.mockResolvedValue({ leadId: "l2" });
    expect(await entityInVenueScope(CRM, "Deal", "d1")).toBe(true);
    expect(helpers.leadInScope).toHaveBeenLastCalledWith(CRM, "l2");

    db.payment.findUnique.mockResolvedValue({ invoiceId: "i1" });
    helpers.invoiceInScope.mockResolvedValue(false);
    expect(await entityInVenueScope(CRM, "Payment", "p1")).toBe(false);
    expect(helpers.invoiceInScope).toHaveBeenCalledWith(CRM, "i1");
  });

  it("falls back to the legacy Quote's lead for quotations", async () => {
    helpers.quotationInScope.mockResolvedValue(false);
    db.quote.findUnique.mockResolvedValue({ leadId: "l9" });
    helpers.leadInScope.mockResolvedValue(true);
    expect(await entityInVenueScope(CRM, "QUOTE", "q1")).toBe(true);
    db.quote.findUnique.mockResolvedValue(null);
    expect(await entityInVenueScope(CRM, "QUOTE", "q2")).toBe(false);
  });

  it("allows the CRM's own tasks and tasks tied to its venues", async () => {
    db.task.findUnique.mockResolvedValue({ assigneeId: "u_crm", creatorId: "x", bookingId: null, leadId: null, contactId: null });
    expect(await entityInVenueScope(CRM, "Task", "t1")).toBe(true);

    db.task.findUnique.mockResolvedValue({ assigneeId: "x", creatorId: "x", bookingId: "b1", leadId: "l1", contactId: null });
    helpers.bookingInScope.mockResolvedValue(false);
    helpers.leadInScope.mockResolvedValue(true);
    expect(await entityInVenueScope(CRM, "Task", "t2")).toBe(true);

    db.task.findUnique.mockResolvedValue({ assigneeId: "x", creatorId: "x", bookingId: null, leadId: null, contactId: null });
    expect(await entityInVenueScope(CRM, "Task", "t3")).toBe(false);
  });
});

describe("documentInVenueScope", () => {
  const doc = { bookingId: null, venueId: null, contactId: null, uploadedById: null };

  it("is true when unscoped", async () => {
    expect(await documentInVenueScope(UNSCOPED, doc)).toBe(true);
  });

  it("uses the uploader, then booking, venue and contact", async () => {
    expect(await documentInVenueScope(CRM, { ...doc, uploadedById: "u_crm" })).toBe(true);

    helpers.bookingInScope.mockResolvedValue(false);
    expect(await documentInVenueScope(CRM, { ...doc, bookingId: "b1", venueId: "v1" })).toBe(false);

    expect(await documentInVenueScope(CRM, { ...doc, venueId: "v1" })).toBe(true);
    expect(await documentInVenueScope(CRM, { ...doc, venueId: "v2" })).toBe(false);

    helpers.contactInScope.mockResolvedValue(true);
    expect(await documentInVenueScope(CRM, { ...doc, contactId: "c1" })).toBe(true);

    expect(await documentInVenueScope(CRM, doc)).toBe(false);
  });
});

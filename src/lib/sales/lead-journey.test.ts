import { describe, expect, it } from "vitest";
import {
  computeLeadJourney,
  legacyCoverage,
  pickLiveBooking,
  pickLiveQuote,
  planLineQty,
  toLeadPlanDTO,
  type JourneyInput,
  type JourneyQuote,
} from "./lead-journey";

const fullLead: JourneyInput["lead"] = {
  phone: "9876543210",
  email: null,
  assignedToId: "u1",
  eventType: "Wedding",
  eventDate: "2027-02-10T00:00:00.000Z",
  guestCount: 300,
  slot: "Dinner",
};

const quote = (over: Partial<JourneyQuote> = {}): JourneyQuote => ({
  id: "q1",
  quoteNumber: "VG-Q-00001",
  status: "DRAFT",
  createdAt: "2026-12-01T10:00:00.000Z",
  supersededById: null,
  approvedAt: null,
  rejectedReason: null,
  invoiceId: null,
  bookingId: null,
  quoteGroupId: null,
  tierLabel: null,
  ...over,
});

const base = (over: Partial<JourneyInput> = {}): JourneyInput => ({
  lead: fullLead,
  plan: null,
  liveQuote: null,
  booking: null,
  access: { quotes: true, bookings: true, quoteInScope: true, bookingInScope: true },
  ...over,
});

const statusOf = (j: ReturnType<typeof computeLeadJourney>) => j.steps.map((s) => s.status);
const doneOf = (j: ReturnType<typeof computeLeadJourney>) => j.steps.map((s) => s.done);

describe("computeLeadJourney: basics", () => {
  it("a brand-new lead: step 1 current, the rest upcoming", () => {
    const j = computeLeadJourney(base({ lead: { phone: null, email: null, assignedToId: null } }));
    expect(j.steps).toHaveLength(8);
    expect(j.steps.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(j.currentIndex).toBe(0);
    expect(statusOf(j)).toEqual(["current", ...Array(7).fill("upcoming")]);
    expect(j.steps[0].note).toBe("Needs a phone or email and an owner");
    expect(j.allDone).toBe(false);
  });

  it("step 2 is done on type + date + guests >= 1 + slot; the 50-guest rule is advisory only", () => {
    const j = computeLeadJourney(base({ lead: { ...fullLead, guestCount: 20 } }));
    expect(j.steps[1].done).toBe(true);
    expect(j.steps[1].advisory).toMatch(/guest count of at least 50/);
    expect(j.currentIndex).toBe(2); // vendors is the first open step
  });

  it("step 2 lists what is missing", () => {
    const j = computeLeadJourney(base({ lead: { ...fullLead, slot: null, guestCount: 0 } }));
    expect(j.steps[1].done).toBe(false);
    expect(j.steps[1].note).toBe("Missing guest count, slot");
    expect(j.currentIndex).toBe(1);
  });

  it("steps are not locked: a later done step stays done, current = first not-done", () => {
    const j = computeLeadJourney(
      base({
        lead: { ...fullLead, slot: null },
        plan: { vendorsStatus: "NOT_NEEDED", menuStatus: "SELECTED", foodPackageId: "veg_gold" },
      }),
    );
    expect(doneOf(j)).toEqual([true, false, true, true, false, false, false, false]);
    expect(statusOf(j)).toEqual(["complete", "current", "complete", "complete", "upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(j.steps[2].note).toBe("No vendors needed");
    expect(j.steps[3].note).toBe("Veg Gold package");
  });

  it("everything done: allDone, currentIndex is the last step", () => {
    const j = computeLeadJourney(
      base({
        plan: { vendorsStatus: "SELECTED", vendorCount: 2, menuStatus: "NOT_NEEDED" },
        liveQuote: quote({ status: "CONVERTED", approvedAt: "2026-12-02T00:00:00Z", bookingId: "b1" }),
        booking: { id: "b1", status: "CONFIRMED", handoverStatus: "COMPLETED" },
      }),
    );
    expect(j.allDone).toBe(true);
    expect(j.currentIndex).toBe(7);
    expect(statusOf(j).every((s) => s === "complete")).toBe(true);
    expect(j.steps[2].note).toBe("2 packages chosen");
    expect(j.steps[3].note).toBe("No food (hall only)");
  });
});

describe("computeLeadJourney: quotation + approval", () => {
  const planned = { vendorsStatus: "NOT_NEEDED", menuStatus: "NOT_NEEDED" };

  it("a draft quote is the current step 5", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: quote() }));
    expect(j.steps[4].done).toBe(false);
    expect(j.steps[4].note).toBe("Draft VG-Q-00001 in progress");
    expect(j.currentIndex).toBe(4);
  });

  it("returned draft (DRAFT + rejectedReason): step 5 and 6 open, step 6 shows the reason", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: quote({ rejectedReason: "  Discount too high " }) }));
    expect(j.steps[4].done).toBe(false);
    expect(j.steps[5].done).toBe(false);
    expect(j.steps[5].note).toBe("Returned: Discount too high");
  });

  it("returned draft: the approver's reason is hidden from viewers without access or at another venue", () => {
    const returned = quote({ rejectedReason: "Discount too high" });
    const noAccess = computeLeadJourney(
      base({ plan: planned, liveQuote: returned, access: { quotes: false, bookings: true } }),
    );
    expect(noAccess.steps[5].note).toBe("Returned for changes");
    const otherVenue = computeLeadJourney(
      base({ plan: planned, liveQuote: returned, access: { quotes: true, bookings: true, quoteInScope: false } }),
    );
    expect(otherVenue.steps[5].note).toBe("Returned for changes");
  });

  it("pending approval: step 5 done, step 6 current", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: quote({ status: "PENDING_APPROVAL" }) }));
    expect(j.steps[4].done).toBe(true);
    expect(j.steps[5].status).toBe("current");
    expect(j.steps[5].note).toBe("Waiting for approval");
  });

  it("approval needs approvedAt AND a frozen status", () => {
    const sent = computeLeadJourney(base({ plan: planned, liveQuote: quote({ status: "SENT", approvedAt: "2026-12-02T00:00:00Z" }) }));
    expect(sent.steps[5].done).toBe(true);
    // A reopened quote keeps approvedAt but is a DRAFT again: not approved.
    const reopened = computeLeadJourney(base({ plan: planned, liveQuote: quote({ status: "DRAFT", approvedAt: "2026-12-02T00:00:00Z" }) }));
    expect(reopened.steps[5].done).toBe(false);
  });

  it("REJECTED (never written, but in the enum) does not count as created", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: quote({ status: "REJECTED" }) }));
    expect(j.steps[4].done).toBe(false);
  });

  it("CRM: a quote at another venue still shows its status, flagged otherVenue", () => {
    const j = computeLeadJourney(
      base({ plan: planned, liveQuote: quote({ status: "APPROVED", approvedAt: "2026-12-02" }), access: { quotes: true, bookings: true, quoteInScope: false } }),
    );
    expect(j.steps[4].done).toBe(true);
    expect(j.steps[4].otherVenue).toBe(true);
    expect(j.steps[5].otherVenue).toBe(true);
  });
});

describe("pickLiveQuote", () => {
  it("ignores superseded versions", () => {
    const v1 = quote({ id: "v1", quoteNumber: "Q-1", createdAt: "2026-12-01", supersededById: "v2", bookingId: "b-old" });
    const v2 = quote({ id: "v2", quoteNumber: "Q-2", createdAt: "2026-12-02" });
    expect(pickLiveQuote([v1, v2])?.id).toBe("v2");
  });

  it("tier siblings: booking wins, then a real invoice, then the newest", () => {
    const good = quote({ id: "good", quoteGroupId: "g", tierLabel: "Good", createdAt: "2026-12-01" });
    const better = quote({ id: "better", quoteGroupId: "g", tierLabel: "Better", createdAt: "2026-12-02", invoiceId: "inv1" });
    const best = quote({ id: "best", quoteGroupId: "g", tierLabel: "Best", createdAt: "2026-12-03" });
    expect(pickLiveQuote([good, better, best])?.id).toBe("better");
    expect(pickLiveQuote([{ ...good, bookingId: "b1" }, better, best])?.id).toBe("good");
    // The "__pending__" placeholder is not a real invoice.
    expect(pickLiveQuote([good, { ...better, invoiceId: "__pending__" }, best])?.id).toBe("best");
  });

  it("an approved base quote beats newer DRAFT tiers it seeded", () => {
    const baseQ = quote({ id: "base", quoteGroupId: "g", status: "APPROVED", approvedAt: "2026-12-01", createdAt: "2026-12-01" });
    const silver = quote({ id: "silver", quoteGroupId: "g", tierLabel: "SILVER", createdAt: "2026-12-02" });
    const gold = quote({ id: "gold", quoteGroupId: "g", tierLabel: "GOLD", createdAt: "2026-12-03" });
    expect(pickLiveQuote([baseQ, silver, gold])?.id).toBe("base");
    // Approved tiers do not displace the approved original until one is invoiced or booked.
    const goldApproved = { ...gold, status: "APPROVED", approvedAt: "2026-12-04" };
    expect(pickLiveQuote([baseQ, silver, goldApproved])?.id).toBe("base");
    expect(pickLiveQuote([baseQ, silver, { ...goldApproved, invoiceId: "inv9" }])?.id).toBe("gold");
    // Waiting for approval beats a plain draft.
    const silverPending = { ...silver, status: "PENDING_APPROVAL" };
    expect(pickLiveQuote([silverPending, gold])?.id).toBe("silver");
    // A booking or real invoice still wins over status.
    expect(pickLiveQuote([baseQ, { ...silver, bookingId: "b1" }, gold])?.id).toBe("silver");
  });

  it("no quotes, or only superseded ones: null", () => {
    expect(pickLiveQuote([])).toBeNull();
    expect(pickLiveQuote([quote({ supersededById: "x" })])).toBeNull();
  });
});

describe("bookings: payment + handover", () => {
  const planned = { vendorsStatus: "NOT_NEEDED", menuStatus: "NOT_NEEDED" };
  const approved = quote({ status: "APPROVED", approvedAt: "2026-12-02" });

  it("a cancelled booking reached only through the deal does not count", () => {
    // cancelBooking nulls SalesQuotation.bookingId; the loader finds it via the deal.
    const live = pickLiveBooking([{ id: "b1", status: "CANCELLED" }]);
    expect(live).toBeNull();
    const j = computeLeadJourney(base({ plan: planned, liveQuote: approved, booking: live }));
    expect(j.steps[6].done).toBe(false);
    expect(j.steps[6].note).toBe("No booking yet");
    expect(j.steps[7].note).toBe("After the booking is confirmed");
  });

  it("pickLiveBooking skips cancelled ones and takes the newest live booking", () => {
    expect(pickLiveBooking([{ id: "new", status: "CANCELLED" }, { id: "old", status: "HOLD" }])?.id).toBe("old");
    expect(pickLiveBooking([{ id: "a", status: "CONFIRMED" }, { id: "b", status: "HOLD" }])?.id).toBe("a");
  });

  it("HOLD booking: payment not done (advance pending), handover not yet possible", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: approved, booking: { id: "b1", status: "HOLD", handoverStatus: null } }));
    expect(j.steps[6].done).toBe(false);
    expect(j.steps[6].note).toBe("Slot held, advance pending");
    expect(j.steps[7].done).toBe(false);
    expect(j.currentIndex).toBe(6);
  });

  it("invoice raised but no booking yet", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: { ...approved, invoiceId: "inv1" } }));
    expect(j.steps[6].note).toBe("Invoice raised, advance pending");
  });

  it("confirmed booking with a CANCELLED handover: step 7 done, step 8 current", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: approved, booking: { id: "b1", status: "CONFIRMED", handoverStatus: "CANCELLED" } }));
    expect(j.steps[6].done).toBe(true);
    expect(j.steps[7].done).toBe(false);
    expect(j.steps[7].status).toBe("current");
    expect(j.steps[7].note).toBe("Handover cancelled");
  });

  it("a COMPLETED handover on an unconfirmed booking does not count", () => {
    const j = computeLeadJourney(base({ plan: planned, liveQuote: approved, booking: { id: "b1", status: "TENTATIVE", handoverStatus: "COMPLETED" } }));
    expect(j.steps[7].done).toBe(false);
  });

  it("viewer without bookings access: real status, flagged noAccess (not 'not started')", () => {
    const j = computeLeadJourney(
      base({
        plan: planned,
        liveQuote: approved,
        booking: { id: "b1", status: "CONFIRMED", handoverStatus: "COMPLETED" },
        access: { quotes: true, bookings: false },
      }),
    );
    expect(j.steps[6].done).toBe(true);
    expect(j.steps[6].noAccess).toBe(true);
    expect(j.steps[7].done).toBe(true);
    expect(j.steps[7].noAccess).toBe(true);
    expect(j.steps[4].noAccess).toBeUndefined();
  });
});

describe("old leads (no LeadPlan)", () => {
  it("a legacy quote with vendor lines + a food mode covers steps 3-4", () => {
    const j = computeLeadJourney(
      base({
        liveQuote: quote({
          quoteNumber: "VG-Q-00171",
          status: "CONVERTED",
          approvedAt: "2026-11-01",
          bookingId: "b1",
          inputsJson: {
            guestCount: 200,
            foodMode: "WITH_FOOD",
            foodPackageId: "veg_gold",
            packageLines: [{ vendorPackageId: "p1", category: "decor", name: "Stage", unitPrice: 1, qty: 1 }],
          },
        }),
        booking: { id: "b1", status: "CONFIRMED", handoverStatus: "PENDING" },
      }),
    );
    expect(j.steps[2]).toMatchObject({ done: true, legacy: true, note: "Covered in quotation VG-Q-00171" });
    expect(j.steps[3]).toMatchObject({ done: true, legacy: true, note: "Covered in quotation VG-Q-00171" });
    expect(j.currentIndex).toBe(7);
  });

  it("catering-only package lines do not cover vendors; a quote with no inputs covers nothing", () => {
    expect(legacyCoverage({ foodMode: "WITH_FOOD", packageLines: [{ vendorPackageId: "c1", category: "Catering" }] })).toEqual({ vendors: false, menu: true });
    expect(legacyCoverage({ packageLines: [] })).toEqual({ vendors: false, menu: false });
    expect(legacyCoverage(null)).toEqual({ vendors: false, menu: false });
    expect(legacyCoverage({ foodMode: "HALL_ONLY" })).toEqual({ vendors: false, menu: true });
  });

  it("a plan decision wins over the legacy fallback", () => {
    const j = computeLeadJourney(
      base({
        plan: { vendorsStatus: "SELECTED", vendorCount: 1, menuStatus: null },
        liveQuote: quote({ inputsJson: { foodMode: "WITH_FOOD", packageLines: [{ vendorPackageId: "p1", category: "decor" }] } }),
      }),
    );
    expect(j.steps[2].legacy).toBeUndefined();
    expect(j.steps[2].note).toBe("1 package chosen");
    expect(j.steps[3]).toMatchObject({ done: true, legacy: true });
  });

  it("without quotes access steps 3-6 keep their real status, flagged noAccess", () => {
    const j = computeLeadJourney(base({ plan: { vendorsStatus: "NOT_NEEDED" }, access: { quotes: false, bookings: true } }));
    expect(j.steps[2]).toMatchObject({ done: true, noAccess: true });
    expect(j.steps[3]).toMatchObject({ done: false, noAccess: true });
    expect(j.steps[4].noAccess).toBe(true);
    expect(j.steps[5].noAccess).toBe(true);
  });
});

describe("planLineQty", () => {
  it("per-plate follows the current guest count, never below minPax", () => {
    expect(planLineQty({ priceUnit: "PER_PLATE", minPax: 100 }, null, 250)).toBe(250);
    expect(planLineQty({ priceUnit: "PER_PLATE", minPax: 100 }, 999, 40)).toBe(100);
    expect(planLineQty({ priceUnit: "PER_PLATE", minPax: null }, null, null)).toBe(1);
  });
  it("other units keep the saved qty, never below minPax", () => {
    expect(planLineQty({ priceUnit: "PER_EVENT", minPax: null }, 3, 250)).toBe(3);
    expect(planLineQty({ priceUnit: "PER_PIECE", minPax: 10 }, 4, 250)).toBe(10);
    expect(planLineQty({ priceUnit: "PER_HOUR", minPax: 4 }, null, 250)).toBe(4);
  });
});

describe("toLeadPlanDTO", () => {
  it("turns decimals into numbers and dates into ISO strings, and drops unknown statuses", () => {
    const dto = toLeadPlanDTO({
      id: "p",
      leadId: "l",
      vendorsStatus: "SELECTED",
      vendorsSavedAt: new Date("2026-12-16T05:00:00Z"),
      vendorsSavedById: "u1",
      menuStatus: "WHATEVER",
      foodMode: "WITH_FOOD",
      foodPackageId: "nonveg_classic",
      foodPerPlateOverride: { toString: () => "850.50" },
      cateringPackageId: null,
      menuNotes: null,
      menuSavedAt: null,
      menuSavedById: null,
      updatedAt: new Date("2026-12-16T06:00:00Z"),
      vendors: [
        { id: "v", vendorPackageId: "pk", category: "decor", name: "Stage", vendorName: null, unitPrice: "15000", priceUnit: "PER_EVENT", qty: 1, minPax: null },
      ],
    });
    expect(dto.vendorsSavedAt).toBe("2026-12-16T05:00:00.000Z");
    expect(dto.menuStatus).toBeNull();
    expect(dto.foodPackageLabel).toBe("Classic Non-veg");
    expect(dto.foodPerPlateOverride).toBe(850.5);
    expect(dto.vendors[0].unitPrice).toBe(15000);
  });
});

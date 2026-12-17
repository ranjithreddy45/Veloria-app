import { describe, expect, it } from "vitest";
import {
  computeLeadJourney,
  firstMissingRequirement,
  legacyCoverage,
  formatEventDay,
  LOST_LEAD_NEXT_LABEL,
  nextLeadAction,
  planVendorsEstimate,
  stepVendors,
  istDayKey,
  pickLiveBooking,
  pickLiveQuote,
  planLineQty,
  toLeadPlanDTO,
  type JourneyInput,
  type JourneyQuote,
  type LeadPlanDTO,
  type NextLeadActionContext,
} from "./lead-journey";
import { BOOKING_ADVANCE_PCT } from "./quotation-calc";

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
    expect(j.steps[3].note).toBe("Hall only (per hour)");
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

// ---- Round 2: notes on every step, progress, next action, estimate ----

const planned = { vendorsStatus: "NOT_NEEDED", menuStatus: "NOT_NEEDED" };
const approvedQ = quote({ status: "APPROVED", approvedAt: "2026-12-02" });

const FIXTURES: Record<string, JourneyInput> = {
  brandNew: base({ lead: { phone: null, email: null, assignedToId: null } }),
  requirementsGap: base({ lead: { ...fullLead, slot: null } }),
  planned: base({ plan: planned }),
  draft: base({ plan: planned, liveQuote: quote() }),
  returned: base({ plan: planned, liveQuote: quote({ rejectedReason: "Too low" }) }),
  pending: base({ plan: planned, liveQuote: quote({ status: "PENDING_APPROVAL" }) }),
  hold: base({ plan: planned, liveQuote: approvedQ, booking: { id: "b1", status: "HOLD" } }),
  invoiced: base({ plan: planned, liveQuote: { ...approvedQ, invoiceId: "inv1" } }),
  confirmed: base({ plan: planned, liveQuote: approvedQ, booking: { id: "b1", status: "CONFIRMED", handoverStatus: "PENDING" } }),
  scheduled: base({ plan: planned, liveQuote: approvedQ, booking: { id: "b1", status: "CONFIRMED", handoverStatus: "SCHEDULED" } }),
  overdue: base({ plan: planned, liveQuote: approvedQ, booking: { id: "b1", status: "CONFIRMED", handoverStatus: "PENDING", handoverOverdue: true } }),
  allDone: base({
    plan: planned,
    liveQuote: quote({ status: "CONVERTED", approvedAt: "2026-12-02", bookingId: "b1" }),
    booking: { id: "b1", status: "CONFIRMED", handoverStatus: "COMPLETED" },
  }),
  noAccess: base({ plan: planned, access: { quotes: false, bookings: false } }),
};

describe("notes: every step always has one (headers never gain/lose a line)", () => {
  it.each(Object.entries(FIXTURES))("%s", (_name, input) => {
    const j = computeLeadJourney(input);
    for (const s of j.steps) expect(s.note, `step ${s.number}`).toBeTruthy();
  });

  it("done / undecided wording", () => {
    const j = computeLeadJourney(FIXTURES.planned);
    expect(j.steps[0].note).toBe("Contact and owner set");
    expect(j.steps[1].note).toBe("Type, date, guests and slot in");
    const open = computeLeadJourney(base());
    expect(open.steps[2].note).toBe("Not chosen yet");
    expect(open.steps[3].note).toBe("Not chosen yet");
  });
});

describe("progress (only on steps that are not done)", () => {
  const p = (name: string, i: number) => computeLeadJourney(FIXTURES[name]).steps[i].progress;

  it("requirements: 1-3 of 4 present = started; none present = nothing; all = done", () => {
    expect(p("requirementsGap", 1)).toBe("started");
    const none = computeLeadJourney(base({ lead: { phone: "1", assignedToId: "u" } }));
    expect(none.steps[1].progress).toBeUndefined();
    expect(p("planned", 1)).toBeUndefined();
  });
  it("quotation: a draft is started", () => expect(p("draft", 4)).toBe("started"));
  it("approval: pending = waiting, returned = blocked", () => {
    expect(p("pending", 5)).toBe("waiting");
    expect(p("returned", 5)).toBe("blocked");
    expect(p("returned", 4)).toBe("started");
  });
  it("payment: slot held or invoice raised = started", () => {
    expect(p("hold", 6)).toBe("started");
    expect(p("invoiced", 6)).toBe("started");
    expect(p("planned", 6)).toBeUndefined();
  });
  it("handover: scheduled = started, overdue = blocked", () => {
    expect(p("scheduled", 7)).toBe("started");
    expect(p("overdue", 7)).toBe("blocked");
    expect(p("confirmed", 7)).toBeUndefined();
  });
  it("never on a done step", () => {
    for (const input of Object.values(FIXTURES)) {
      for (const s of computeLeadJourney(input).steps) if (s.done) expect(s.progress).toBeUndefined();
    }
  });
});

describe("firstMissingRequirement", () => {
  it("inline-fixable fields first, event type last", () => {
    expect(firstMissingRequirement(fullLead)).toBeNull();
    expect(firstMissingRequirement({ ...fullLead, slot: " " })).toBe("slot");
    expect(firstMissingRequirement({ ...fullLead, eventType: null, slot: null })).toBe("slot");
    expect(firstMissingRequirement({ ...fullLead, eventType: null })).toBe("eventType");
    expect(firstMissingRequirement({ ...fullLead, guestCount: 0, eventDate: null })).toBe("eventDate");
  });
});

describe("nextLeadAction", () => {
  const FULL: NextLeadActionContext["access"] = {
    canEditLead: true,
    canAssignLead: true,
    canReadQuotes: true,
    canSaveChoices: true,
    canCreateQuote: true,
    canApproveQuote: true,
    selfApprovalBlocked: false,
    canUpdateBookings: true,
  };
  const NONE: NextLeadActionContext["access"] = {
    canEditLead: false,
    canAssignLead: false,
    canReadQuotes: false,
    canSaveChoices: false,
    canCreateQuote: false,
    canApproveQuote: false,
    selfApprovalBlocked: false,
    canUpdateBookings: false,
  };
  const ctxFor = (input: JourneyInput, over: Partial<NextLeadActionContext> = {}): NextLeadActionContext => ({
    leadId: "L1",
    access: FULL,
    liveQuote: input.liveQuote ? { id: input.liveQuote.id, quoteNumber: input.liveQuote.quoteNumber, status: input.liveQuote.status } : null,
    flags: {
      quoteReturned: !!input.liveQuote && input.liveQuote.status === "DRAFT" && !!input.liveQuote.rejectedReason,
      handoverOverdue: !!input.booking?.handoverOverdue,
      quoteOutOfScope: false,
      bookingOutOfScope: false,
    },
    paymentSlotBlock: false,
    canCreatePaymentLink: false,
    hasCollectibleInvoice: false,
    missingRequirement: firstMissingRequirement(input.lead),
    ...over,
  });
  const next = (input: JourneyInput, over: Partial<NextLeadActionContext> = {}) => nextLeadAction(computeLeadJourney(input), ctxFor(input, over));

  it("1: no phone or email -> Edit lead", () => {
    const a = next(FIXTURES.brandNew);
    expect(a).toMatchObject({ stepNumber: 1, label: "Next: add a phone or email", cta: { href: "/leads/L1/edit" } });
  });
  it("1: no owner -> info only (the owner picker is right above)", () => {
    const a = next(base({ lead: { ...fullLead, assignedToId: null } }));
    expect(a).toMatchObject({ stepNumber: 1, label: "Next: assign an owner", cta: null });
  });
  it("2: missing slot -> jump to step 2 and focus the slot", () => {
    const a = next(FIXTURES.requirementsGap);
    expect(a).toMatchObject({ stepNumber: 2, label: "Next: add the slot", cta: { text: "Add slot", href: "#step-2" }, focusField: "slot" });
  });
  it("2: missing event type -> the full edit form", () => {
    const a = next(base({ lead: { ...fullLead, eventType: null } }));
    expect(a).toMatchObject({ label: "Next: add the event type", cta: { href: "/leads/L1/edit" } });
    expect(a.focusField).toBeUndefined();
  });
  it("3 and 4: choose vendors, then the menu", () => {
    expect(next(base())).toMatchObject({ stepNumber: 3, label: "Next: choose vendors", cta: { href: "#step-3" } });
    expect(next(base({ plan: { vendorsStatus: "NOT_NEEDED" } }))).toMatchObject({ stepNumber: 4, label: "Next: choose the food package", cta: { href: "#step-4" } });
  });
  it("5: no quote -> create; draft -> finish it", () => {
    expect(next(FIXTURES.planned)).toMatchObject({ stepNumber: 5, label: "Next: create the quotation", cta: { href: "/quotations/new?leadId=L1" } });
    expect(next(FIXTURES.draft)).toMatchObject({ label: "Next: finish draft VG-Q-00001", cta: { href: "/quotations/q1" } });
  });
  it("returned draft -> fix and resubmit (destructive)", () => {
    expect(next(FIXTURES.returned)).toMatchObject({ label: "Quotation returned: fix and resubmit", tone: "destructive", cta: { href: "/quotations/q1" } });
  });
  it("6: pending -> review & approve, or wait when the viewer can't approve / submitted it", () => {
    expect(next(FIXTURES.pending)).toMatchObject({ stepNumber: 6, label: "Next: review & approve VG-Q-00001", cta: { href: "#step-6" } });
    expect(next(FIXTURES.pending, { access: { ...FULL, selfApprovalBlocked: true } })).toMatchObject({
      label: "Waiting for a sales head to approve",
      tone: "warning",
      cta: null,
    });
    expect(next(FIXTURES.pending, { access: { ...FULL, canApproveQuote: false } }).cta).toBeNull();
  });
  it("7: raise the advance invoice, collect it, or wait", () => {
    expect(next(FIXTURES.hold, { paymentSlotBlock: true })).toMatchObject({
      stepNumber: 7,
      label: `Next: raise the ${BOOKING_ADVANCE_PCT}% advance invoice`,
      cta: { href: "#step-7" },
    });
    expect(next(FIXTURES.invoiced, { paymentSlotBlock: true, hasCollectibleInvoice: true, canCreatePaymentLink: true })).toMatchObject({
      label: "Next: collect the advance",
      cta: { text: "Send payment link", href: "#step-7" },
    });
    expect(next(FIXTURES.invoiced, { hasCollectibleInvoice: true })).toMatchObject({ label: "Waiting for the advance", cta: null });
  });
  it("7: advance paid but slot not blocked -> block the slot (part-paid or fully paid)", () => {
    // Part-paid: the invoice is still collectible, but blocking comes first.
    expect(
      next(FIXTURES.invoiced, {
        paymentSlotBlock: true,
        slotInvoiceRaised: true,
        slotCanBlock: true,
        slotBlocked: false,
        hasCollectibleInvoice: true,
        canCreatePaymentLink: true,
      }),
    ).toMatchObject({ stepNumber: 7, label: "Next: block the slot", cta: { text: "Block slot", href: "#step-7" } });
    // Fully paid: no longer collectible, and the invoice must not be "raised" again.
    expect(
      next(FIXTURES.invoiced, { paymentSlotBlock: true, slotInvoiceRaised: true, slotCanBlock: true, slotBlocked: false, hasCollectibleInvoice: false }),
    ).toMatchObject({ label: "Next: block the slot" });
  });
  it("7: invoice raised but unpaid -> collect, never raise again", () => {
    expect(
      next(FIXTURES.invoiced, { paymentSlotBlock: true, slotInvoiceRaised: true, slotCanBlock: false, hasCollectibleInvoice: true, canCreatePaymentLink: true }),
    ).toMatchObject({ label: "Next: collect the advance" });
    expect(
      next(FIXTURES.invoiced, { paymentSlotBlock: true, slotInvoiceRaised: true, slotCanBlock: false, hasCollectibleInvoice: false }),
    ).toMatchObject({ label: "Waiting for the advance", cta: null });
  });
  it("7: slot already blocked -> collect the rest or wait", () => {
    expect(
      next(FIXTURES.hold, { paymentSlotBlock: true, slotInvoiceRaised: true, slotCanBlock: true, slotBlocked: true, hasCollectibleInvoice: true, canCreatePaymentLink: true }),
    ).toMatchObject({ label: "Next: collect the advance" });
  });
  it("8: schedule the handover; destructive when overdue", () => {
    expect(next(FIXTURES.confirmed)).toMatchObject({ stepNumber: 8, label: "Next: schedule the handover", tone: "primary", cta: { href: "#step-8" } });
    expect(next(FIXTURES.overdue)).toMatchObject({ label: "Next: schedule the handover", tone: "destructive" });
  });
  it("all done", () => {
    expect(next(FIXTURES.allDone)).toEqual({ stepNumber: null, label: "All 8 steps done", cta: null, tone: "success" });
  });
  it("a read-only viewer never gets a button", () => {
    for (const input of Object.values(FIXTURES)) {
      expect(next(input, { access: NONE, paymentSlotBlock: false, canCreatePaymentLink: false }).cta).toBeNull();
    }
  });
  it("out of scope / no access: an info line, no button", () => {
    const other = base({ plan: planned, liveQuote: quote({ status: "PENDING_APPROVAL" }), access: { quotes: true, bookings: true, quoteInScope: false } });
    const a = next(other, { flags: { quoteReturned: false, handoverOverdue: false, quoteOutOfScope: true, bookingOutOfScope: false } });
    expect(a.cta).toBeNull();
    expect(a.tone).toBe("muted");
    expect(next(FIXTURES.noAccess).cta).toBeNull();
  });
  it("labels never carry an amount", () => {
    for (const input of Object.values(FIXTURES)) expect(next(input).label).not.toMatch(/₹|Rs\.?\s?\d/);
  });
  it("a LOST lead: a closed-state line, no step number and no button, whatever the step", () => {
    const closed = { stepNumber: null, label: LOST_LEAD_NEXT_LABEL, cta: null, tone: "muted" };
    // The production case: requirements done, Step 3 next ("choose vendors") must not show.
    expect(next(base(), { leadStatus: "LOST" })).toEqual(closed);
    for (const input of Object.values(FIXTURES)) {
      expect(next(input, { leadStatus: "LOST" })).toEqual(closed);
      expect(next(input, { leadStatus: "LOST", access: NONE })).toEqual(closed);
    }
  });
  it("a LOST lead keeps its steps viewable: only the next-action line changes", () => {
    const j = computeLeadJourney(base());
    expect(j.steps).toHaveLength(8);
    expect(j.steps[2]).toMatchObject({ key: "vendors", status: "current" });
  });
  it("WON and every other status behave exactly as with no status", () => {
    for (const status of ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON", null, undefined]) {
      for (const input of Object.values(FIXTURES)) {
        expect(next(input, { leadStatus: status })).toEqual(next(input));
      }
    }
    expect(next(base(), { leadStatus: "WON" })).toMatchObject({ stepNumber: 3, label: "Next: choose vendors" });
    expect(next(FIXTURES.allDone, { leadStatus: "WON" })).toEqual({ stepNumber: null, label: "All 8 steps done", cta: null, tone: "success" });
  });
});

describe("planVendorsEstimate", () => {
  const plan = (over: Partial<LeadPlanDTO> = {}): LeadPlanDTO => ({
    id: "p",
    leadId: "l",
    vendorsStatus: "SELECTED",
    vendorsSavedAt: null,
    vendorsSavedById: null,
    menuStatus: null,
    foodMode: null,
    foodPackageId: null,
    foodPackageLabel: null,
    foodPerPlateOverride: null,
    cateringPackageId: null,
    menuNotes: null,
    customerNotes: null,
    hallRate: null,
    hallHours: null,
    menuSavedAt: null,
    menuSavedById: null,
    updatedAt: "",
    vendors: [
      { id: "a", vendorPackageId: "pa", category: "decor", name: "Stage", vendorName: null, unitPrice: 20000, priceUnit: "PER_EVENT", qty: 2, minPax: null },
      { id: "b", vendorPackageId: "pb", category: "photography", name: "Candid per guest", vendorName: null, unitPrice: 100, priceUnit: "PER_PLATE", qty: null, minPax: 150 },
    ],
    ...over,
  });
  it("sums unit price × qty, per-plate lines at the guest count but never below min pax", () => {
    expect(planVendorsEstimate(plan(), 100)).toBe(2 * 20000 + 150 * 100);
    expect(planVendorsEstimate(plan(), 300)).toBe(2 * 20000 + 300 * 100);
    expect(planVendorsEstimate(plan(), null)).toBe(2 * 20000 + 150 * 100);
  });
  it("null when there is no plan, vendors are not needed / undecided, or nothing is chosen", () => {
    expect(planVendorsEstimate(null, 100)).toBeNull();
    expect(planVendorsEstimate(plan({ vendorsStatus: "NOT_NEEDED" }), 100)).toBeNull();
    expect(planVendorsEstimate(plan({ vendorsStatus: null }), 100)).toBeNull();
    expect(planVendorsEstimate(plan({ vendors: [] }), 100)).toBeNull();
  });
  it("leaves out Step 4's food-service rows (catering, live counters, cakes)", () => {
    const withFood = plan();
    withFood.vendors = [
      ...withFood.vendors,
      { id: "c", vendorPackageId: "pc", category: "live_stalls", name: "Chaat counter", vendorName: null, unitPrice: 15000, priceUnit: "PER_EVENT", qty: 1, minPax: null },
      { id: "d", vendorPackageId: "pd", category: "catering", name: "Caterer", vendorName: null, unitPrice: 500, priceUnit: "PER_PLATE", qty: null, minPax: null },
    ];
    expect(planVendorsEstimate(withFood, 100)).toBe(2 * 20000 + 150 * 100);
    expect(planVendorsEstimate(plan({ vendors: withFood.vendors.slice(2) }), 100)).toBeNull();
  });
});

describe("stepVendors", () => {
  const rows = [{ category: "decor" }, { category: "Catering" }, { category: "Live Stalls" }, { category: "cakes" }, { category: "photography" }];
  it("splits plan rows between Step 3 and Step 4 by category", () => {
    expect(stepVendors(rows, "vendors").map((r) => r.category)).toEqual(["decor", "photography"]);
    expect(stepVendors(rows, "food").map((r) => r.category)).toEqual(["Catering", "Live Stalls", "cakes"]);
  });
});

describe("formatEventDay", () => {
  it("prints the India calendar day, whatever the runtime's timezone", () => {
    // The edit form stores IST midnight: 3 May 2027 00:00 IST = 2 May 18:30 UTC.
    expect(formatEventDay(new Date("2027-05-02T18:30:00.000Z"))).toBe("03 May 2027");
    expect(formatEventDay("2027-09-14T00:00:00.000Z")).toBe("14 Sep 2027");
    expect(formatEventDay(null)).toBeNull();
    expect(formatEventDay("not a date")).toBeNull();
  });
});

describe("legacyCoverage — old quotes predate the food split", () => {
  it("a cake or live-counter line still counts as vendors chosen", () => {
    expect(legacyCoverage({ packageLines: [{ vendorPackageId: "p1", category: "cakes" }] }).vendors).toBe(true);
    expect(legacyCoverage({ packageLines: [{ vendorPackageId: "p1", category: "live_stalls" }] }).vendors).toBe(true);
    expect(legacyCoverage({ packageLines: [{ vendorPackageId: "p1", category: "catering" }] }).vendors).toBe(false);
  });
});

describe("Step 4 note for hall-only plans", () => {
  it("shows the hall charge and food vendors when saved", () => {
    const j = computeLeadJourney(
      base({ plan: { vendorsStatus: "NOT_NEEDED", menuStatus: "NOT_NEEDED", hallRate: 7999, hallHours: 5, foodVendorCount: 2 } }),
    );
    expect(j.steps[3].note).toBe("Hall only · ₹7,999/hr × 5 h + 2 food vendor packages");
  });
});

describe("istDayKey — the quotation pre-fill's event date", () => {
  it("gives the India calendar day the lead shows, not the UTC day before", () => {
    // Picked as 3 May 2027 in an IST browser: stored as 2 May 18:30 UTC.
    expect(istDayKey(new Date("2027-05-02T18:30:00.000Z"))).toBe("2027-05-03");
    // A date stored at UTC midnight (imports) stays on its day.
    expect(istDayKey(new Date("2027-05-03T00:00:00.000Z"))).toBe("2027-05-03");
  });
});

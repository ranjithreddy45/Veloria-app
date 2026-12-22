import { describe, expect, it } from "vitest";
import {
  wonInWindow,
  addDays,
  awayPendingSince,
  flagRaisedAt,
  followUpDeadline,
  inr,
  isUnderCovered,
  istShortDate,
  latest,
  overdueFrom,
  pickAttendanceDecider,
  recordedTotal,
  safeName,
  statusName,
  wonNoPaymentSince,
} from "./rules";
import { leadFixOwner } from "./lead-owner";

const at = (s: string) => new Date(s);

describe("invoice marked Paid but not covered", () => {
  it("adds up recorded payments, Decimal-like or numbers", () => {
    expect(recordedTotal([{ amount: "1000.50" }, { amount: 2000 }, { amount: { toString: () => "0.5" } }])).toBeCloseTo(3001);
    expect(recordedTotal([])).toBe(0);
  });
  it("is short only by more than ₹1", () => {
    expect(isUnderCovered(100_000, 99_999.5)).toBe(false);
    expect(isUnderCovered(100_000, 99_999)).toBe(false);
    expect(isUnderCovered(100_000, 99_998.99)).toBe(true);
    expect(isUnderCovered(100_000, 0)).toBe(true);
    expect(isUnderCovered(100_000, 120_000)).toBe(false);
  });
  it("a zero-value invoice is never short", () => {
    expect(isUnderCovered(0, 0)).toBe(false);
  });
});

describe("Won with no payment", () => {
  it("becomes a problem 7 days after the won date", () => {
    expect(wonNoPaymentSince(at("2026-12-01T10:00:00Z"))).toEqual(at("2026-12-08T10:00:00Z"));
  });
  it("no won date = skipped, never guessed", () => {
    expect(wonNoPaymentSince(null)).toBeNull();
    expect(wonNoPaymentSince(undefined)).toBeNull();
  });
});

describe("overdue with no follow-up", () => {
  it("a step due on an India day is overdue from the next India midnight", () => {
    // 16 Dec 00:00 IST = 15 Dec 18:30 UTC
    expect(overdueFrom("2026-12-15")).toEqual(at("2026-12-15T18:30:00Z"));
  });
  it("3 quiet days count from becoming overdue when nobody did anything since", () => {
    const overdue = overdueFrom("2026-12-15");
    expect(followUpDeadline(overdue, null)).toEqual(addDays(overdue, 3));
    // A note before it fell due doesn't count as following up the overdue payment.
    expect(followUpDeadline(overdue, at("2026-12-10T05:00:00Z"))).toEqual(addDays(overdue, 3));
  });
  it("a later follow-up restarts the 3 days", () => {
    const overdue = overdueFrom("2026-12-01");
    const note = at("2026-12-20T06:00:00Z");
    expect(followUpDeadline(overdue, note)).toEqual(at("2026-12-23T06:00:00Z"));
  });
  it("latest picks the newest moment and ignores gaps", () => {
    expect(latest(null, at("2026-12-01T00:00:00Z"), undefined, at("2026-12-03T00:00:00Z"))).toEqual(at("2026-12-03T00:00:00Z"));
    expect(latest(null, undefined)).toBeNull();
  });
});

describe("attendance timing", () => {
  const base = { checkInAt: at("2026-12-23T03:30:00Z"), checkOutAt: at("2026-12-23T12:30:00Z"), createdAt: at("2026-12-23T03:30:01Z") };
  it("an away check-in waits from the check-in", () => {
    expect(awayPendingSince({ ...base, visitType: "FIELD" })).toEqual(base.checkInAt);
  });
  it("an office check-in that went away at check-out waits from the check-out", () => {
    expect(awayPendingSince({ ...base, visitType: "OFFICE" })).toEqual(base.checkOutAt);
    expect(awayPendingSince({ ...base, visitType: "OFFICE", checkOutAt: null })).toEqual(base.checkInAt);
  });
  it("an away day already decided at check-in that went away again at a later check-out waits from the check-out", () => {
    const decided = at("2026-12-23T05:00:00Z");
    expect(awayPendingSince({ ...base, visitType: "FIELD", awayDecidedAt: decided })).toEqual(base.checkOutAt);
    // Decided after the check-out (or no check-out yet): still the check-in.
    expect(awayPendingSince({ ...base, visitType: "FIELD", awayDecidedAt: at("2026-12-23T13:00:00Z") })).toEqual(base.checkInAt);
    expect(awayPendingSince({ ...base, visitType: "FIELD", awayDecidedAt: decided, checkOutAt: null })).toEqual(base.checkInAt);
    expect(awayPendingSince({ ...base, visitType: "FIELD", awayDecidedAt: null })).toEqual(base.checkInAt);
  });
  it("a hand-entered day is flagged at its latest manual-mark log, else its last change", () => {
    const r = { markedById: "hr", checkInAt: at("2026-12-10T03:30:00Z"), createdAt: at("2026-12-10T03:30:00Z") };
    expect(flagRaisedAt({ ...r, updatedAt: at("2026-12-21T09:00:00Z"), manualMarkAt: at("2026-12-20T09:00:00Z") })).toEqual(at("2026-12-20T09:00:00Z"));
    expect(flagRaisedAt({ ...r, updatedAt: at("2026-12-21T09:00:00Z"), manualMarkAt: null })).toEqual(at("2026-12-21T09:00:00Z"));
    expect(flagRaisedAt({ ...r, updatedAt: null, manualMarkAt: null })).toEqual(r.createdAt);
    // A log never moves an ordinary punch's clock.
    expect(flagRaisedAt({ markedById: null, checkInAt: base.checkInAt, createdAt: base.createdAt, manualMarkAt: at("2026-12-25T00:00:00Z") })).toEqual(base.checkInAt);
  });
  it("a hand-entered day is flagged when saved; a punch at check-in", () => {
    expect(flagRaisedAt({ markedById: "hr", checkInAt: at("2026-12-20T03:30:00Z"), createdAt: at("2026-12-22T09:00:00Z") })).toEqual(at("2026-12-22T09:00:00Z"));
    expect(flagRaisedAt({ markedById: null, checkInAt: base.checkInAt, createdAt: base.createdAt })).toEqual(base.checkInAt);
    expect(flagRaisedAt({ markedById: null, checkInAt: null, createdAt: base.createdAt })).toEqual(base.createdAt);
  });
});

describe("who decides a punch", () => {
  const people = { hrHeadIds: ["meghana"], managementIds: ["venkat", "rajitha", "ceo"] };
  it("an ordinary person's punch goes to the HR Head", () => {
    expect(pickAttendanceDecider({ ...people, subjectUserId: "amrutha", markedById: null, subjectIsApprover: false })).toBe("meghana");
  });
  it("goes to the reporting manager when they can review it", () => {
    expect(pickAttendanceDecider({ ...people, subjectUserId: "amrutha", markedById: null, subjectIsApprover: false, reviewingManagerId: "nickson" })).toBe("nickson");
  });
  it("the HR Head's own goes to Management, Management before the CEO", () => {
    expect(pickAttendanceDecider({ ...people, subjectUserId: "meghana", markedById: null, subjectIsApprover: true, reviewingManagerId: "x" })).toBe("venkat");
  });
  it("a Management person's own goes to the other Management person", () => {
    expect(pickAttendanceDecider({ ...people, subjectUserId: "venkat", markedById: null, subjectIsApprover: true })).toBe("rajitha");
  });
  it("whoever entered the day by hand can't check it", () => {
    expect(pickAttendanceDecider({ ...people, subjectUserId: "amrutha", markedById: "meghana", subjectIsApprover: false })).toBe("venkat");
    expect(pickAttendanceDecider({ ...people, subjectUserId: "amrutha", markedById: "nickson", subjectIsApprover: false, reviewingManagerId: "nickson" })).toBe("meghana");
  });
  it("no HR Head = Management; nobody = null", () => {
    expect(pickAttendanceDecider({ hrHeadIds: [], managementIds: ["venkat"], subjectUserId: "a", markedById: null, subjectIsApprover: false })).toBe("venkat");
    expect(pickAttendanceDecider({ hrHeadIds: [], managementIds: [], subjectUserId: "a", markedById: null, subjectIsApprover: false })).toBeNull();
    expect(pickAttendanceDecider({ hrHeadIds: ["m"], managementIds: ["v"], subjectUserId: "v", markedById: null, subjectIsApprover: true })).toBeNull();
  });
});

describe("lead fix owner", () => {
  const active = new Set(["nayana"]);
  it("the owner while they can log in, else the fallback", () => {
    expect(leadFixOwner("nayana", active, "head")).toBe("nayana");
    expect(leadFixOwner("divya", active, "head")).toBe("head");
    expect(leadFixOwner(null, active, "head")).toBe("head");
    expect(leadFixOwner(null, active, null)).toBeNull();
  });
});

describe("labels", () => {
  it("masks a lead named after a phone number", () => {
    expect(safeName({ firstName: "9876543210", lastName: null })).toBe("Caller ••••3210");
    expect(safeName(null, "Phone Lead — +91 98765 43210")).toBe("Phone Lead — ••••3210");
  });
  it("uses the contact's name, then company, then title", () => {
    expect(safeName({ firstName: "Asha", lastName: "Rao", company: "X" }, "T")).toBe("Asha Rao");
    expect(safeName({ firstName: null, lastName: null, company: "Acme" }, "T")).toBe("Acme");
    expect(safeName(null, "Wedding enquiry")).toBe("Wedding enquiry");
    expect(safeName(null, null)).toBe("Lead");
  });
  it("formats money and dates the Indian way", () => {
    expect(inr(145000.4)).toBe("₹1,45,000");
    expect(istShortDate(at("2026-12-11T20:00:00Z"))).toBe("12 Dec"); // 01:30 IST next day
    expect(statusName("PROPOSAL_SENT")).toBe("Proposal sent");
  });
});

describe("wonInWindow (owner: Won, no payment only from 1 Oct 2026 IST)", () => {
  it("counts wins from 1 Oct 2026 00:00 India time", () => {
    expect(wonInWindow(new Date("2026-09-30T18:30:00.000Z"))).toBe(true);
    expect(wonInWindow(new Date("2026-11-15T10:00:00.000Z"))).toBe(true);
  });
  it("leaves out earlier wins and unknown dates", () => {
    expect(wonInWindow(new Date("2026-09-30T18:29:59.000Z"))).toBe(false);
    expect(wonInWindow(new Date("2026-06-01T00:00:00.000Z"))).toBe(false);
    expect(wonInWindow(null)).toBe(false);
  });
});

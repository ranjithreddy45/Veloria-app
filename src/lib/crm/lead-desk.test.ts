import { describe, expect, it } from "vitest";

import { deskEventType, deskHeadline, deskInitials, deskMoney, deskOverdue, deskQueuePlace, deskTabFrom, isDeskTab } from "./lead-desk";

describe("deskTabFrom", () => {
  it("opens Overview unless the address names a tab", () => {
    expect(deskTabFrom(undefined)).toBe("overview");
    expect(deskTabFrom("")).toBe("overview");
    expect(deskTabFrom("nonsense")).toBe("overview");
    expect(deskTabFrom("booking")).toBe("booking");
    expect(deskTabFrom(["calls", "booking"])).toBe("calls");
  });

  it("knows its own tabs", () => {
    expect(isDeskTab("files")).toBe(true);
    expect(isDeskTab("Files")).toBe(false);
    expect(isDeskTab(3)).toBe(false);
  });
});

describe("deskQueuePlace", () => {
  const ids = ["a", "b", "c"];

  it("places a due lead among the due follow-ups", () => {
    expect(deskQueuePlace(ids, "a")).toEqual({ total: 3, position: 1, prevId: null, nextId: "b" });
    expect(deskQueuePlace(ids, "b")).toEqual({ total: 3, position: 2, prevId: "a", nextId: "c" });
    expect(deskQueuePlace(ids, "c")).toEqual({ total: 3, position: 3, prevId: "b", nextId: null });
  });

  it("sends a lead outside the list to the first due one", () => {
    expect(deskQueuePlace(ids, "z")).toEqual({ total: 3, position: null, prevId: null, nextId: "a" });
  });

  it("offers nothing when nothing is due", () => {
    expect(deskQueuePlace([], "a")).toEqual({ total: 0, position: null, prevId: null, nextId: null });
  });
});

describe("deskHeadline", () => {
  it("drops the word Next and starts with a capital", () => {
    expect(deskHeadline("Next: add the slot")).toBe("Add the slot");
    expect(deskHeadline("next:   create the quotation")).toBe("Create the quotation");
    expect(deskHeadline("Waiting for approval")).toBe("Waiting for approval");
    expect(deskHeadline("")).toBe("");
  });
});

describe("deskMoney", () => {
  it("has nothing to show without a total", () => {
    expect(deskMoney(0, 0, 30)).toBeNull();
    expect(deskMoney(Number.NaN, 10, 30)).toBeNull();
  });

  it("asks for the rest of the advance first", () => {
    const m = deskMoney(360000, 60000, 30)!;
    expect(m.advanceTarget).toBe(108000);
    expect(m.advanceDue).toBe(48000);
    expect(m.balanceDue).toBe(300000);
    expect(m.stage).toBe("advance");
    expect(m.paidPart).toBeCloseTo(1 / 6);
    expect(m.advancePart).toBeCloseTo(0.3);
  });

  it("moves to the balance once the advance is in, with the rupee of rounding the slot rule allows", () => {
    expect(deskMoney(259600, 77880, 30)!.stage).toBe("balance");
    const short = deskMoney(259600, 77879.4, 30)!;
    expect(short.stage).toBe("balance");
    expect(short.advanceDue).toBe(0);
    expect(deskMoney(259600, 40000, 30)!.advanceDue).toBe(37880);
  });

  it("says paid when everything is in, and never shows a bar past full", () => {
    const m = deskMoney(100000, 120000, 30)!;
    expect(m.stage).toBe("paid");
    expect(m.balanceDue).toBe(0);
    expect(m.paidPart).toBe(1);
  });

  it("treats a missing payment as nothing paid", () => {
    expect(deskMoney(100000, Number.NaN, 30)!.advanceDue).toBe(30000);
  });
});

describe("deskInitials", () => {
  it("takes the first and last name", () => {
    expect(deskInitials("Ananya Rao")).toBe("AR");
    expect(deskInitials("  janardhan   kumar ")).toBe("JK");
    expect(deskInitials("Rakesh")).toBe("RA");
    expect(deskInitials("Ananya Rao (demo)")).toBe("AR");
    expect(deskInitials("Rao & Sons")).toBe("RS");
    expect(deskInitials("")).toBe("?");
    expect(deskInitials("98450")).toBe("?");
  });
});

describe("deskOverdue", () => {
  const now = new Date("2026-12-30T10:00:00.000Z");
  it("is late only once the moment has passed", () => {
    expect(deskOverdue(new Date("2026-12-30T09:59:00.000Z"), now)).toBe(true);
    expect(deskOverdue(new Date("2026-12-30T10:00:00.000Z"), now)).toBe(false);
    expect(deskOverdue(new Date("2026-12-31T04:00:00.000Z"), now)).toBe(false);
    expect(deskOverdue(null, now)).toBe(false);
  });
});

describe("deskEventType", () => {
  it("leaves the team's own wording alone", () => {
    expect(deskEventType("Birthday Party")).toBe("Birthday Party");
    expect(deskEventType("Wedding + Reception")).toBe("Wedding + Reception");
    expect(deskEventType("Sangeet / Mehendi / Haldi")).toBe("Sangeet / Mehendi / Haldi");
    expect(deskEventType("Conference / town hall (corporate)")).toBe("Conference / town hall (corporate)");
  });

  it("raises only the first letter of a value typed in small letters", () => {
    expect(deskEventType("other")).toBe("Other");
    expect(deskEventType("  birthday celebration ")).toBe("Birthday celebration");
  });

  it("turns a code into words", () => {
    expect(deskEventType("RECEPTION")).toBe("Reception");
    expect(deskEventType("CORPORATE_EVENT")).toBe("Corporate event");
  });

  it("has nothing to show for an empty value", () => {
    expect(deskEventType(null)).toBeNull();
    expect(deskEventType("   ")).toBeNull();
  });
});

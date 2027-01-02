import { describe, expect, it } from "vitest";
import { eventGaps, handoverWords, type EventFacts } from "./event-gaps";

const ready: EventFacts = {
  confirmed: true, guestCount: 300, hasOperation: true, functionSheet: "LOCKED", openMandatoryTasks: 0, unassignedMandatoryTasks: 0,
  staff: 4, staffUnconfirmed: 0, vendors: 2, vendorsUnconfirmed: 0, kitchenPlan: "COMPLETED", hasMenu: true, openRequisitions: 0, openDispatches: 0, signedOff: true,
};
const empty: EventFacts = {
  ...ready, guestCount: 0, hasOperation: false, functionSheet: null, staff: 0, vendors: 0, kitchenPlan: null, hasMenu: false, signedOff: false,
};

describe("eventGaps", () => {
  it("finds nothing on an event that has everything", () => {
    expect(eventGaps(ready)).toEqual([]);
  });

  it("names what was never filled in, not only what is waiting", () => {
    expect(eventGaps(empty)).toEqual([
      "Guest count is missing", "No event plan has been created", "No menu saved", "No function sheet", "No staff assigned", "No vendors added", "No kitchen plan",
    ]);
  });

  it("counts what is still open", () => {
    expect(
      eventGaps({
        ...ready, functionSheet: "DRAFT", staffUnconfirmed: 1, vendorsUnconfirmed: 2, kitchenPlan: "PLANNED",
        openMandatoryTasks: 15, unassignedMandatoryTasks: 14, openRequisitions: 1, openDispatches: 2, signedOff: false,
      })
    ).toEqual([
      "Function sheet is still a draft", "1 staff member not confirmed", "2 vendors not confirmed", "Kitchen plan is not finished",
      "15 must-do tasks open, 14 with nobody assigned", "1 purchase request not received", "2 dispatches not delivered", "Not signed off",
    ]);
  });

  it("asks nothing of a date that is only on hold", () => {
    expect(eventGaps({ ...empty, confirmed: false })).toEqual([]);
  });
});

describe("handoverWords", () => {
  it("says where the handover stands", () => {
    const h = (status: string, scheduledAt: string | null = null, late = false) => handoverWords({ status, scheduledAt, late });
    expect(handoverWords(null)).toBe("No handover meeting recorded");
    expect(h("PENDING", null, true)).toBe("Not scheduled yet, past its 24-hour limit");
    expect(h("PENDING")).toBe("Not scheduled yet");
    expect(h("SCHEDULED", "5 Jan 2027, 4:00 PM")).toBe("Planned for 5 Jan 2027, 4:00 PM");
    expect(h("COMPLETED")).toBe("Done");
  });
});

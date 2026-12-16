import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/notify", () => ({ notifyAwait: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), isEmailConfigured: () => true }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp: vi.fn() }));

import { ALERTS_START, inSendingHours, missedStage, repEmailHtml, headEmailHtml } from "./follow-up-missed";
import { istAt } from "./follow-up-time";

const MIN = 60_000;
const due = istAt("2026-12-18", 17, 0); // after ALERTS_START

describe("missedStage", () => {
  it("waits 30 minutes, then alerts the rep, then escalates at 3 hours", () => {
    expect(missedStage(due, new Date(due.getTime() + 29 * MIN), null)).toBe("none");
    expect(missedStage(due, new Date(due.getTime() + 30 * MIN), null)).toBe("rep");
    expect(missedStage(due, new Date(due.getTime() + 179 * MIN), null)).toBe("rep");
    expect(missedStage(due, new Date(due.getTime() + 180 * MIN), null)).toBe("escalate");
  });

  it("a call or note from an hour before the due time counts as handled", () => {
    const now = new Date(due.getTime() + 60 * MIN);
    expect(missedStage(due, now, new Date(due.getTime() - 59 * MIN))).toBe("none");
    expect(missedStage(due, now, new Date(due.getTime() + 40 * MIN))).toBe("none");
    // A call made the day before does not.
    expect(missedStage(due, now, new Date(due.getTime() - 24 * 60 * MIN))).toBe("rep");
  });

  it("never alerts the old backlog or anything over a day late", () => {
    const old = new Date(ALERTS_START.getTime() - MIN);
    expect(missedStage(old, new Date(old.getTime() + 60 * MIN), null)).toBe("none");
    expect(missedStage(due, new Date(due.getTime() + 25 * 60 * MIN), null)).toBe("none");
  });
});

describe("sending hours", () => {
  it("only 9 am to 9 pm India time", () => {
    expect(inSendingHours(istAt("2026-12-18", 8, 59))).toBe(false);
    expect(inSendingHours(istAt("2026-12-18", 9, 0))).toBe(true);
    expect(inSendingHours(istAt("2026-12-18", 20, 59))).toBe(true);
    expect(inSendingHours(istAt("2026-12-18", 21, 0))).toBe(false);
  });
});

describe("emails", () => {
  const lead = {
    id: "L1",
    name: "Asha <b>K</b>",
    followUp: due,
    due,
    eventType: "Wedding",
    owner: { id: "U1", name: "Sunitha F", email: "s@example.com", phone: null },
  };
  it("rep email lists every lead with its time and escapes names", () => {
    const html = repEmailHtml("Sunitha F", [lead, { ...lead, id: "L2", name: "Ravi" }]);
    expect(html).toContain("Hi Sunitha");
    expect(html).toContain("Asha &lt;b&gt;K&lt;/b&gt;");
    expect(html).toContain("18 Dec 2026, 5:00 PM");
    expect(html).toContain("/leads/L2");
    expect(html).toContain("These clients were");
  });
  it("head email shows owner and due time", () => {
    const html = headEmailHtml([lead]);
    expect(html).toContain("Sunitha F");
    expect(html).toContain("This follow-up is more than 3 hours overdue");
  });
});

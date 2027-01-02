import { afterEach, describe, expect, it, vi } from "vitest";
import { leadEditSchema, leadSchema, normalizeLeadSlot } from "./lead.schema";
import { contactSchema } from "./contact.schema";
import { ENQUIRY_SOURCES } from "@/lib/enquiry-source";

const base = { title: "Wedding enquiry", contactId: "c1" };
const lastYear = new Date(new Date().getFullYear() - 1, 0, 15);

describe("lead schemas — past event date", () => {
  it("create still refuses a past event date", () => {
    expect(leadSchema.safeParse({ ...base, eventDate: lastYear }).success).toBe(false);
  });

  it("edit accepts a past event date so an old lead can still be saved", () => {
    expect(leadEditSchema.safeParse({ ...base, eventDate: lastYear }).success).toBe(true);
  });

  it("edit accepts a cleared event date", () => {
    expect(leadEditSchema.safeParse({ ...base, eventDate: null }).success).toBe(true);
  });

  it("edit accepts an imported slot that is not Lunch/Dinner", () => {
    expect(leadEditSchema.safeParse({ ...base, slot: "Full day" }).success).toBe(true);
  });
});

describe("leadSchema: an event today is accepted, by India's day", () => {
  afterEach(() => void vi.useRealTimers());
  const accepts = (eventDate: unknown) => leadSchema.safeParse({ ...base, eventDate }).success;

  it.each([
    ["00:10", "2027-02-13T18:40:00Z"],
    ["10:00", "2027-02-14T04:30:00Z"],
    ["23:50", "2027-02-14T18:20:00Z"],
  ])("at %s India time on 14 Feb", (_label, now) => {
    vi.useFakeTimers({ now: new Date(now) });
    expect(accepts(new Date("2027-02-13T18:30:00Z"))).toBe(true); // today, India midnight (the calendar picker)
    expect(accepts("2027-02-14")).toBe(true); // today, UTC midnight
    expect(accepts(new Date("2027-02-14T18:30:00Z"))).toBe(true); // tomorrow
    expect(accepts(new Date("2027-02-12T18:30:00Z"))).toBe(false); // yesterday, India midnight
    expect(accepts("2027-02-13")).toBe(false); // yesterday, UTC midnight
  });

  it("refuses an unreadable date without throwing, and still takes a blank one", () => {
    expect(accepts(new Date("nonsense"))).toBe(false);
    expect(accepts("nonsense")).toBe(false);
    expect(accepts(null)).toBe(true);
    expect(accepts(undefined)).toBe(true);
  });
});

describe("normalizeLeadSlot", () => {
  it("maps imported spellings onto the form's options", () => {
    expect(normalizeLeadSlot("lunch")).toBe("Lunch");
    expect(normalizeLeadSlot(" Afternoon ")).toBe("Lunch");
    expect(normalizeLeadSlot("DINNER")).toBe("Dinner");
    expect(normalizeLeadSlot("evening")).toBe("Dinner");
  });

  it("keeps anything else as stored and treats empty as empty", () => {
    expect(normalizeLeadSlot("Full day")).toBe("Full day");
    expect(normalizeLeadSlot(null)).toBe("");
    expect(normalizeLeadSlot(undefined)).toBe("");
  });
});

describe("contactSchema — enquiry source", () => {
  it.each(ENQUIRY_SOURCES)("accepts every channel the form offers: %s", (src) => {
    expect(contactSchema.safeParse({ firstName: "Asha", phone: "9845012345", enquirySource: src }).success).toBe(true);
  });

  it("still refuses an unknown channel", () => {
    expect(contactSchema.safeParse({ firstName: "Asha", phone: "9845012345", enquirySource: "TV" }).success).toBe(false);
  });
});

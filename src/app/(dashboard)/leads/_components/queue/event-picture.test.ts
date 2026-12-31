import { describe, expect, it } from "vitest";
import { EVENT_TYPES } from "@/lib/constants";
import { eventPictureIndex, shortDay } from "./event-picture";

describe("eventPictureIndex", () => {
  it("gives every standard event type its kind of picture", () => {
    const expected: Record<string, number> = {
      Anniversary: 0, "Baby Shower": 4, "Bachelor Party": 3, "Birthday Party": 3, "Cocktail Party": 3, Conference: 5,
      "Corporate Event": 5, "Corporate Party": 5, Engagement: 1, "Fresher Party": 3, "Get-together": 3, Haldi: 1,
      "Kids Party": 3, Mehandi: 1, "Naming Ceremony": 4, "New Year Party": 3, "Pre-Wedding Shoot": 0, Reception: 2,
      Sangeet: 1, Seminar: 5, "Team Outing": 5, Wedding: 0, Other: 5,
    };
    for (const t of EVENT_TYPES) expect([t, eventPictureIndex(t)]).toEqual([t, expected[t]]);
  });
  it("reads free text in any case", () => {
    expect(eventPictureIndex("WEDDING RECEPTION")).toBe(2);
    expect(eventPictureIndex("Aarav's 1st bday")).toBe(3);
    expect(eventPictureIndex("Wedding Anniversary")).toBe(0);
    expect(eventPictureIndex("mehendi night")).toBe(1);
    expect(eventPictureIndex("House warming")).toBe(4);
    expect(eventPictureIndex("Griha Pravesh Puja")).toBe(4);
    expect(eventPictureIndex("engagement party")).toBe(1);
  });
  it("uses the wedding stage when the event is not known", () => {
    for (const t of [null, undefined, "", "xyz"]) expect(eventPictureIndex(t)).toBe(0);
  });
});

describe("shortDay", () => {
  const now = new Date("2026-12-31T06:00:00Z");
  it("leaves the year out for the coming season and the last few weeks", () => {
    expect(shortDay(new Date("2027-02-24T18:30:00Z"), now)).toBe("25 Feb");
    expect(shortDay(new Date("2026-12-20T00:00:00Z"), now)).toBe("20 Dec");
  });
  it("says the year when it is over 11 months away or well past", () => {
    expect(shortDay(new Date("2027-12-20T00:00:00Z"), now)).toBe("20 Dec 2027");
    expect(shortDay(new Date("2026-02-10T00:00:00Z"), now)).toBe("10 Feb 2026");
  });
});

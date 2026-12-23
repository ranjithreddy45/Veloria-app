import { describe, expect, it } from "vitest";
import { chatNote, eventDateOf, eventTypeOf, parseAiChat, toPushLead, yes } from "./schema";

const NOW = new Date("2026-12-23T06:00:00Z");
const parse = (body: Record<string, unknown>) => {
  const r = parseAiChat({ phone: "919876543210", ...body }, NOW);
  if (!r.ok) throw new Error("refused");
  return r.value;
};

describe("ai-chat: what the AI agent sends", () => {
  it("refuses only a missing or unusable phone", () => {
    for (const phone of [undefined, "", "$MobileNumber", "not provided", "12345"]) {
      expect(parseAiChat({ phone, name: "Asha" }, NOW).ok).toBe(false);
    }
    // AiSensy's doubled country code; a number that itself starts with 91 is left alone.
    for (const phone of ["91919876543210", "+91919876543210"]) {
      expect(parseAiChat({ phone }, NOW)).toMatchObject({ ok: true, value: { phone: "+919876543210" } });
    }
    expect(parseAiChat({ phone: "919187654321" }, NOW)).toMatchObject({ ok: true, value: { phone: "+919187654321" } });
    expect(parseAiChat({ phone: 919876543210 }, NOW)).toMatchObject({ ok: true, value: { phone: "+919876543210" } });
  });

  it("treats a model's 'no answer' as blank", () => {
    for (const v of ["", "N/A", "unknown", "Not provided", "not yet decided", "null", "{{guests}}", "$Name", "-", null, {}, []]) {
      const p = parse({ name: v, event_type: v, event_date: v, guests: v, area: v, summary: v });
      expect(p).toMatchObject({ name: undefined, eventType: undefined, eventDate: undefined, guestCount: undefined, area: undefined });
    }
  });

  it("reads a date only when the day is certain", () => {
    const cases: [string, string | undefined][] = [
      ["2027-02-14", "2027-02-14"],
      ["2027-02-14T18:30:00", "2027-02-14"],
      ["14/02/2027", "2027-02-14"],
      ["14th February 2027", "2027-02-14"],
      ["Sunday, 14th of February 2027", "2027-02-14"],
      ["February 14, 2027", "2027-02-14"],
      ["20 Jan", "2027-01-20"],
      ["30 Dec", "2026-12-30"],
      ["31 February 2027", undefined],
      ["2024-02-14", undefined], // the model's wrong year
      ["next month", undefined],
      ["February 2027", undefined],
      ["14/02", undefined],
      ["12 or 13 February 2027", undefined],
    ];
    for (const [raw, want] of cases) expect([raw, eventDateOf(raw, NOW)]).toEqual([raw, want]);
  });

  it("accepts today in India even when UTC is still yesterday", () => {
    expect(eventDateOf("2026-12-24", new Date("2026-12-23T20:00:00Z"))).toBe("2026-12-24");
  });

  it("keeps the customer's words when a value is not certain", () => {
    const p = parse({ event_date: "sometime in February", guests: "250 to 300", area: "Hebbal", visit_day: "Saturday", summary: "Wants valet parking." });
    expect(p.guestCount).toBe(250);
    const note = chatNote(p);
    expect(note).toContain("Event date, as they said it: sometime in February");
    expect(note).toContain("Guests, as they said it: 250 to 300");
    expect(note).toContain("Area: Hebbal");
    expect(note).toContain("Wants to visit: Saturday");
    expect(note).toContain("Summary: Wants valet parking.");
  });

  it("names our event types when the words clearly mean one", () => {
    expect(eventTypeOf("wedding")).toBe("Wedding");
    expect(eventTypeOf("birthday")).toBe("Birthday Party");
    expect(eventTypeOf("Wedding ceremony")).toBe("Wedding");
    expect(eventTypeOf("corporate")).toBe("corporate"); // event or party? not ours to guess
    expect(eventTypeOf("thread ceremony")).toBe("thread ceremony");
  });

  it("asks for a person only on a clear yes, and keeps a reason only then", () => {
    for (const v of [true, 1, "true", "Yes", "Y"]) expect(yes(v)).toBe(true);
    for (const v of [false, "false", "no", "", null, undefined, "maybe"]) expect(yes(v)).toBe(false);
    expect(parse({ needs_person: "no", reason: "x" }).reason).toBeUndefined();
    expect(parse({ needs_person: "yes", reason: "Wants a discount" }).reason).toBe("Wants a discount");
  });

  it("becomes a WhatsApp lead that never asks for a welcome message", () => {
    const lead = toPushLead(parse({ name: "Asha", area: "Hebbal" }));
    expect(lead).toMatchObject({ source: "whatsapp_ai", leadSource: "WHATSAPP", name: "Asha", venue: "Hebbal" });
    expect(lead.consent).toBeUndefined();
  });
});

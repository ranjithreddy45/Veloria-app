import { describe, expect, it } from "vitest";
import { AUTO_LEAD_TITLE, leadDisplay } from "./lead-display-title";

describe("leadDisplay", () => {
  it("leads with the person for auto-generated ad titles", () => {
    expect(
      leadDisplay({ title: "google_ads Lead — Ashitha K", contactName: "Ashitha K", eventType: "Birthday Party" })
    ).toEqual({ primary: "Ashitha K", secondaryName: null, eventType: "Birthday Party", isAuto: true });
  });

  it("handles upper-case channels and a different contact name", () => {
    expect(leadDisplay({ title: "WEBSITE Lead — Michelle", contactName: "Michelle Rai", eventType: "Baby Shower" })).toEqual({
      primary: "Michelle",
      secondaryName: "Michelle Rai",
      eventType: "Baby Shower",
      isAuto: true,
    });
  });

  it("handles phone-number titles and does not repeat the number", () => {
    const d = leadDisplay({ title: "whatsapp Lead — 919071472192", contactName: "919071472192", phone: "+91 90714 72192" });
    expect(d.primary).toBe("919071472192");
    expect(d.isAuto).toBe(true);
    // The phone is the same number, so it is not offered as the second line.
    expect(d.secondaryName).toBeNull();
  });

  it("falls back to the phone, then email, when nothing else would show", () => {
    expect(leadDisplay({ title: "facebook_ads Lead — swathi k", contactName: "Swathi K", phone: "98450 12345" }).secondaryName).toBe(
      "98450 12345"
    );
    expect(
      leadDisplay({ title: "facebook_ads Lead — swathi k", contactName: "swathi k", email: "s@example.com" }).secondaryName
    ).toBe("s@example.com");
  });

  it("accepts en dash and spaced hyphen, multi-word channels", () => {
    expect(leadDisplay({ title: "Google Ads Lead – Ravi", contactName: "Ravi" }).primary).toBe("Ravi");
    expect(leadDisplay({ title: "SOCIAL_MEDIA Lead - Priya", contactName: "Priya" }).primary).toBe("Priya");
  });

  it("leaves hand-written titles alone", () => {
    expect(leadDisplay({ title: "Atul Birthday", contactName: "Atul", eventType: "Birthday" })).toEqual({
      primary: "Atul Birthday",
      secondaryName: "Atul",
      eventType: "Birthday",
      isAuto: false,
    });
    // A dash elsewhere is not the auto pattern.
    expect(leadDisplay({ title: "Dec wedding — 300 guests", contactName: "Kiran" }).primary).toBe("Dec wedding — 300 guests");
    expect(AUTO_LEAD_TITLE.test("Lead — Someone")).toBe(false);
  });

  it("never returns an empty first line", () => {
    expect(leadDisplay({ title: "", contactName: "Asha" }).primary).toBe("Asha");
    expect(leadDisplay({ title: "  ", contactName: "" }).primary).toBe("Untitled lead");
    expect(leadDisplay({ title: "website Lead —  ", contactName: "Nisha" }).primary).toBe("website Lead —");
  });

  it("does not repeat the contact when it equals the title", () => {
    expect(leadDisplay({ title: "Asha", contactName: "asha" }).secondaryName).toBeNull();
  });
});

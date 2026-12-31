import { describe, expect, it } from "vitest";
import { looksLikePhone, maskPhoneName } from "./lead-name-mask";

describe("maskPhoneName", () => {
  it("shows only the last 4 digits when the name is a phone number", () => {
    expect(maskPhoneName("9876543210")).toBe("Caller ••••3210");
    expect(maskPhoneName("+91 98765 43210")).toBe("Caller ••••3210");
    expect(maskPhoneName("+91-98765-43210")).toBe("Caller ••••3210");
    expect(maskPhoneName(" 080 2345 6789 ")).toBe("Caller ••••6789");
    expect(maskPhoneName("(080) 2345678")).toBe("Caller ••••5678");
  });

  it("leaves real names alone", () => {
    for (const n of ["Priya Sharma", "Asha", "Ravi K", "Mr. Gupta & Family", "Room 101", "Wedding 2027"]) {
      expect(maskPhoneName(n)).toBe(n);
    }
  });

  it("does not treat short numbers as phones", () => {
    expect(looksLikePhone("123456")).toBe(false);
    expect(maskPhoneName("123456")).toBe("123456");
    expect(looksLikePhone("1234567")).toBe(true);
  });

  it("masks a phone number inside a longer title, keeping the words", () => {
    expect(maskPhoneName("PHONE_INQUIRY Lead — +91 98765 43210")).toBe("PHONE_INQUIRY Lead — ••••3210");
    expect(maskPhoneName("Call from 9876543210 (missed)")).toBe("Call from ••••3210 (missed)");
    // dates and guest counts are not phones
    expect(maskPhoneName("Wedding 15-02-2027, 800 guests")).toBe("Wedding 15-02-2027, 800 guests");
  });

  it("passes empty values through", () => {
    expect(maskPhoneName("")).toBe("");
    expect(maskPhoneName(null)).toBeNull();
    expect(maskPhoneName(undefined)).toBeUndefined();
  });
});

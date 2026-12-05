import { describe, expect, it } from "vitest";
import { resolvePublicPayAmount } from "./public-pay-amount";

describe("resolvePublicPayAmount", () => {
  it("charges the exact balance when the full balance has 50+ paise", () => {
    expect(resolvePublicPayAmount(440632.5, 440632.5)).toEqual({ ok: true, pay: 440632.5 });
  });

  it("charges the exact balance when the page rounded it up to whole rupees", () => {
    expect(resolvePublicPayAmount(440633, 440632.5)).toEqual({ ok: true, pay: 440632.5 });
  });

  it("charges the exact balance when paise are below 50 (no stranded paise)", () => {
    expect(resolvePublicPayAmount(1000.4, 1000.4)).toEqual({ ok: true, pay: 1000.4 });
    expect(resolvePublicPayAmount(1000, 1000.4)).toEqual({ ok: true, pay: 1000.4 });
  });

  it("rounds a part payment to whole rupees", () => {
    expect(resolvePublicPayAmount(30000.4, 100000.75)).toEqual({ ok: true, pay: 30000 });
  });

  it("takes the whole balance when the part payment would leave under Rs 1", () => {
    expect(resolvePublicPayAmount(99.7, 100.8)).toEqual({ ok: true, pay: 100.8 });
  });

  it("refuses amounts far above the balance", () => {
    expect(resolvePublicPayAmount(5000, 1000)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses zero, negative and non-numeric amounts", () => {
    expect(resolvePublicPayAmount(0, 1000)).toEqual({ ok: false, reason: "invalid" });
    expect(resolvePublicPayAmount(-5, 1000)).toEqual({ ok: false, reason: "invalid" });
    expect(resolvePublicPayAmount(Number.NaN, 1000)).toEqual({ ok: false, reason: "invalid" });
  });

  it("says a balance under Rs 1 can't be paid online", () => {
    expect(resolvePublicPayAmount(1, 0.4)).toEqual({ ok: false, reason: "below_minimum" });
  });
});

import { describe, expect, it } from "vitest";
import { parseRupeeAmount } from "./parse-amount";

describe("parseRupeeAmount", () => {
  it("returns undefined for empty input", () => {
    expect(parseRupeeAmount("")).toBeUndefined();
    expect(parseRupeeAmount("   ")).toBeUndefined();
    expect(parseRupeeAmount(undefined)).toBeUndefined();
  });

  it("reads plain and Indian-comma numbers", () => {
    expect(parseRupeeAmount("1500000")).toBe(1_500_000);
    expect(parseRupeeAmount("15,00,000")).toBe(1_500_000);
    expect(parseRupeeAmount("1,500,000")).toBe(1_500_000);
    expect(parseRupeeAmount("₹ 15,00,000")).toBe(1_500_000);
    expect(parseRupeeAmount("Rs. 15 00 000")).toBe(1_500_000);
    expect(parseRupeeAmount("2500.50")).toBe(2500.5);
  });

  it("reads lakh and crore words", () => {
    expect(parseRupeeAmount("15 lakh")).toBe(1_500_000);
    expect(parseRupeeAmount("15L")).toBe(1_500_000);
    expect(parseRupeeAmount("12.5 lakhs")).toBe(1_250_000);
    expect(parseRupeeAmount("1.5 cr")).toBe(15_000_000);
    expect(parseRupeeAmount("2 crore")).toBe(20_000_000);
  });

  it("returns NaN for text that isn't an amount", () => {
    expect(parseRupeeAmount("abc")).toBeNaN();
    expect(parseRupeeAmount("-500")).toBeNaN();
    expect(parseRupeeAmount("15-20 lakh")).toBeNaN();
    expect(parseRupeeAmount("lakh")).toBeNaN();
  });
});

import { describe, expect, it } from "vitest";
import { isFoodVendorCategory, menuChoiceSchema } from "./lead-plan.schema";

describe("isFoodVendorCategory", () => {
  it("food services, whatever the spelling", () => {
    for (const c of ["catering", "CATERING", "live_stalls", "Live Stalls", "live-counters", "cakes", "desserts", "beverages", "bar"]) {
      expect(isFoodVendorCategory(c)).toBe(true);
    }
  });
  it("everything else stays in Step 3", () => {
    for (const c of ["decor", "photography", "emcee", "av_lighting", "entertainment", "activities", "hall", "", null]) {
      expect(isFoodVendorCategory(c)).toBe(false);
    }
  });
});

describe("menuChoiceSchema — food vendors and customer notes", () => {
  const withFood = { notNeeded: false, foodMode: "WITH_FOOD" as const };
  it("accepts several food vendor packages without a food package", () => {
    const r = menuChoiceSchema.safeParse({
      ...withFood,
      foodVendorLines: [{ vendorPackageId: "a", qty: null }, { vendorPackageId: "b", qty: 2 }],
      customerNotes: "Live chaat counter included",
    });
    expect(r.success).toBe(true);
  });
  it("needs a food package or at least one food vendor", () => {
    const r = menuChoiceSchema.safeParse({ ...withFood, foodVendorLines: [] });
    expect(r.success).toBe(false);
  });
  it("refuses the same package twice", () => {
    const r = menuChoiceSchema.safeParse({ ...withFood, foodVendorLines: [{ vendorPackageId: "a" }, { vendorPackageId: "a" }] });
    expect(r.success).toBe(false);
  });
  it("'No food' may still carry a cake / live counter (the server refuses caterers), and customer notes", () => {
    expect(menuChoiceSchema.safeParse({ notNeeded: true, foodVendorLines: [{ vendorPackageId: "a" }] }).success).toBe(true);
    expect(menuChoiceSchema.safeParse({ notNeeded: true, customerNotes: "Outside caterer allowed" }).success).toBe(true);
    expect(menuChoiceSchema.safeParse({ notNeeded: true, foodPackageId: "VEG_SILVER" }).success).toBe(false);
    expect(menuChoiceSchema.safeParse({ notNeeded: true, cateringPackageId: "c1" }).success).toBe(false);
  });
  it("caps the number of food vendor packages and the quantity", () => {
    const many = Array.from({ length: 31 }, (_, i) => ({ vendorPackageId: `p${i}` }));
    expect(menuChoiceSchema.safeParse({ ...withFood, foodVendorLines: many }).success).toBe(false);
    expect(menuChoiceSchema.safeParse({ ...withFood, foodVendorLines: [{ vendorPackageId: "a", qty: 100_001 }] }).success).toBe(false);
  });
  it("still accepts the older single caterer field", () => {
    expect(menuChoiceSchema.safeParse({ ...withFood, cateringPackageId: "c1" }).success).toBe(true);
  });
  it("caps customer notes", () => {
    expect(menuChoiceSchema.safeParse({ ...withFood, foodPackageId: null, cateringPackageId: "c1", customerNotes: "x".repeat(2001) }).success).toBe(false);
  });
});

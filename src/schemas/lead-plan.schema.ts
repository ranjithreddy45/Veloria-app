import { z } from "zod";
import { QUOTE_CATALOG } from "@/lib/sales/quotation-calc";

// ============================================================
// Lead plan: the rep's pre-quotation choices on the lead page.
//   Step 3 Vendor Selection -> saveLeadVendorChoices
//   Step 4 Food Package     -> saveLeadMenuChoice
// Stored in LeadPlan / LeadPlanVendor (a row's category says which step owns
// it: food categories are Step 4); pre-fills /quotations/new?leadId=.
// Plain module (not "use server"), so constants may live here.
// ============================================================

/** LeadPlan.vendorsStatus / LeadPlan.menuStatus once a decision is saved (null = not decided). */
export const LEAD_PLAN_STATUSES = ["SELECTED", "NOT_NEEDED"] as const;
export type LeadPlanStatus = (typeof LEAD_PLAN_STATUSES)[number];

/** The caterer category (kept for older callers; see FOOD_VENDOR_CATEGORIES). */
export const CATERING_CATEGORY = "catering";

export function isCateringCategory(category: string | null | undefined): boolean {
  return (category ?? "").trim().toLowerCase() === CATERING_CATEGORY;
}

/**
 * Vendor categories for food services. Step 4 (Food Package) offers these, any
 * number of them (owner, 17 Dec 2026: "select multiple vendors for different
 * food related services"); Step 3 (Vendors) offers everything else. Matching
 * ignores case, spaces and dashes ("Live Stalls" = "live_stalls").
 */
export const FOOD_VENDOR_CATEGORIES = [
  "catering",
  "live_stalls",
  "live_counters",
  "cakes",
  "desserts",
  "beverages",
  "bar",
] as const;

const FOOD_CATEGORY_SET = new Set<string>(FOOD_VENDOR_CATEGORIES);

export function isFoodVendorCategory(category: string | null | undefined): boolean {
  const k = (category ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return FOOD_CATEGORY_SET.has(k);
}

/** Hall-only hours: the quotation's minimum, and a sane ceiling. */
export const MIN_PLAN_HALL_HOURS = 4;
export const MAX_PLAN_HALL_HOURS = 24;

/** Most food vendor packages one lead may carry. */
export const MAX_FOOD_VENDOR_LINES = 30;

/** Largest quantity on a vendor package line. */
export const MAX_PACKAGE_QTY = 100_000;

/** Longest the customer-facing notes may be (same as the quotation's notes box). */
export const MAX_CUSTOMER_NOTES = 2000;

/**
 * LeadPlan.foodMode values: exactly QuotationInput.foodMode, so the quotation
 * pre-fill can pass it straight through. "HALL_ONLY" is "without food".
 */
export const LEAD_PLAN_FOOD_MODES = ["WITH_FOOD", "HALL_ONLY"] as const;
export type LeadPlanFoodMode = (typeof LEAD_PLAN_FOOD_MODES)[number];

const FOOD_PACKAGE_IDS = new Set(QUOTE_CATALOG.food.map((f) => f.id));

export function isFoodPackageId(id: string | null | undefined): boolean {
  return !!id && FOOD_PACKAGE_IDS.has(id);
}

const packageId = z.string().trim().min(1, "Choose a package").max(64);

// ---- Step 3: vendors ----

export const vendorChoiceLineSchema = z.object({
  vendorPackageId: packageId,
  /** Units for a non-per-plate package. Ignored for per-plate packages (derived from guests at quote time). */
  qty: z.number().int().min(1).max(100_000, "Keep the quantity at 1,00,000 or less").nullable().optional(),
});

export const vendorChoicesSchema = z
  .object({
    /** "No vendors needed": saves NOT_NEEDED and clears any chosen packages. */
    notNeeded: z.boolean(),
    lines: z.array(vendorChoiceLineSchema).max(50, "Choose at most 50 packages"),
  })
  .superRefine((v, ctx) => {
    if (v.notNeeded && v.lines.length > 0) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "Clear the chosen packages, or untick \"No vendors needed\"." });
    }
    if (!v.notNeeded && v.lines.length === 0) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "Choose at least one package, or mark \"No vendors needed\"." });
    }
    const seen = new Set<string>();
    for (const l of v.lines) {
      if (seen.has(l.vendorPackageId)) {
        ctx.addIssue({ code: "custom", path: ["lines"], message: "The same package is chosen twice." });
        break;
      }
      seen.add(l.vendorPackageId);
    }
  });

export type VendorChoicesInput = z.input<typeof vendorChoicesSchema>;
export type VendorChoices = z.output<typeof vendorChoicesSchema>;

// ---- Step 4: menu ----

export const menuChoiceSchema = z
  .object({
    /** "No food" (hall only): saves NOT_NEEDED with foodMode HALL_ONLY. */
    notNeeded: z.boolean(),
    foodMode: z.enum(LEAD_PLAN_FOOD_MODES).nullable().optional(),
    /** One of QUOTE_CATALOG.food ids, e.g. "veg_gold". */
    foodPackageId: z
      .string()
      .trim()
      .refine((id) => FOOD_PACKAGE_IDS.has(id), "Choose one of the listed food packages")
      .nullable()
      .optional(),
    /** Negotiated per-plate rate; replaces the package's rate in the quotation. */
    foodPerPlateOverride: z.number().positive("Per-plate rate must be above 0").max(100_000).nullable().optional(),
    /** Older single caterer field; still accepted, saved as one food vendor line. */
    cateringPackageId: packageId.nullable().optional(),
    /** Food-service vendor packages (catering, live counters, cakes …), any number. */
    foodVendorLines: z
      .array(vendorChoiceLineSchema)
      .max(MAX_FOOD_VENDOR_LINES, `Choose at most ${MAX_FOOD_VENDOR_LINES} food vendor packages`)
      .optional(),
    menuNotes: z.string().trim().max(2000, "Keep menu notes under 2000 characters").nullable().optional(),
    /** Hall-only: per-hour hall charge, one of QUOTE_CATALOG.hallRates. */
    hallRate: z.number().int().positive().nullable().optional(),
    /** Hall-only: hours (min 4, like the quotation). */
    hallHours: z
      .number()
      .int()
      .min(MIN_PLAN_HALL_HOURS, `At least ${MIN_PLAN_HALL_HOURS} hours`)
      .max(MAX_PLAN_HALL_HOURS, `At most ${MAX_PLAN_HALL_HOURS} hours`)
      .nullable()
      .optional(),
    /** Printed on the quotation the customer sees (pre-fills its notes box). */
    customerNotes: z
      .string()
      .trim()
      .max(MAX_CUSTOMER_NOTES, `Keep the customer notes under ${MAX_CUSTOMER_NOTES} characters`)
      .nullable()
      .optional(),
  })
  .superRefine((v, ctx) => {
    const noFood = v.notNeeded || v.foodMode === "HALL_ONLY";
    const lines = v.foodVendorLines ?? [];
    if (noFood) {
      // Hall-only: no Veloria per-plate food package, but a caterer, cake,
      // live counter or drinks may still come from vendors. The hall is
      // charged by the hour, so the rate is needed for the quotation.
      if (v.foodPackageId || v.cateringPackageId || v.foodPerPlateOverride != null) {
        ctx.addIssue({ code: "custom", path: ["notNeeded"], message: "\"Without food\" can't also have a Veloria food package." });
      }
      if (v.hallRate == null) {
        ctx.addIssue({ code: "custom", path: ["hallRate"], message: "Choose the hall charge per hour." });
      } else if (!(QUOTE_CATALOG.hallRates as readonly number[]).includes(v.hallRate)) {
        ctx.addIssue({ code: "custom", path: ["hallRate"], message: "Choose one of the listed hall charges." });
      }
    } else if (!v.foodPackageId && !v.cateringPackageId && lines.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["foodPackageId"],
        message: "Choose a food package or a food vendor package, or mark \"No food\".",
      });
    }
    const seen = new Set<string>();
    for (const l of lines) {
      if (seen.has(l.vendorPackageId)) {
        ctx.addIssue({ code: "custom", path: ["foodVendorLines"], message: "The same package is chosen twice." });
        break;
      }
      seen.add(l.vendorPackageId);
    }
    if (v.foodPerPlateOverride != null && !v.foodPackageId) {
      ctx.addIssue({ code: "custom", path: ["foodPerPlateOverride"], message: "A per-plate rate needs a food package." });
    }
  });

export type MenuChoiceInput = z.input<typeof menuChoiceSchema>;
export type MenuChoice = z.output<typeof menuChoiceSchema>;

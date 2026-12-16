import { z } from "zod";
import { QUOTE_CATALOG } from "@/lib/sales/quotation-calc";

// ============================================================
// Lead plan: the rep's pre-quotation choices on the lead page.
//   Step 3 Vendor Selection -> saveLeadVendorChoices
//   Step 4 Menu Selection   -> saveLeadMenuChoice
// Stored in LeadPlan / LeadPlanVendor; pre-fills /quotations/new?leadId=.
// Plain module (not "use server"), so constants may live here.
// ============================================================

/** LeadPlan.vendorsStatus / LeadPlan.menuStatus once a decision is saved (null = not decided). */
export const LEAD_PLAN_STATUSES = ["SELECTED", "NOT_NEEDED"] as const;
export type LeadPlanStatus = (typeof LEAD_PLAN_STATUSES)[number];

/** The vendor category Step 4 (Menu) owns. Step 3 (Vendors) never offers it. */
export const CATERING_CATEGORY = "catering";

export function isCateringCategory(category: string | null | undefined): boolean {
  return (category ?? "").trim().toLowerCase() === CATERING_CATEGORY;
}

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
  qty: z.number().int().min(1).max(100_000).nullable().optional(),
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
    /** Optional catering VendorPackage (category "catering"). */
    cateringPackageId: packageId.nullable().optional(),
    menuNotes: z.string().trim().max(2000, "Keep menu notes under 2000 characters").nullable().optional(),
  })
  .superRefine((v, ctx) => {
    const noFood = v.notNeeded || v.foodMode === "HALL_ONLY";
    if (noFood) {
      if (v.foodPackageId || v.cateringPackageId || v.foodPerPlateOverride != null) {
        ctx.addIssue({ code: "custom", path: ["notNeeded"], message: "\"No food\" can't also have a food package or caterer." });
      }
      return;
    }
    if (!v.foodPackageId && !v.cateringPackageId) {
      ctx.addIssue({ code: "custom", path: ["foodPackageId"], message: "Choose a food package or a caterer, or mark \"No food\"." });
    }
    if (v.foodPerPlateOverride != null && !v.foodPackageId) {
      ctx.addIssue({ code: "custom", path: ["foodPerPlateOverride"], message: "A per-plate rate needs a food package." });
    }
  });

export type MenuChoiceInput = z.input<typeof menuChoiceSchema>;
export type MenuChoice = z.output<typeof menuChoiceSchema>;

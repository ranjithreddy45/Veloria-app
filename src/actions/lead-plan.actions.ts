"use server";

// ============================================================
// Lead plan: Step 3 (Vendor Selection) and Step 4 (Food Package) on the
// lead page. Writes ONLY the new LeadPlan / LeadPlanVendor tables, and only
// when a rep presses Save. Nothing here touches Lead, quotations or bookings.
//
// Gates (every export): signed in, leads:update + quotes:read to save
// (leads:read + quotes:read to read), the lead exists and is not deleted,
// and canViewLeadAsync. Package ids are re-checked against the live
// catalogue for the lead's preferred venue (getQuotePackageOptions +
// validatePackageLinesAgainstCatalog) and against archived vendors.
//
// "use server": every export is an async function. Types live in
// src/lib/sales/lead-journey.ts and src/schemas/lead-plan.schema.ts.
// ============================================================

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { canChangeLeadAsync, canViewLeadAsync, leadViewer, NOT_YOUR_LEAD } from "@/lib/crm/lead-viewer";
import { getQuotePackageOptions, validatePackageLinesAgainstCatalog } from "@/actions/quote-packages.actions";
import {
  isFoodVendorCategory,
  menuChoiceSchema,
  vendorChoicesSchema,
  type MenuChoiceInput,
  type VendorChoicesInput,
} from "@/schemas/lead-plan.schema";
import { planLineQty, stepVendors, toLeadPlanDTO, type LeadPlanDTO } from "@/lib/sales/lead-journey";
import type { PackageLine, QuotePackageOption } from "@/lib/sales/quotation-calc";

type Ok<T> = { success: true; data: T };
type Fail = { success: false; error: string };

const fail = (error: string): Fail => ({ success: false, error });

const NOT_FOUND = "Lead not found";

/** Session + permission + lead (not deleted, viewable). Not exported. */
async function gateLead(leadId: string, mode: "read" | "write") {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) return { error: "Unauthorized" } as const;
  const role = String(user.role ?? "");
  const leadPerm = mode === "write" ? "leads:update" : "leads:read";
  if (!hasPermission(role, leadPerm) || !hasPermission(role, "quotes:read")) {
    return { error: "Insufficient permissions" } as const;
  }
  if (typeof leadId !== "string" || !leadId.trim()) return { error: NOT_FOUND } as const;

  const lead = await prisma.lead.findFirst({
    where: { id: leadId, deletedAt: null },
    select: { id: true, assignedToId: true, salesTeam: true, preferredVenueId: true, guestCount: true },
  });
  if (!lead) return { error: NOT_FOUND } as const;
  const viewer = await leadViewer(user);
  if (!(await canViewLeadAsync(viewer, lead))) return { error: NOT_FOUND } as const;
  if (mode === "write" && !(await canChangeLeadAsync(viewer, lead))) return { error: NOT_YOUR_LEAD } as const;
  return { user: { id: user.id, role }, lead } as const;
}

/** Active, non-archived packages among `ids` (the options reader does not filter archived vendors). */
async function liveVendorPackageIds(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.vendorPackage.findMany({
    where: { id: { in: ids }, status: "ACTIVE", vendor: { isArchived: false } },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

function asPackageLine(o: QuotePackageOption, qty: number): PackageLine {
  return {
    vendorPackageId: o.id,
    name: o.name,
    category: o.category,
    unitPrice: o.customerPrice,
    revisedUnitPrice: o.customerPrice,
    qty,
    minPax: o.minPax ?? undefined,
  };
}

/**
 * Check chosen packages against the live catalogue for the lead's venue and
 * build the rows to store. `step` decides which categories are allowed:
 * food services for Step 4, everything else for Step 3.
 */
async function packageRowsFor(
  step: "vendors" | "food",
  lines: { vendorPackageId: string; qty?: number | null }[],
  lead: { id: string; preferredVenueId: string | null; guestCount: number | null },
  userId: string,
): Promise<{ error: string } | { rows: Prisma.LeadPlanVendorCreateManyInput[] }> {
  if (lines.length === 0) return { rows: [] };
  const opts = await getQuotePackageOptions(lead.preferredVenueId);
  const byId = new Map(opts.map((o) => [o.id, o]));
  const live = await liveVendorPackageIds(lines.map((l) => l.vendorPackageId));
  const picked: { o: QuotePackageOption; qty: number | null }[] = [];
  for (const l of lines) {
    const o = byId.get(l.vendorPackageId);
    if (!o || !live.has(l.vendorPackageId)) {
      return { error: o ? `"${o.name}" is no longer available.` : "A chosen package isn't offered at this venue any more." };
    }
    const food = isFoodVendorCategory(o.category);
    if (step === "vendors" && food) return { error: `"${o.name}" is a food service: choose it under Food Package.` };
    if (step === "food" && !food) return { error: `"${o.name}" isn't a food service: choose it under Vendor Selection.` };
    // Per-plate packages follow the guest count at quote time; store no qty.
    const qty = o.priceUnit === "PER_PLATE" ? null : planLineQty(o, l.qty ?? null, lead.guestCount);
    picked.push({ o, qty });
  }
  const check = await validatePackageLinesAgainstCatalog(
    picked.map(({ o, qty }) => asPackageLine(o, planLineQty(o, qty, lead.guestCount))),
    lead.preferredVenueId,
  );
  if (check.errors.length) return { error: check.errors[0] };
  return {
    rows: picked.map(({ o, qty }) => ({
      planId: "", // filled in inside the transaction
      leadId: lead.id,
      vendorPackageId: o.id,
      category: o.category,
      name: o.name,
      vendorName: o.vendorName && o.vendorName !== "—" ? o.vendorName : null,
      unitPrice: o.customerPrice,
      priceUnit: o.priceUnit,
      qty,
      minPax: o.minPax,
      createdById: userId,
    })),
  };
}

/** Replace one step's package rows on a plan (the other step's rows are kept). */
async function replaceStepRows(
  tx: Prisma.TransactionClient,
  planId: string,
  step: "vendors" | "food",
  rows: Prisma.LeadPlanVendorCreateManyInput[],
) {
  const existing = await tx.leadPlanVendor.findMany({
    where: { planId },
    select: { id: true, category: true, vendorPackageId: true },
  });
  // This step's rows, plus any row (saved by the other step) for a package
  // being saved now: a package whose category moved between food and non-food
  // since it was saved would otherwise hit the (planId, vendorPackageId) key.
  const incoming = new Set(rows.map((r) => r.vendorPackageId));
  const mineIds = new Set(stepVendors(existing, step).map((r) => r.id));
  const mine = existing.filter((r) => mineIds.has(r.id) || incoming.has(r.vendorPackageId)).map((r) => r.id);
  if (mine.length) await tx.leadPlanVendor.deleteMany({ where: { id: { in: mine } } });
  if (rows.length) await tx.leadPlanVendor.createMany({ data: rows.map((r) => ({ ...r, planId })) });
}

function firstIssue(err: { issues: { message: string }[] }): string {
  return err.issues[0]?.message ?? "Check the choices and try again.";
}

function isUniqueRace(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

// ============================================================
// Read
// ============================================================

/** The lead's saved Step 3 / Step 4 choices, or null when nothing was saved yet. */
export async function getLeadPlan(leadId: string): Promise<Ok<LeadPlanDTO | null> | Fail> {
  try {
    const g = await gateLead(leadId, "read");
    if ("error" in g) return fail(g.error!);
    const row = await prisma.leadPlan.findUnique({
      where: { leadId: g.lead.id },
      include: { vendors: { orderBy: [{ category: "asc" }, { name: "asc" }] } },
    });
    return { success: true, data: row ? toLeadPlanDTO(row) : null };
  } catch (error) {
    console.error("[GET_LEAD_PLAN_ERROR]", error);
    return fail("Failed to load the lead's choices");
  }
}

// ============================================================
// Step 3: vendors
// ============================================================

/**
 * Save the lead's vendor packages (never food services: those are Step 4), or
 * "No vendors needed". Replaces Step 3's rows in one transaction.
 */
export async function saveLeadVendorChoices(
  leadId: string,
  input: VendorChoicesInput,
): Promise<Ok<{ planId: string }> | Fail> {
  try {
    const g = await gateLead(leadId, "write");
    if ("error" in g) return fail(g.error!);
    const { user, lead } = g;

    const parsed = vendorChoicesSchema.safeParse(input);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const { notNeeded, lines } = parsed.data;
    const now = new Date();

    let rows: Prisma.LeadPlanVendorCreateManyInput[] = [];
    if (!notNeeded) {
      const built = await packageRowsFor("vendors", lines, lead, user.id);
      if ("error" in built) return fail(built.error);
      rows = built.rows;
    }

    const status = notNeeded ? "NOT_NEEDED" : "SELECTED";
    const planId = await prisma.$transaction(async (tx) => {
      const plan = await tx.leadPlan.upsert({
        where: { leadId: lead.id },
        create: { leadId: lead.id, vendorsStatus: status, vendorsSavedAt: now, vendorsSavedById: user.id },
        update: { vendorsStatus: status, vendorsSavedAt: now, vendorsSavedById: user.id },
        select: { id: true },
      });
      // Only Step 3's rows: the food vendors chosen in Step 4 stay.
      await replaceStepRows(tx, plan.id, "vendors", rows);
      return plan.id;
    });

    revalidatePath(`/leads/${lead.id}`);
    return { success: true, data: { planId } };
  } catch (error) {
    if (isUniqueRace(error)) return fail("Someone else saved this lead's choices at the same moment. Reload and try again.");
    console.error("[SAVE_LEAD_VENDOR_CHOICES_ERROR]", error);
    return fail("Failed to save the vendor choices");
  }
}

// ============================================================
// Step 4: menu
// ============================================================

/**
 * Save the lead's food decision: a QUOTE_CATALOG.food package (optional
 * per-plate override) and/or any number of food-service vendor packages
 * (catering, live counters, cakes …), the team's menu notes and the notes
 * shown to the customer; or "No food" (NOT_NEEDED, foodMode HALL_ONLY).
 */
export async function saveLeadMenuChoice(
  leadId: string,
  input: MenuChoiceInput,
): Promise<Ok<{ planId: string }> | Fail> {
  try {
    const g = await gateLead(leadId, "write");
    if ("error" in g) return fail(g.error!);
    const { user, lead } = g;

    const parsed = menuChoiceSchema.safeParse(input);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const v = parsed.data;
    const noFood = v.notNeeded || v.foodMode === "HALL_ONLY";

    // Food vendors: the list, plus the older single-caterer field if a client
    // still sends it. Stored as rows (food categories); cateringPackageId is
    // cleared so the plan has one source of truth. A hall-only event may still
    // have a caterer, cake, live counter or drinks from vendors.
    const foodLines = [...(v.foodVendorLines ?? [])];
    if (!noFood && v.cateringPackageId && !foodLines.some((l) => l.vendorPackageId === v.cateringPackageId)) {
      foodLines.push({ vendorPackageId: v.cateringPackageId, qty: null });
    }
    const built = await packageRowsFor("food", foodLines, lead, user.id);
    if ("error" in built) return fail(built.error);

    const now = new Date();
    const customerNotes = v.customerNotes || null;
    const data = noFood
      ? {
          menuStatus: "NOT_NEEDED",
          foodMode: "HALL_ONLY",
          foodPackageId: null,
          foodPerPlateOverride: null,
          cateringPackageId: null,
          menuNotes: v.menuNotes || null,
          customerNotes,
          hallRate: v.hallRate ?? null,
          hallHours: v.hallHours ?? null,
          menuSavedAt: now,
          menuSavedById: user.id,
        }
      : {
          menuStatus: "SELECTED",
          foodMode: "WITH_FOOD",
          foodPackageId: v.foodPackageId || null,
          foodPerPlateOverride: v.foodPerPlateOverride ?? null,
          cateringPackageId: null,
          menuNotes: v.menuNotes || null,
          customerNotes,
          hallRate: null,
          hallHours: null,
          menuSavedAt: now,
          menuSavedById: user.id,
        };

    const plan = await prisma.$transaction(async (tx) => {
      const row = await tx.leadPlan.upsert({
        where: { leadId: lead.id },
        create: { leadId: lead.id, ...data },
        update: data,
        select: { id: true },
      });
      // Only Step 4's rows: Step 3's vendors stay.
      await replaceStepRows(tx, row.id, "food", built.rows);
      return row;
    });

    revalidatePath(`/leads/${lead.id}`);
    return { success: true, data: { planId: plan.id } };
  } catch (error) {
    if (isUniqueRace(error)) return fail("Someone else saved this lead's choices at the same moment. Reload and try again.");
    console.error("[SAVE_LEAD_MENU_CHOICE_ERROR]", error);
    return fail("Failed to save the menu choice");
  }
}

"use server";

// ============================================================
// Lead plan: Step 3 (Vendor Selection) and Step 4 (Menu Selection) on the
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
import { leadViewer, canViewLeadAsync } from "@/lib/crm/lead-viewer";
import { getQuotePackageOptions, validatePackageLinesAgainstCatalog } from "@/actions/quote-packages.actions";
import {
  isCateringCategory,
  menuChoiceSchema,
  vendorChoicesSchema,
  type MenuChoiceInput,
  type VendorChoicesInput,
} from "@/schemas/lead-plan.schema";
import { planLineQty, toLeadPlanDTO, type LeadPlanDTO } from "@/lib/sales/lead-journey";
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
  if (!(await canViewLeadAsync(await leadViewer(user), lead))) return { error: NOT_FOUND } as const;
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
 * Save the lead's vendor packages (never catering: that is Step 4), or
 * "No vendors needed". Replaces the whole set in one transaction.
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
      const opts = await getQuotePackageOptions(lead.preferredVenueId);
      const byId = new Map(opts.map((o) => [o.id, o]));
      const live = await liveVendorPackageIds(lines.map((l) => l.vendorPackageId));
      const errors: string[] = [];
      const picked: { o: QuotePackageOption; qty: number | null }[] = [];
      for (const l of lines) {
        const o = byId.get(l.vendorPackageId);
        if (!o || !live.has(l.vendorPackageId)) {
          errors.push(o ? `"${o.name}" is no longer available.` : "A chosen package isn't offered at this venue any more.");
          continue;
        }
        if (isCateringCategory(o.category)) {
          errors.push(`"${o.name}" is catering: choose it under Menu Selection.`);
          continue;
        }
        // Per-plate packages follow the guest count at quote time; store no qty.
        const qty = o.priceUnit === "PER_PLATE" ? null : planLineQty(o, l.qty ?? null, lead.guestCount);
        picked.push({ o, qty });
      }
      if (errors.length) return fail(errors[0]);

      const check = await validatePackageLinesAgainstCatalog(
        picked.map(({ o, qty }) => asPackageLine(o, planLineQty(o, qty, lead.guestCount))),
        lead.preferredVenueId,
      );
      if (check.errors.length) return fail(check.errors[0]);

      rows = picked.map(({ o, qty }) => ({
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
        createdById: user.id,
      }));
    }

    const status = notNeeded ? "NOT_NEEDED" : "SELECTED";
    const planId = await prisma.$transaction(async (tx) => {
      const plan = await tx.leadPlan.upsert({
        where: { leadId: lead.id },
        create: { leadId: lead.id, vendorsStatus: status, vendorsSavedAt: now, vendorsSavedById: user.id },
        update: { vendorsStatus: status, vendorsSavedAt: now, vendorsSavedById: user.id },
        select: { id: true },
      });
      await tx.leadPlanVendor.deleteMany({ where: { planId: plan.id } });
      if (rows.length) {
        await tx.leadPlanVendor.createMany({ data: rows.map((r) => ({ ...r, planId: plan.id })) });
      }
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
 * per-plate override) and/or a catering VendorPackage, plus notes; or
 * "No food" (NOT_NEEDED, foodMode HALL_ONLY).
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
    const cateringId = noFood ? null : v.cateringPackageId ?? null;

    if (cateringId) {
      const opts = await getQuotePackageOptions(lead.preferredVenueId);
      const o = opts.find((x) => x.id === cateringId);
      const live = await liveVendorPackageIds([cateringId]);
      if (!o || !live.has(cateringId)) return fail("That caterer's package isn't offered at this venue.");
      if (!isCateringCategory(o.category)) return fail(`"${o.name}" isn't a catering package: choose it under Vendor Selection.`);
      const check = await validatePackageLinesAgainstCatalog(
        [asPackageLine(o, planLineQty(o, null, lead.guestCount))],
        lead.preferredVenueId,
      );
      if (check.errors.length) return fail(check.errors[0]);
    }

    const now = new Date();
    const data = noFood
      ? {
          menuStatus: "NOT_NEEDED",
          foodMode: "HALL_ONLY",
          foodPackageId: null,
          foodPerPlateOverride: null,
          cateringPackageId: null,
          menuNotes: v.menuNotes || null,
          menuSavedAt: now,
          menuSavedById: user.id,
        }
      : {
          menuStatus: "SELECTED",
          foodMode: "WITH_FOOD",
          foodPackageId: v.foodPackageId || null,
          foodPerPlateOverride: v.foodPerPlateOverride ?? null,
          cateringPackageId: cateringId,
          menuNotes: v.menuNotes || null,
          menuSavedAt: now,
          menuSavedById: user.id,
        };

    const plan = await prisma.$transaction(async (tx) =>
      tx.leadPlan.upsert({
        where: { leadId: lead.id },
        create: { leadId: lead.id, ...data },
        update: data,
        select: { id: true },
      }),
    );

    revalidatePath(`/leads/${lead.id}`);
    return { success: true, data: { planId: plan.id } };
  } catch (error) {
    if (isUniqueRace(error)) return fail("Someone else saved this lead's choices at the same moment. Reload and try again.");
    console.error("[SAVE_LEAD_MENU_CHOICE_ERROR]", error);
    return fail("Failed to save the menu choice");
  }
}

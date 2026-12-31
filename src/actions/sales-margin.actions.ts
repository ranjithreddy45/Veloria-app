"use server";

// ============================================================
// Finance records what a quote line, or a catalogue package, costs the
// company, for the margin at sale. Team only (finance:read, not the read-only
// AUDITOR). Nothing here touches a vendor bill or payout: a cost recorded for
// a line lives in SalesQuoteLineCost; a package cost is the catalogue's own
// vendorPrice, the field Vendor Payments already read for new quotes.
// ============================================================

import { revalidatePath } from "next/cache";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { logActivity } from "@/lib/activity-logger";

type Result = { success: true } | { success: false; error: string };

const MAX_COST = 10_00_00_000; // ₹10 crore, the ceiling a custom line has too
const LINE_KEY = /^(hall|food|decor|activity|cake|photography|drinks|rooms|custom:.{1,120}|pkg:.{1,160})$/;

async function financeEditor(): Promise<{ id: string } | null> {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  const id = session?.user?.id;
  if (!id || !role || !hasPermission(role, "finance:read") || role === "AUDITOR") return null;
  return { id };
}

const cleanCost = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_COST ? Math.round(n * 100) / 100 : null;
};

function refresh() {
  revalidatePath("/finance/costs");
  revalidatePath("/sales/dashboard");
}

/** Record (or, with `cost` null, remove) Finance's cost for one line of an approved quote. */
export async function setQuoteLineCost(quotationId: string, lineKey: string, cost: number | null, note?: string): Promise<Result> {
  const u = await financeEditor();
  if (!u) return { success: false, error: "Only Finance and Admins can record costs" };
  if (typeof quotationId !== "string" || !quotationId || typeof lineKey !== "string" || !LINE_KEY.test(lineKey)) return { success: false, error: "That line is not known" };
  const value = cost == null ? null : cleanCost(cost);
  if (cost != null && value == null) return { success: false, error: "Enter a cost of ₹0 or more" };
  const cleanNote = typeof note === "string" && note.trim() ? note.trim().slice(0, 200) : null;
  try {
    const q = await prisma.salesQuotation.findUnique({ where: { id: quotationId }, select: { id: true, status: true } });
    if (!q) return { success: false, error: "Quotation not found" };
    if (q.status !== "APPROVED") return { success: false, error: "Only an approved quotation can be costed" };
    if (value == null) {
      await prisma.salesQuoteLineCost.deleteMany({ where: { quotationId, lineKey } });
    } else {
      await prisma.salesQuoteLineCost.upsert({
        where: { quotationId_lineKey: { quotationId, lineKey } },
        create: { quotationId, lineKey, cost: value, note: cleanNote, setById: u.id },
        update: { cost: value, note: cleanNote, setById: u.id },
      });
    }
    await logActivity({ userId: u.id, action: value == null ? "cost_removed" : "cost_recorded", entityType: "SalesQuotation", entityId: quotationId, changes: { lineKey, cost: value } });
    refresh();
    return { success: true };
  } catch (e) {
    console.error("[SET_QUOTE_LINE_COST]", e);
    return { success: false, error: "The cost could not be saved" };
  }
}

/** Record a catalogue package's vendor price: what the company pays per unit. */
export async function setPackageCost(packageId: string, vendorPrice: number): Promise<Result> {
  const u = await financeEditor();
  if (!u) return { success: false, error: "Only Finance and Admins can record costs" };
  const value = cleanCost(vendorPrice);
  if (typeof packageId !== "string" || !packageId) return { success: false, error: "Package not found" };
  if (value == null) return { success: false, error: "Enter a cost of ₹0 or more" };
  try {
    const pkg = await prisma.vendorPackage.findUnique({ where: { id: packageId }, select: { id: true, vendorPrice: true } });
    if (!pkg) return { success: false, error: "Package not found" };
    await prisma.vendorPackage.update({ where: { id: packageId }, data: { vendorPrice: value } });
    await logActivity({ userId: u.id, action: "updated", entityType: "VendorPackage", entityId: packageId, changes: { vendorPrice: { from: pkg.vendorPrice == null ? null : Number(pkg.vendorPrice), to: value } } });
    refresh();
    revalidatePath("/vendors");
    revalidatePath(`/vendors/packages/${packageId}`);
    return { success: true };
  } catch (e) {
    console.error("[SET_PACKAGE_COST]", e);
    return { success: false, error: "The cost could not be saved" };
  }
}

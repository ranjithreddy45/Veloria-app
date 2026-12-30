import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { foldRarelyUsed } from "./nav-more-tools";
import { applyHrOpsMenu, filterNavigationByPermissions, sidebarNavigation, type HrOpsMenu } from "./navigation";

// Owner, 30 Dec 2026: the due-date bars and the by-salesperson table moved off
// the dashboard to /collections, so that page needs its own menu entry.

const billing = (role: string, financeOps = true) => {
  const m = { simpleHome: false, isAdmin: false, roles: [], financeOps } as HrOpsMenu;
  const main = foldRarelyUsed(filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, m), ROLE_PERMISSIONS[role], role)).main;
  return main.find((i) => i.title === "Billing")?.children?.map((c) => c.href) ?? [];
};

describe("Collections in the menu", () => {
  it.each(["SUPER_ADMIN", "ADMIN", "FINANCE", "SALES_HEAD", "SALES_EXEC"])("shows for %s, who can open the page", (role) => {
    expect(billing(role)).toContain("/collections");
    expect(ROLE_PERMISSIONS[role]).toContain("invoices:read"); // the route's own gate
  });

  it.each(["EVENT_COORDINATOR", "OPERATIONS_HEAD", "CUSTOMER_RELATIONSHIP_MANAGER", "STAFF"])("is hidden from %s, whom the page refuses", (role) => {
    expect(billing(role)).not.toContain("/collections");
  });

  it("stays when the finance_ops switch is off", () => {
    expect(billing("FINANCE", false)).toContain("/collections");
  });
});

import { describe, expect, it } from "vitest";
import { hasPermission, ROLE_PERMISSIONS, routePermission } from "./permissions";
import { INTERNAL_ROLES, isStaffRole } from "./roles";
import { EDITABLE_ROLES } from "./rbac";
import { filterNavigationByPermissions, sidebarNavigation } from "@/config/navigation";

const CRM = "CUSTOMER_RELATIONSHIP_MANAGER";

describe("Customer Relationship Manager role", () => {
  it("is a registered staff role", () => {
    expect(INTERNAL_ROLES).toContain(CRM);
    expect(isStaffRole(CRM)).toBe(true);
    expect(EDITABLE_ROLES).toContain(CRM);
    expect(ROLE_PERMISSIONS[CRM]?.length).toBeGreaterThan(0);
  });

  it("works Sales like a sales rep", () => {
    for (const p of ["leads:read", "leads:create", "leads:update", "quotes:create", "quotes:send", "bookings:create", "invoices:create", "payments:link"] as const) {
      expect(hasPermission(CRM, p)).toBe(true);
    }
  });

  it("works Operations", () => {
    for (const p of ["operations:read", "operations:update", "beo:write", "kitchen:write", "execution:update", "vendors:assign", "guests:checkin"] as const) {
      expect(hasPermission(CRM, p)).toBe(true);
    }
  });

  it("has full access to leads: reassign and delete included (owner decision, 16 Dec 2026)", () => {
    for (const p of ["leads:read", "leads:create", "leads:update", "leads:assign", "leads:delete"] as const) {
      expect(hasPermission(CRM, p)).toBe(true);
    }
  });

  it("has no approvals, pipeline management, money recording, cancellations, analytics, AI or settings", () => {
    for (const p of [
      "quotes:approve",
      "quotes:revise",
      "pipeline:manage",
      "payments:create",
      "payments:refund",
      "bookings:cancel",
      "bookings:block-reduced-advance",
      "execution:approve",
      "analytics:read",
      "analytics:advanced",
      "dashboard:analytics",
      "ai:use",
      "settings:read",
      "settings:venues",
      "users:manage-roles",
      "procurement:write",
      "tasks:assign",
    ] as const) {
      expect(hasPermission(CRM, p), p).toBe(false);
    }
  });

  it("the CRM admin screen needs settings:venues", () => {
    expect(routePermission("/settings/venue-crm")).toBe("settings:venues");
    expect(hasPermission("ADMIN", "settings:venues")).toBe(true);
  });

  it("the sidebar offers no company-wide page a CRM would bounce off", () => {
    const perms = ROLE_PERMISSIONS[CRM];
    const hrefs = (items: ReturnType<typeof filterNavigationByPermissions>): string[] =>
      // Leaf links only: a group header (item with children) is a collapsible
      // toggle, not a link, so its href is never navigated to.
      items.flatMap((i) => (i.children ? hrefs(i.children) : [i.href]));
    const crmNav = hrefs(filterNavigationByPermissions(sidebarNavigation, perms, CRM));
    for (const denied of ["/sales/dashboard", "/sales/reports", "/analytics", "/reports", "/approvals", "/settings/venue-crm"]) {
      expect(crmNav).not.toContain(denied);
    }
    expect(crmNav).toContain("/dashboard");
    expect(crmNav).toContain("/leads");
    // Unchanged for others: the role argument is optional and a no-op for them.
    const rep = ROLE_PERMISSIONS.SALES_EXEC;
    expect(hrefs(filterNavigationByPermissions(sidebarNavigation, rep, "SALES_EXEC"))).toEqual(
      hrefs(filterNavigationByPermissions(sidebarNavigation, rep)),
    );
  });
});

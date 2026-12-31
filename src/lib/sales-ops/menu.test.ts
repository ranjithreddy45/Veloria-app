import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, filterNavigationByPermissions, SALES_ACCOUNTABILITY_HREF, SALES_SPRINT_HREF, sidebarNavigation, type HrOpsMenu } from "@/config/navigation";
import { isCompanyWidePath } from "@/lib/crm-denials/routes";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { accountabilityLine } from "@/lib/crm/daily-sales-report";

const has = (salesAccountability?: boolean) =>
  applyHrOpsMenu(sidebarNavigation, { simpleHome: false, isAdmin: false, roles: [], salesAccountability } as HrOpsMenu).some((i) =>
    i.children?.some((c) => c.href === SALES_ACCOUNTABILITY_HREF),
  );

describe("Sales accountability in the menu and the 7 PM report", () => {
  it("is dropped unless the viewer leads sales with the switch on", () => {
    expect(has(false)).toBe(false);
    expect(has(true)).toBe(true);
  });
  it("says what waits in one line", () => {
    expect(accountabilityLine({ waiting: 12, acted: 4, late: 3, deleted: 1 })).toBe("12 missed follow-ups waiting (3 over a day), 4 acted on today, 1 deleted lead to review.");
  });
});

describe("Sales sprint in the menu", () => {
  const menu = (role: string, salesSprint?: boolean) =>
    filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, { simpleHome: false, isAdmin: false, roles: [], salesSprint } as HrOpsMenu), ROLE_PERMISSIONS[role as keyof typeof ROLE_PERMISSIONS] as string[], role);
  const top = (role: string, on?: boolean) => menu(role, on).filter((i) => i.href === SALES_SPRINT_HREF).length;
  const inSales = (role: string, on?: boolean) => menu(role, on).filter((i) => i.children?.some((c) => c.href === SALES_SPRINT_HREF)).length;
  const STAFF_ROLES = Object.keys(ROLE_PERMISSIONS).filter((r) => !["CLIENT", "VENDOR", "VENUE_OWNER"].includes(r));

  it("is dropped everywhere while the switch is off", () => {
    for (const role of STAFF_ROLES) expect([role, top(role, false) + inSales(role, false)]).toEqual([role, 0]);
  });
  it("is offered once to every staff role: under Sales CRM for people with leads, at the top for the rest", () => {
    expect([top("SALES_EXEC", true), inSales("SALES_EXEC", true)]).toEqual([0, 1]);
    expect([top("FINANCE", true), inSales("FINANCE", true)]).toEqual([0, 1]);
    expect([top("OPERATIONS", true), inSales("OPERATIONS", true)]).toEqual([1, 0]);
    expect([top("STAFF", true), inSales("STAFF", true)]).toEqual([1, 0]);
    for (const role of STAFF_ROLES.filter((r) => r !== "CUSTOMER_RELATIONSHIP_MANAGER")) expect([role, top(role, true) + inSales(role, true)]).toEqual([role, 1]);
  });
  it("is not offered to the venue-scoped Customer Relationship Manager, whom the pages turn away", () => {
    expect(top("CUSTOMER_RELATIONSHIP_MANAGER", true) + inSales("CUSTOMER_RELATIONSHIP_MANAGER", true)).toBe(0);
    expect(isCompanyWidePath("/sales/sprint/competitions")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { foldRarelyUsed } from "./nav-more-tools";
import {
  FINANCE_OPS_HREFS,
  applyHrOpsMenu,
  filterNavigationByPermissions,
  sidebarNavigation,
  type HrOpsMenu,
} from "./navigation";

const menu = (role: string, financeOps = true) => {
  const m = { simpleHome: false, isAdmin: false, roles: [], financeOps } as HrOpsMenu;
  return foldRarelyUsed(filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, m), ROLE_PERMISSIONS[role], role)).main;
};
const group = (role: string, on = true) => menu(role, on).find((i) => i.title === "Finance controls");

describe("Finance controls menu group", () => {
  it("shows the owner every finance-ops screen, Accountability first, open by default", () => {
    const g = group("SUPER_ADMIN");
    expect(g?.children?.map((c) => c.title)).toEqual([
      "Accountability", "Finance today", "Daily close", "Payment runs", "Approve payments", "Money at a glance", "Payments due", "Costs & margin",
    ]);
    expect(g?.defaultOpen).toBe(true);
  });

  it("shows Finance the same screens", () => {
    expect(group("FINANCE")?.children).toHaveLength(8);
  });

  it("comes before Accounting", () => {
    const titles = menu("FINANCE").map((i) => i.title);
    expect(titles.indexOf("Finance controls")).toBeLessThan(titles.indexOf("Accounting"));
    expect(titles).toContain("Payables & Assets");
  });

  it("lists each screen once in the whole menu", () => {
    const rows = sidebarNavigation.flatMap((i) => i.children ?? [i]).map((i) => i.href);
    for (const href of FINANCE_OPS_HREFS) expect(rows.filter((r) => r === href), href).toHaveLength(1);
  });

  it("leaves the menu when the switch is off, or for someone with no finance access", () => {
    expect(group("SUPER_ADMIN", false)).toBeUndefined();
    expect(group("EVENT_COORDINATOR")).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, FINANCE_OPS_HREFS, filterNavigationByPermissions, sidebarNavigation, type HrOpsMenu, type NavItem } from "@/config/navigation";
import { canAdministerHrOps, type HrOpsRole, type Viewer } from "./access";
import { menuFromGrants } from "./server/menu";

const on = (m: Partial<HrOpsMenu> = {}): HrOpsMenu => ({ simpleHome: true, isAdmin: false, roles: [], ...m });
const hrGroup = (items: NavItem[]) => items.find((i) => i.title === "HR" || i.title === "HR accountability");
const titles = (i: NavItem | undefined) => i?.children?.map((c) => c.title) ?? [];
const hrefs = (items: NavItem[]): string[] => items.flatMap((i) => [i.href, ...(i.children ? hrefs(i.children) : [])]);

describe("HR-ops short menu (simple_home)", () => {
  it("switch off (or no data): the release-1 menu, unchanged", () => {
    expect(applyHrOpsMenu(sidebarNavigation, null)).toBe(sidebarNavigation);
    expect(applyHrOpsMenu(sidebarNavigation, { simpleHome: false, isAdmin: true, roles: ["CEO"] })).toBe(sidebarNavigation);
    expect(hrGroup(sidebarNavigation)?.title).toBe("HR accountability");
  });

  it("switch on: one group titled HR, opening Today, with Today / Tasks / Hiring for an HR Executive", () => {
    const g = hrGroup(applyHrOpsMenu(sidebarNavigation, on({ roles: ["HR_EXECUTIVE"] })));
    expect(g?.title).toBe("HR");
    expect(g?.href).toBe("/hr-ops/today");
    expect(titles(g)).toEqual(["Today", "Tasks", "Hiring"]);
    expect(g?.children?.find((c) => c.title === "Hiring")?.href).toBe("/hr-ops/recruitment");
  });

  it("Numbers for dashboard readers; Settings only for an HR-ops admin", () => {
    expect(titles(hrGroup(applyHrOpsMenu(sidebarNavigation, on({ roles: ["HR_HEAD"] }))))).toEqual(["Today", "Tasks", "Hiring", "Numbers"]);
    expect(titles(hrGroup(applyHrOpsMenu(sidebarNavigation, on({ roles: ["MANAGEMENT"], isAdmin: true }))))).toEqual(["Today", "Tasks", "Hiring", "Numbers", "Settings"]);
    // A scoped Management grant is not an admin: no Settings.
    expect(titles(hrGroup(applyHrOpsMenu(sidebarNavigation, on({ roles: ["MANAGEMENT"], isAdmin: false }))))).not.toContain("Settings");
  });

  it("folds My HR's hiring rows into Hiring, so no page is listed twice", () => {
    const nav = applyHrOpsMenu(sidebarNavigation, on({ roles: ["DEPARTMENT_HEAD"] }));
    const all = hrefs(nav);
    expect(all.filter((h) => h === "/hr-ops/recruitment")).toHaveLength(1);
    expect(all).not.toContain("/hr-ops/recruitment/my-part");
  });

  it("staff with no HR-ops role and no hr:read see Today and Hiring only (the pages check access)", () => {
    const nav = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, on()), ["dashboard:read"]);
    expect(titles(hrGroup(nav))).toEqual(["Today", "Hiring"]);
  });

  it("hr:read without a task role still shows Tasks, as in release 1", () => {
    const nav = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, on()), ["hr:read"]);
    expect(titles(hrGroup(nav))).toContain("Tasks");
  });
});

describe("finance-ops pages in the menu", () => {
  const listed = (financeOps?: boolean) => hrefs(applyHrOpsMenu(sidebarNavigation, { simpleHome: false, isAdmin: false, roles: [], financeOps })).filter((h) => FINANCE_OPS_HREFS.has(h));

  it("switch off: none are listed; switch on: all are", () => {
    expect(listed(false)).toEqual([]);
    expect(new Set(listed(true))).toEqual(FINANCE_OPS_HREFS);
  });
});

describe("menuFromGrants matches canAdministerHrOps", () => {
  type Row = Parameters<typeof menuFromGrants>[2][number];
  const g = (userId: string, role: string, scoped = false, userActive = true): Row => ({ userId, role, legalEntityId: scoped ? "le1" : null, departmentId: null, location: null, userActive });
  const viewerFor = (userId: string, isSuperAdmin: boolean, rows: Row[]): Viewer => ({
    userId,
    employeeId: null,
    grants: rows.filter((r) => r.userId === userId).map((r) => ({ role: r.role as HrOpsRole, legalEntityId: r.legalEntityId, departmentId: r.departmentId, location: r.location })),
    isSuperAdmin,
    bootstrapOpen: !rows.some((r) => ["CEO", "MANAGEMENT"].includes(r.role) && !r.legalEntityId && r.userActive),
    managedEmployeeIds: new Set(),
  });

  const cases: [string, string, boolean, Row[]][] = [
    ["unscoped Management", "u1", false, [g("u1", "MANAGEMENT")]],
    ["scoped Management", "u1", false, [g("u1", "MANAGEMENT", true)]],
    ["HR Head", "u1", false, [g("u1", "HR_HEAD"), g("u2", "CEO")]],
    ["Super Admin, nobody holds Management (bootstrap)", "u1", true, []],
    ["Super Admin, someone holds Management", "u1", true, [g("u2", "CEO")]],
    ["Super Admin, only an inactive user holds Management", "u1", true, [g("u2", "CEO", false, false)]],
  ];
  it.each(cases)("%s", (_name, userId, superAdmin, rows) => {
    const menu = menuFromGrants(userId, superAdmin, rows);
    expect(menu.isAdmin).toBe(canAdministerHrOps(viewerFor(userId, superAdmin, rows)));
    expect(menu.roles.sort()).toEqual([...new Set(rows.filter((r) => r.userId === userId).map((r) => r.role))].sort());
  });
});

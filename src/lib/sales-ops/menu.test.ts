import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, SALES_ACCOUNTABILITY_HREF, SALES_SPRINT_HREF, sidebarNavigation, type HrOpsMenu } from "@/config/navigation";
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
  const sprint = (salesSprint?: boolean) =>
    applyHrOpsMenu(sidebarNavigation, { simpleHome: false, isAdmin: false, roles: [], salesSprint } as HrOpsMenu).some((i) => i.children?.some((c) => c.href === SALES_SPRINT_HREF));
  it("is dropped while the switch is off", () => {
    expect(sprint(false)).toBe(false);
    expect(sprint(true)).toBe(true);
  });
});

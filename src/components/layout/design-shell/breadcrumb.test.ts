import { describe, expect, it } from "vitest";
import { applyHrOpsMenu, filterNavigationByPermissions, sidebarNavigation } from "@/config/navigation";
import { buildMenuAreas, pagesOf } from "@/config/menu-areas";
import { HIDE_NOTHING } from "@/config/nav-more-tools";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { buildTrail, isRecordId, nearestParents, segmentLabel } from "./breadcrumb";

/** The menu a role gets, grouped into areas the way the top bar asks for it. */
function areasFor(role: string) {
  const permissions = [...(ROLE_PERMISSIONS as Record<string, readonly string[]>)[role]!];
  const filtered = filterNavigationByPermissions(applyHrOpsMenu(sidebarNavigation, { simpleHome: false, roles: [], isAdmin: false, salesSprint: true } as never), permissions, role);
  return buildMenuAreas(filtered, HIDE_NOTHING);
}
const everyone = buildMenuAreas(applyHrOpsMenu(sidebarNavigation, { simpleHome: false, roles: [], isAdmin: true, salesSprint: true } as never), HIDE_NOTHING);
const admin = areasFor("SUPER_ADMIN");
const line = (t: ReturnType<typeof buildTrail>) => [t.area?.label, ...t.parents.map((p) => p.label), t.title].filter(Boolean).join(" > ");

describe("top bar breadcrumb", () => {
  it("reads Area > Page on menu pages, in the owner's wording", () => {
    // The design file's own trail for these pages (records.json: area + title).
    expect(line(buildTrail("/dashboard", admin))).toBe("Daily work > Dashboard");
    expect(line(buildTrail("/leads", admin))).toBe("Sales & leads > Leads");
    expect(line(buildTrail("/people", admin))).toBe("People > Directory");
    expect(line(buildTrail("/finance/bank", admin))).toBe("Finance > Bank & Reconcile");
    expect(line(buildTrail("/settings/users", admin))).toBe("Settings > Users");
    expect(line(buildTrail("/sales/sprint/coach", admin))).toBe("Sales team > Sales coach");
    // The app's own menu names this page "Calendar" (the design file says "Booking Calendar"): the menu wins.
    expect(line(buildTrail("/bookings/calendar", admin))).toBe("Bookings > Calendar");
  });

  it("names every page of every role's menu by its menu title, with its area", () => {
    const staff = Object.keys(ROLE_PERMISSIONS).filter((r) => !["CLIENT", "VENDOR", "VENUE_OWNER"].includes(r));
    for (const role of staff) {
      const areas = areasFor(role);
      for (const area of areas) {
        for (const page of pagesOf(area)) {
          const t = buildTrail(page.href, areas);
          expect(t.parents, `${role} ${page.href}`).toEqual([]);
          expect(t.area?.mine, `${role} ${page.href}`).toBe(true);
          expect(t.title.length, `${role} ${page.href}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("puts a record under its list, and a step under the record", () => {
    const lead = buildTrail("/leads/cmb1x2y3z4a5b6c7d8e9f0g1h", admin);
    expect(line(lead)).toBe("Sales & leads > Leads > Lead");
    expect(lead.parents).toEqual([{ label: "Leads", href: "/leads" }]);

    const edit = buildTrail("/leads/cmb1x2y3z4a5b6c7d8e9f0g1h/edit", admin);
    expect(line(edit)).toBe("Sales & leads > Leads > Lead > Edit");
    expect(edit.parents[1]).toEqual({ label: "Lead", href: "/leads/cmb1x2y3z4a5b6c7d8e9f0g1h" });

    expect(line(buildTrail("/leads/new", admin))).toBe("Sales & leads > Leads > New lead");
    expect(line(buildTrail("/quotations/new", admin))).toBe("Sales & leads > Quotations > New quotation");
  });

  it("ignores a trailing slash and a query", () => {
    expect(line(buildTrail("/leads/", admin))).toBe("Sales & leads > Leads");
    expect(line(buildTrail("/leads?view=board", admin))).toBe("Sales & leads > Leads");
  });

  it("names a page that is in no menu from its address, without inventing links", () => {
    const t = buildTrail("/notifications", admin);
    expect(t.area).toBeNull();
    expect(line(t)).toBe("Notifications");

    const deep = buildTrail("/zzz-unknown/some-page", admin);
    expect(deep.area).toBeNull();
    expect(deep.parents).toEqual([{ label: "Zzz unknown", href: null }]);
    expect(deep.title).toBe("Some page");
  });

  it("names a page outside the person's own menu from the whole menu, but does not link it", () => {
    const sales = areasFor("SALES_EXEC");
    const blocked = everyone.flatMap((a) => pagesOf(a).map((p) => ({ area: a, page: p }))).find(({ page }) => !sales.some((a) => pagesOf(a).some((p) => p.href === page.href)) && page.href.startsWith("/finance/"));
    expect(blocked).toBeDefined();
    const t = buildTrail(blocked!.page.href + "/cmb1x2y3z4a5b6c7d8e9f0g1h", sales, everyone);
    expect(t.area?.label).toBe(blocked!.area.label);
    expect(t.parents[0]).toEqual({ label: blocked!.page.title, href: null });
    // Without the whole menu the same address still gets a readable name.
    expect(buildTrail(blocked!.page.href, sales).title.length).toBeGreaterThan(0);
  });

  it("says the area is not the person's when their menu has no page in it", () => {
    const hr = areasFor("HR_EXECUTIVE");
    const missing = everyone.find((a) => !hr.some((m) => m.key === a.key));
    if (!missing) return; // this role sees every area: nothing to check
    const t = buildTrail(pagesOf(missing)[0]!.href, hr, everyone);
    expect(t.area).toMatchObject({ key: missing.key, mine: false });
  });

  it("falls back to Dashboard on the bare address", () => {
    expect(buildTrail("/", admin).title).toBe("Dashboard");
    expect(buildTrail("", admin).title).toBe("Dashboard");
  });

  it("tells ids from words", () => {
    expect(isRecordId("cmb1x2y3z4a5b6c7d8e9f0g1h")).toBe(true);
    expect(isRecordId("12345")).toBe(true);
    expect(isRecordId("email-tracking")).toBe(false);
    expect(isRecordId("reimbursements")).toBe(false);
    expect(segmentLabel("site-visits", undefined)).toBe("Site visits");
    expect(segmentLabel("kra", "me")).toBe("KRA");
    expect(segmentLabel("cmb1x2y3z4a5b6c7d8e9f0g1h", "bookings")).toBe("Booking");
    expect(segmentLabel("cmb1x2y3z4a5b6c7d8e9f0g1h", "whatever")).toBe("Details");
  });

  it("keeps the nearest parents when the bar is short of room", () => {
    const parents = [{ label: "Leads", href: "/leads" }, { label: "Lead", href: "/leads/x" }];
    expect(nearestParents(parents, 1)).toEqual([parents[1]]);
    expect(nearestParents(parents, 0)).toEqual([]);
    expect(nearestParents(parents, 5)).toEqual(parents);
  });
});

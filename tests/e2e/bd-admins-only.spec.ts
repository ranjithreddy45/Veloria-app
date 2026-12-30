import { test, expect } from "@playwright/test";
import { ROLE_USERS, dismissTwoFactorBanner, signInAs } from "./helpers";

// ============================================================
// BD CRM is for admins only (BD_CRM_ADMINS_ONLY, src/config/feature-flags.ts).
//
// Every other spec opens /bd as Super Admin (smoke-routes, bd-leads), which
// proves admins still get in. This one signs in as seeded non-admin users and
// checks that each BD address turns them away, through the real route guard
// of a built app. Which roles hold which BD right when the module is open is
// pinned by the unit tests (src/lib/acq).
// ============================================================

test.use({ storageState: { cookies: [], origins: [] } });

const BD_PAGES = ["/bd/dashboard", "/bd/leads", "/bd/deals", "/bd/contracts", "/bd/properties", "/owners"];

for (const role of ["SALES_EXEC", "FINANCE"] as const) {
  test(`BD CRM is closed to ${role}`, async ({ page }) => {
    test.slow();
    const user = ROLE_USERS[role];
    await signInAs(page, user.email, user.password);
    await dismissTwoFactorBanner(page);

    for (const path of BD_PAGES) {
      await page.goto(path);
      await expect(page, `${role} opened ${path}`).toHaveURL(/\/not-authorized/);
    }

    // And nothing in the menu offers it.
    await page.goto("/dashboard");
    await expect(page.locator('a[href^="/bd/"], a[href="/owners"]')).toHaveCount(0);
  });
}

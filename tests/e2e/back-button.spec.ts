import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { whenInteractive } from "./customer-app-data";

// The header's Back arrow (src/lib/nav/back-target.ts), on desktop and at
// phone width. The phone app has no browser bar, so this arrow is the only way
// back out of a lead there. Screenshots land in the visual-tour artifact.

const SHOTS = path.join(__dirname, "visual-tour-shots");
const LIST = "/leads?scope=all&status=NEW";
const LEAD_HREF = /^\/leads\/c[a-z0-9]{15,}$/;

/** The first lead link a person can actually see (the list renders a hidden phone card copy at desktop width). */
async function firstVisibleLead(page: Page) {
  const link = page.locator("#main-content a[href^='/leads/c']:visible").first();
  await expect(link, "the seeded Leads list should show at least one lead").toBeVisible({ timeout: 30_000 });
  const href = (await link.getAttribute("href"))!;
  expect(href).toMatch(LEAD_HREF);
  return { link, href };
}

for (const mode of [
  { id: "desktop", viewport: { width: 1440, height: 900 } },
  { id: "phone", viewport: { width: 390, height: 844 } },
]) {
  test.describe(`header back arrow · ${mode.id}`, () => {
    test.use({ viewport: mode.viewport });

    test("no arrow on the list; lead → Back returns to the same filtered list", async ({ page }) => {
      await page.goto(LIST, { waitUntil: "domcontentloaded" });
      await expect(page.locator("#main-content").getByRole("heading").first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("header-back")).toHaveCount(0);

      const { link, href } = await firstVisibleLead(page);
      // A click before React hydrates is a full page load, which (correctly)
      // counts as arriving from outside; wait so this is an in-app step.
      await whenInteractive(link);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`${href}$`), { timeout: 30_000 });
      const back = page.getByTestId("header-back");
      await expect(back).toBeVisible({ timeout: 30_000 });
      await whenInteractive(back);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(SHOTS, `back-button-${mode.id}-lead.png`) });

      await back.click();
      await expect(page).toHaveURL(/\/leads\?scope=all&status=NEW$/, { timeout: 30_000 });
      await expect(page.getByTestId("header-back")).toHaveCount(0);
    });

    test("opened straight from a link: Back goes up to Leads, with the filters last used there", async ({ page }) => {
      await page.goto(LIST, { waitUntil: "domcontentloaded" });
      await expect(page.locator("#main-content").getByRole("heading").first()).toBeVisible({ timeout: 30_000 });
      const { href } = await firstVisibleLead(page);
      // The filters are remembered once the page is interactive; leaving before
      // that is leaving before the list was ever really used.
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              Object.keys(localStorage).some(
                (k) => k.startsWith("vg:view-memory:v1:") && (localStorage.getItem(k) ?? "").includes("status=NEW"),
              ),
            ),
          { timeout: 30_000 },
        )
        .toBe(true);

      // A fresh load, as from an email or WhatsApp link: no in-app history.
      await page.goto(href, { waitUntil: "domcontentloaded" });
      const back = page.getByTestId("header-back");
      await expect(back).toBeVisible({ timeout: 30_000 });
      await whenInteractive(back);
      await back.click();
      // The list was last seen filtered (LIST above), and filters are kept
      // until the person clears them, so Back lands on that same view.
      await expect(page).toHaveURL(/\/leads\?scope=all&status=NEW$/, { timeout: 30_000 });
    });
  });
}

import path from "node:path";
import { test, expect, type Page } from "@playwright/test";

// The header's Back arrow (src/lib/nav/back-target.ts), on desktop and at
// phone width. The phone app has no browser bar, so this arrow is the only way
// back out of a lead there. Screenshots land in the visual-tour artifact.

const SHOTS = path.join(__dirname, "visual-tour-shots");
const LIST = "/leads?scope=all&status=NEW";
const LEAD_HREF = /^\/leads\/c[a-z0-9]{15,}$/;

async function firstLeadHref(page: Page): Promise<string> {
  const href = await page.evaluate((src) => {
    const re = new RegExp(src);
    const a = [...document.querySelectorAll<HTMLAnchorElement>("#main-content a[href]")].find((el) =>
      re.test(el.getAttribute("href") ?? "")
    );
    return a?.getAttribute("href") ?? null;
  }, LEAD_HREF.source);
  expect(href, "the seeded Leads list should show at least one lead").not.toBeNull();
  return href!;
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

      const href = await firstLeadHref(page);
      await page.locator(`#main-content a[href="${href}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${href}$`), { timeout: 30_000 });
      const back = page.getByTestId("header-back");
      await expect(back).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(SHOTS, `back-button-${mode.id}-lead.png`) });

      await back.click();
      await expect(page).toHaveURL(/\/leads\?scope=all&status=NEW$/, { timeout: 30_000 });
      await expect(page.getByTestId("header-back")).toHaveCount(0);
    });

    test("opened straight from a link: Back goes up to Leads", async ({ page }) => {
      await page.goto(LIST, { waitUntil: "domcontentloaded" });
      await expect(page.locator("#main-content").getByRole("heading").first()).toBeVisible({ timeout: 30_000 });
      const href = await firstLeadHref(page);

      // A fresh load, as from an email or WhatsApp link: no in-app history.
      await page.goto(href, { waitUntil: "domcontentloaded" });
      const back = page.getByTestId("header-back");
      await expect(back).toBeVisible({ timeout: 30_000 });
      await back.click();
      await expect(page).toHaveURL(/\/leads$/, { timeout: 30_000 });
    });
  });
}

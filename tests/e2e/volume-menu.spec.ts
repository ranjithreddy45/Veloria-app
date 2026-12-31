import { test, expect, type Locator, type Page } from "@playwright/test";

// ============================================================
// Volume, in the menu under your initials. Its levels open as a submenu, and
// that submenu was once drawn inside the profile menu, which clipped it to
// nothing: open according to the page, invisible to the person. So this
// clicks a level for real, on a laptop and on a phone.
// ============================================================

/** Move there as a hand does: one jump off "Volume" reads as leaving it, and closes the levels. */
async function moveAndClick(page: Page, item: Locator) {
  const box = (await item.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.mouse.down();
  await page.mouse.up();
}

async function chooseLevels(page: Page, choose: (item: Locator) => Promise<void>) {
  for (const [level, stored] of [["Loud", "0.85"], ["Quiet", "0.25"], ["Normal", "0.55"]] as const) {
    const item = page.getByRole("menuitemradio", { name: level });
    await expect(item).toBeInViewport({ ratio: 1 });
    await choose(item);
    // The list stays open, so the next level can be tried straight away.
    await expect(item).toHaveAttribute("aria-checked", "true");
    expect(await page.evaluate(() => localStorage.getItem("vg:sound:volume"))).toBe(stored);
  }
}

test("the Volume levels can be seen and chosen with a mouse", async ({ page }) => {
  await page.goto("/me/profile");
  await page.getByRole("button", { name: "Your profile and settings" }).click();
  await page.getByRole("menuitem", { name: "Volume" }).click();
  await chooseLevels(page, (item) => moveAndClick(page, item));
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the Volume levels can be seen and tapped", async ({ page }) => {
    await page.goto("/me/profile");
    await page.getByRole("button", { name: "Your profile and settings" }).tap();
    await page.getByRole("menuitem", { name: "Volume" }).tap();
    await chooseLevels(page, (item) => item.tap());
  });
});

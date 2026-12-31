import { expect, test, type Page } from "@playwright/test";
import { createEmployee, ensureOrgSetUp, visibleOnly } from "./helpers";

// A list's search box waits a moment after the last key before it filters. A
// click on a row inside that moment must still open the row: the late filter
// used to replace the address and put the person back on the list.

/** Make opening a record slower than the search box's wait, as on a slow phone. */
async function slowRecordPages(page: Page, path: RegExp) {
  await page.route(
    (url) => path.test(url.pathname),
    async (route) => {
      await new Promise((r) => setTimeout(r, 1_500));
      await route.continue().catch(() => {}); // the page may have moved on
    },
  );
}

const LISTS = [
  { name: "leads", list: "/leads?scope=all", box: /Search name, phone or email/, record: /^\/leads\/c[a-z0-9]{20,}$/, links: 'a[href^="/leads/c"]' },
  { name: "staff directory", list: "/people", box: /Search name, code, email, phone/, record: /^\/people\/c[a-z0-9]{20,}$/, links: 'a[href^="/people/c"]' },
];

for (const l of LISTS) {
  test(`${l.name}: a row clicked right after typing opens, and typing still filters`, async ({ page }) => {
    if (l.list === "/people") {
      await ensureOrgSetUp(page);
      if ((await page.getByRole("main").locator(l.links).count()) === 0) await createEmployee(page, { firstName: "E2E", lastName: "Employee" });
    }
    await page.goto(l.list);
    const main = page.getByRole("main");
    const box = visibleOnly(main.getByPlaceholder(l.box));
    const link = visibleOnly(main.locator(l.links).filter({ hasText: /[a-z]{3}/i }));
    await expect(link).toBeVisible();
    const word = ((await link.textContent()) ?? "").match(/[A-Za-z]{3,}/)![0];

    // Typing filters the list. Re-typed until the page is ready to listen.
    await expect(async () => {
      await box.fill("");
      await box.fill(word);
      await expect(page).toHaveURL(new RegExp(`[?&]q=${word}(&|$)`), { timeout: 4_000 });
    }).toPass({ timeout: 40_000 });
    await expect(link).toBeVisible();

    await slowRecordPages(page, l.record);
    const href = (await link.getAttribute("href"))!;
    await box.fill(word.slice(0, 2)); // the row stays, and the wait starts again
    await link.click();
    await page.waitForURL((u) => u.pathname === href, { timeout: 20_000 });
    await page.waitForTimeout(800); // longer than any search box waits
    expect(new URL(page.url()).pathname).toBe(href);
  });
}

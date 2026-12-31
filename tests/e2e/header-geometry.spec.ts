import { test, expect, type Page } from "@playwright/test";
import { TOUR_SCREENS, measurePageHeader, settleLayout, type PageHeaderGeometry } from "./helpers";

// ============================================================
// Header geometry: the page-header rules, measured on real screens.
//
// The visual tour takes pictures; this spec measures the same screens so the
// header layout can't drift silently. The rules are the new page look
// (src/lib/ui/workspace-look.ts, 31 Dec 2026): one heading row, no module
// chip, no automatic line above the title.
//
//   1440px  - no page shows a module chip beside its title;
//           - the h1 starts at the content edge, at the same x on every
//             route, and an eyebrow or a description, where the page has one,
//             starts at that same x (one left edge);
//           - a PageHeader title on these landing pages ends in the gold
//             full stop;
//           - the "Page actions" cluster, when there is one, is fully on
//             screen and no pill is clipped (focus ring included).
//   390px   - no chip, the h1 starts at the 16px gutter and ends inside the
//             right one (a long title wraps; it never pushes the page
//             sideways), and every pill sits inside [16, 374].
//   loading - PageHeaderSkeleton's title box sits where PageHeader's h1
//             lands, at 1440px and at 390px, measured on the header/skeleton
//             pairs that /style-guide renders (no navigation timing; see the
//             "Loading skeleton" section below).
//
// Routes: every visual-tour screen except /dashboard, which is the hub and
// has its own heading (its tabs get a 390px check of their own). That list
// already includes /leads, /pipeline and /bd/deals. One test per width walks
// all of them, so the cross-route comparison happens in one place; each
// route's problems are soft assertions, reported together at the end, and the
// measurements are attached to the report as JSON.
//
// The exception: a finished page that keeps the header it was signed off
// with (`<PageHeader classic>`, see CLASSIC). It still has its module chip
// and an eyebrow, and the old rules are checked on it instead, so it cannot
// drift either.
// ============================================================

const ROUTES = TOUR_SCREENS.map((s) => s.path).filter((p) => p !== "/dashboard");

/**
 * The pages that pass `classic` to PageHeader: one module chip at the content
 * edge from sm up, an eyebrow above the title row, the h1 right of the chip.
 * Exempt from the no-chip rule and from the cross-route h1 x.
 */
const CLASSIC = new Set(["/sales/dashboard"]);

/** A title that already ends in punctuation takes no gold full stop (TitleDot's own rule). */
const ENDS_IN_PUNCTUATION = /[.!?…:;,)\]]$/;

/** Sub-pixel rounding between routes. */
const SAME_X = 1;
/** The global focus outline reaches 4px past an element: 2px wide at a 2px offset (globals.css). */
const RING = 4;

/** Open a route and measure its header. Null (after a soft failure) when its h1 never renders. */
async function openAndMeasure(page: Page, route: string): Promise<PageHeaderGeometry | null> {
  const response = await page.goto(route, { waitUntil: "domcontentloaded" });
  const status = response?.status() ?? 0;
  expect.soft(status, `${route} responded ${status}`).toBeLessThan(400);
  expect.soft(new URL(page.url()).pathname, `${route} redirected`).toBe(route);

  const h1 = page.locator("#main-content h1").first();
  const shown = await h1.waitFor({ state: "visible", timeout: 30_000 }).then(
    () => true,
    () => false
  );
  expect.soft(shown, `${route}: no visible h1 in #main-content`).toBe(true);
  if (!shown) return null;

  await page.waitForLoadState("load");
  await settleLayout(page);
  return page.evaluate(measurePageHeader, RING);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const px = (n: number) => `${Math.round(n * 10) / 10}px`;

/** The checks every "Page actions" cluster gets at 1440px: on screen, and nothing clipped, focus ring included. */
function expectClusterOnScreen(route: string, g: PageHeaderGeometry) {
  for (const list of g.lists) {
    expect.soft(list.box.left, `${route}: "Page actions" starts off screen`).toBeGreaterThanOrEqual(-SAME_X);
    expect.soft(list.box.right, `${route}: "Page actions" ends at ${px(list.box.right)}, past the ${g.viewportWidth}px viewport`).toBeLessThanOrEqual(g.viewportWidth + SAME_X);
    for (const item of list.items) {
      const onScreen = item.box.left >= -SAME_X && item.box.right <= g.viewportWidth + SAME_X;
      expect.soft(onScreen, `${route}: "${item.label}" is cut by the viewport`).toBe(true);
      expect.soft(item.clippedBy, `${route}: "${item.label}" is clipped by an ancestor`).toBeNull();
    }
  }
}

test.describe("header geometry · 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("no chip, one left edge, the same h1 x on every route, nothing clipped", async ({ page }) => {
    test.setTimeout(10 * 60_000);
    const rows: { route: string; geometry: PageHeaderGeometry }[] = [];

    for (const route of ROUTES) {
      await test.step(route, async () => {
        const g = await openAndMeasure(page, route);
        if (!g) return;
        rows.push({ route, geometry: g });

        // The cluster is on screen and nothing in it is clipped, whichever
        // header the page draws.
        expectClusterOnScreen(route, g);

        if (CLASSIC.has(route)) {
          // A finished page on the classic header: exactly one module chip at
          // the content edge, an eyebrow above the title row, one left edge,
          // and the h1 right of the chip.
          expect.soft(g.header, `${route}: is listed as classic, so it should draw the classic header`).toBe("classic");
          expect.soft(g.visibleChips, `${route}: visible module chips`).toBe(1);
          expect.soft(g.eyebrow, `${route}: no eyebrow above the title row`).not.toBeNull();
          if (!g.chip || !g.h1) return;
          expect.soft(Math.abs(g.chip.left - g.contentLeft), `${route}: chip x ${px(g.chip.left)}, content edge ${px(g.contentLeft)}`).toBeLessThanOrEqual(SAME_X);
          if (g.eyebrow) {
            expect.soft(Math.abs(g.eyebrow.left - g.chip.left), `${route}: eyebrow x ${px(g.eyebrow.left)}, chip x ${px(g.chip.left)}`).toBeLessThanOrEqual(SAME_X);
          }
          if (g.description) {
            expect.soft(Math.abs(g.description.left - g.chip.left), `${route}: description x ${px(g.description.left)}, chip x ${px(g.chip.left)}`).toBeLessThanOrEqual(SAME_X);
          }
          expect.soft(g.h1.left, `${route}: the h1 must start right of the chip`).toBeGreaterThan(g.chip.right);
          return;
        }

        // The new look: no module chip beside the title.
        expect.soft(g.visibleChips, `${route}: visible module chips (the new look has none)`).toBe(0);
        expect.soft(g.header, `${route}: draws the classic header but is not listed in CLASSIC`).not.toBe("classic");
        if (!g.h1) return;

        // One left edge: the title starts at the content edge, and whatever
        // sits above or below it starts there too.
        expect.soft(Math.abs(g.h1.left - g.contentLeft), `${route}: h1 x ${px(g.h1.left)}, content edge ${px(g.contentLeft)}`).toBeLessThanOrEqual(SAME_X);
        if (g.eyebrow) {
          expect.soft(Math.abs(g.eyebrow.left - g.h1.left), `${route}: eyebrow x ${px(g.eyebrow.left)}, h1 x ${px(g.h1.left)}`).toBeLessThanOrEqual(SAME_X);
        }
        if (g.description) {
          expect.soft(Math.abs(g.description.left - g.h1.left), `${route}: description x ${px(g.description.left)}, h1 x ${px(g.h1.left)}`).toBeLessThanOrEqual(SAME_X);
        }

        // Every route here is a landing or a list, so a PageHeader title ends
        // in the gold full stop (unless it already ends in punctuation).
        if (g.header === "look") {
          // h1Text is the authored title plus the full stop when it is drawn.
          const authored = g.titleDot ? g.h1Text.slice(0, -1) : g.h1Text;
          if (!ENDS_IN_PUNCTUATION.test(authored)) {
            expect.soft(g.titleDot, `${route}: "${g.h1Text}" should end in the gold full stop`).toBe(true);
          }
        }
      });
    }

    await test.info().attach("header-geometry-1440.json", {
      body: JSON.stringify(rows, null, 2),
      contentType: "application/json",
    });

    // The cross-route rule: the h1 starts at the same x on every page,
    // whatever module it belongs to, so the title does not jump sideways
    // between sibling pages. The classic pages are left out: their h1 sits
    // right of a chip.
    const h1s = rows.flatMap(({ route, geometry: g }) => (g.h1 && !CLASSIC.has(route) ? [{ route, x: g.h1.left }] : []));
    expect(h1s.length, "routes with an h1 to compare").toBeGreaterThan(1);
    const h1X = median(h1s.map((h) => h.x));
    for (const h of h1s) {
      expect.soft(Math.abs(h.x - h1X), `${h.route}: h1 x ${px(h.x)}, the other routes ${px(h1X)}`).toBeLessThanOrEqual(SAME_X);
    }
  });
});

test.describe("header geometry · 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  /** The phone gutter (#main-content px-4), and the last x a pill may reach. */
  const GUTTER = 16;
  const RIGHT_LIMIT = 390 - GUTTER;

  test("no chip, the title at the 16px gutter, every pill inside the gutters", async ({ page }) => {
    test.setTimeout(10 * 60_000);
    const rows: { route: string; geometry: PageHeaderGeometry }[] = [];

    for (const route of ROUTES) {
      await test.step(route, async () => {
        const g = await openAndMeasure(page, route);
        if (!g) return;
        rows.push({ route, geometry: g });

        // No chip on a phone on any page: the new look has none, and the
        // classic header hides its chip below sm, so the title takes the gutter.
        expect.soft(g.visibleChips, `${route}: module chips visible at 390px`).toBe(0);
        // A classic header always has an eyebrow; the new look only when the page passes one.
        if (CLASSIC.has(route)) expect.soft(g.eyebrow, `${route}: no eyebrow above the title row`).not.toBeNull();
        if (!g.h1) return;
        expect.soft(Math.abs(g.h1.left - GUTTER), `${route}: h1 x ${px(g.h1.left)}, expected ${GUTTER}px`).toBeLessThanOrEqual(SAME_X);
        // A long title wraps inside the gutters; it never pushes the page sideways.
        expect.soft(g.h1.right, `${route}: the h1 ends at ${px(g.h1.right)}, past ${RIGHT_LIMIT}px`).toBeLessThanOrEqual(RIGHT_LIMIT + SAME_X);
        if (g.eyebrow) {
          expect.soft(Math.abs(g.eyebrow.left - GUTTER), `${route}: eyebrow x ${px(g.eyebrow.left)}, expected ${GUTTER}px`).toBeLessThanOrEqual(SAME_X);
          expect.soft(g.eyebrow.right, `${route}: the eyebrow ends at ${px(g.eyebrow.right)}, past ${RIGHT_LIMIT}px`).toBeLessThanOrEqual(RIGHT_LIMIT + SAME_X);
        }
        if (g.description) {
          expect.soft(Math.abs(g.description.left - GUTTER), `${route}: description x ${px(g.description.left)}, expected ${GUTTER}px`).toBeLessThanOrEqual(SAME_X);
          expect.soft(g.description.right, `${route}: the description ends at ${px(g.description.right)}, past ${RIGHT_LIMIT}px`).toBeLessThanOrEqual(RIGHT_LIMIT + SAME_X);
        }

        // The pills wrap below the title when they do not fit beside it; none
        // is cut by the screen edge or the gutter.
        for (const list of g.lists) {
          for (const pill of list.pills) {
            expect.soft(pill.box.left, `${route}: "${pill.label}" starts at ${px(pill.box.left)}, left of the ${GUTTER}px gutter`).toBeGreaterThanOrEqual(GUTTER - SAME_X);
            expect.soft(pill.box.right, `${route}: "${pill.label}" ends at ${px(pill.box.right)}, past ${RIGHT_LIMIT}px`).toBeLessThanOrEqual(RIGHT_LIMIT + SAME_X);
            expect.soft(pill.clippedBy, `${route}: "${pill.label}" is clipped by an ancestor`).toBeNull();
          }
        }
      });
    }

    await test.info().attach("header-geometry-390.json", {
      body: JSON.stringify(rows, null, 2),
      contentType: "application/json",
    });
    expect(rows.length, "routes measured at 390px").toBeGreaterThan(1);
  });

  // /dashboard is left out of the walk above: it has its own heading, two
  // buttons and five tabs (option A, 31 Dec 2026) instead of a pill row. On a
  // phone every tab must be on screen, inside the gutters, and must open.
  test("the /dashboard tabs fit a phone and each one opens", async ({ page }) => {
    test.slow();
    await page.goto("/dashboard");
    const tabs = page.getByRole("tablist", { name: "Dashboard" }).getByRole("tab");
    // The shared session is the seeded SUPER_ADMIN, who has all five.
    await expect(tabs).toHaveCount(5);
    for (const tab of await tabs.all()) {
      const box = await tab.boundingBox();
      const label = (await tab.innerText()).trim();
      expect(box, `/dashboard: "${label}" is on screen`).not.toBeNull();
      expect.soft(box!.x, `/dashboard: "${label}" starts left of the ${GUTTER}px gutter`).toBeGreaterThanOrEqual(GUTTER - SAME_X);
      expect.soft(box!.x + box!.width, `/dashboard: "${label}" ends past ${RIGHT_LIMIT}px`).toBeLessThanOrEqual(RIGHT_LIMIT + SAME_X);
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel")).toHaveCount(1);
    }
    await expect(page).toHaveURL(/tab=team/);
  });

  // The phone bottom bar (owner's design): Dashboard, Leads, Create, My work,
  // Menu. It is pinned to the bottom edge, so the page must end above it.
  test("the bottom bar holds its five buttons, each works, and the page ends above it", async ({ page }) => {
    test.slow();
    await page.goto("/dashboard");
    const bar = page.getByRole("navigation", { name: "Quick navigation" });
    await expect(bar).toBeVisible();
    // The shared session is the seeded SUPER_ADMIN, who has Leads and My work.
    await expect(bar.getByRole("link")).toHaveText(["Dashboard", "Leads", "My work"]);
    await expect(bar.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    const box = (await bar.boundingBox())!;
    expect(Math.round(box.y + box.height), "the bar sits on the bottom edge").toBe(844);
    expect(Math.round(box.width), "the bar is as wide as the screen").toBe(390);

    // The last thing on the page stops above the bar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const end = await page.evaluate(() => document.getElementById("main-content")!.firstElementChild!.getBoundingClientRect().bottom);
    expect(end, "the page's content ends above the bar").toBeLessThanOrEqual(box.y);

    await bar.getByRole("button", { name: "Create new" }).click();
    await expect(page.getByRole("menuitem")).toHaveCount(5);
    await page.keyboard.press("Escape");

    await bar.getByRole("button", { name: "Menu" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await bar.getByRole("link", { name: "Leads" }).click();
    await expect(page).toHaveURL(/\/leads(\?|$)/);
    await expect(bar.getByRole("link", { name: "Leads" })).toHaveAttribute("aria-current", "page");
  });
});

test.describe("phone bottom bar · 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("there is no bottom bar on a laptop", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Quick navigation" })).toBeHidden();
  });
});

// ------------------------------------------------------------
// Loading skeleton (R15)
// ------------------------------------------------------------
//
// R15: when a page replaces its loading skeleton, the title does not move.
// PageHeaderSkeleton's title box must start where PageHeader's h1 lands, left
// and top within 2px, at 1440px and at 390px.
//
// A skeleton is only on screen while a navigation waits for the server, and
// catching one mid-navigation depends on when Next prefetches the route's
// loading state, which CI does not hold still: the client-navigation version
// of this check waited for a /bookings prefetch that never came and measured
// nothing. So the property is checked where it is deterministic. /style-guide
// renders each PageHeader variant above the PageHeaderSkeleton a route's
// loading.tsx draws for it, in two identical boxes (HEADER_PAIRS in
// src/app/style-guide/page.tsx). Both are the real components, laid out by the
// same classes and the same viewport breakpoints as on a route, and each
// position is taken relative to its own box. No prefetch, no network timing,
// no seeded rows; /style-guide is public, so this runs signed out.
//
// The new header has no module chip and draws an eyebrow only when the page
// passes one, so the skeleton has no chip box and reserves an eyebrow line
// only when its route asks for it (`eyebrow`, or `eyebrowLines`). Each pair
// below says whether its header has an eyebrow, and the skeleton must agree.
//
// What it does not cover: which props each route's loading.tsx passes (a
// route whose header has an eyebrow must pass `eyebrow`; bookings, contacts
// and pipeline reserve a two-line phone eyebrow).
// Record pages with bespoke headers (bd/dashboard, beo/[id], kitchen/[id],
// packages/[packageId] and the like) have no loading.tsx of their own — a new
// route boundary trips Next.js router race vercel/next.js#98684, pinned by
// src/app/route-loading-boundaries.test.ts — so they show the generic
// (dashboard)/loading.tsx skeleton, which is not drawn from their headers.

const SKELETON_VIEWPORTS = [
  { label: "1440", width: 1440, height: 900 },
  { label: "390", width: 390, height: 844 },
] as const;

/** Tailwind's sm breakpoint: below it a count eyebrow may wrap, and the title shares its row with the buttons. */
const SM = 640;
/** R15's tolerance between the skeleton's title box and the settled h1. */
const TITLE_MATCH = 2;
/** The eyebrow's height: one 13px line at line-height 1.375 (18px), or two plus the eyebrow row's 4px gap. */
const EYEBROW_HEIGHT = { 1: 18, 2: 40 } as const;

/**
 * The pairs /style-guide must render, by `data-header-pair`, and the state
 * each one exists to show, so a pair that stops showing it fails here rather
 * than passing without testing anything:
 *
 *   eyebrow           the page's own eyebrow, no action cluster;
 *   module-eyebrow    no eyebrow passed, so the header draws none and the
 *                     title comes first (the id dates from when the module's
 *                     name was put there);
 *   actions-meta      an eyebrow, an action cluster and a meta row
 *                     (PageHeaderSkeleton eyebrow actions={1} meta);
 *   two-line-eyebrow  an eyebrow of counts that is two lines below sm and one
 *                     from sm up (eyebrowLines={2}), with an action cluster.
 */
const SKELETON_PAIRS: readonly { id: string; eyebrow: boolean; actions: boolean; phoneEyebrowLines: 1 | 2 }[] = [
  { id: "eyebrow", eyebrow: true, actions: false, phoneEyebrowLines: 1 },
  { id: "module-eyebrow", eyebrow: false, actions: false, phoneEyebrowLines: 1 },
  { id: "actions-meta", eyebrow: true, actions: true, phoneEyebrowLines: 1 },
  { id: "two-line-eyebrow", eyebrow: true, actions: true, phoneEyebrowLines: 2 },
];

type HeaderPairGeometry = {
  id: string;
  /** Widths of the pair's two boxes: the comparison only means something when they match. */
  headerBoxWidth: number;
  skeletonBoxWidth: number;
  /** The h1, and the skeleton's title box, each relative to its own box. Null when missing. */
  h1: { left: number; top: number } | null;
  title: { left: number; top: number } | null;
  /** Height of the header's eyebrow and of the skeleton's eyebrow placeholder (null when absent). */
  headerEyebrow: number | null;
  skeletonEyebrow: number | null;
  /** Whether a module chip, or a placeholder box before the skeleton's title box, is on screen (neither should be). */
  headerChip: boolean;
  skeletonChip: boolean;
  /** Pills on screen in the header's cluster, and pill placeholders in the skeleton's action slot. */
  headerPills: number;
  skeletonPills: number;
  /** Each heading row's computed align-items: where the buttons sit beside the title block. The two must match. */
  headerAlign: string | null;
  skeletonAlign: string | null;
};

/**
 * Measure every header/skeleton pair on /style-guide. Runs IN THE PAGE:
 * `page.evaluate(measureHeaderPairs)`. Self-contained, because Playwright
 * serialises it; it may not call anything defined outside its own body.
 *
 * Both components nest root > [eyebrow] + row > title block > title row. The
 * h1 (and the skeleton's title box, marked data-skeleton-part="title") is the
 * title row's first child. The eyebrow, the row and the action slot are
 * marked data-part="eyebrow" / "row" / "actions" in both.
 */
function measureHeaderPairs(): HeaderPairGeometry[] {
  const rendered = (el: Element | null | undefined): boolean => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const within = (el: Element | null | undefined, box: Element | null | undefined) => {
    if (!el || !box) return null;
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return { left: r.left - b.left, top: r.top - b.top };
  };
  const heightOf = (el: Element | null | undefined) => (el && rendered(el) ? el.getBoundingClientRect().height : null);
  const widthOf = (el: Element | null | undefined) => (el ? el.getBoundingClientRect().width : 0);
  const alignOf = (el: Element | null | undefined) => (el ? getComputedStyle(el).alignItems : null);

  return Array.from(document.querySelectorAll("[data-header-pair]")).map((pair) => {
    const headerBox = pair.querySelector(':scope > [data-pair-part="header"]');
    const skeletonBox = pair.querySelector(':scope > [data-pair-part="skeleton"]');

    const headerRoot = headerBox?.querySelector('[data-slot="page-header"]') ?? null;
    const h1 = headerRoot?.querySelector("h1") ?? null;

    const skeletonRoot = skeletonBox?.querySelector('[data-slot="page-header-skeleton"]') ?? null;
    const title = skeletonRoot?.querySelector('[data-skeleton-part="title"]') ?? null;
    const slot = skeletonRoot?.querySelector('[data-part="actions"]') ?? null;

    return {
      id: pair.getAttribute("data-header-pair") ?? "",
      headerBoxWidth: widthOf(headerBox),
      skeletonBoxWidth: widthOf(skeletonBox),
      h1: within(h1, headerBox),
      title: within(title, skeletonBox),
      headerEyebrow: heightOf(headerRoot?.querySelector(':scope > [data-part="eyebrow"]')),
      skeletonEyebrow: heightOf(skeletonRoot?.querySelector(':scope > [data-part="eyebrow"]')),
      headerChip: rendered(headerBox?.querySelector('[data-slot="module-chip"]')),
      skeletonChip: rendered(title?.previousElementSibling),
      headerPills: Array.from(headerBox?.querySelectorAll('[data-slot="quick-action"]') ?? []).filter((el) => rendered(el)).length,
      skeletonPills: slot ? Array.from(slot.children).filter((el) => rendered(el)).length : 0,
      headerAlign: alignOf(headerRoot?.querySelector(':scope > [data-part="row"]')),
      skeletonAlign: alignOf(skeletonRoot?.querySelector(':scope > [data-part="row"]')),
    };
  });
}

for (const { label, width, height } of SKELETON_VIEWPORTS) {
  test.describe(`header geometry · loading skeleton · ${label}`, () => {
    // Signed out: /style-guide is public, and this way the check needs nothing
    // from the shared admin session.
    test.use({ viewport: { width, height }, storageState: { cookies: [], origins: [] } });

    test("PageHeaderSkeleton's title box sits where PageHeader's h1 lands", async ({ page }) => {
      const response = await page.goto("/style-guide", { waitUntil: "domcontentloaded" });
      const status = response?.status() ?? 0;
      expect(status, `/style-guide responded ${status}`).toBeLessThan(400);
      expect(new URL(page.url()).pathname, "/style-guide redirected (it must stay public)").toBe("/style-guide");

      // The page is server-rendered whole, so once one pair is up they all are;
      // which pairs are there is checked by id below, with a clearer message.
      await expect(page.locator("[data-header-pair]").first()).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState("load");
      // Fonts loaded: the eyebrow's width decides whether it wraps.
      await settleLayout(page);

      const measured = await page.evaluate(measureHeaderPairs);
      await test.info().attach(`header-geometry-skeleton-${label}.json`, {
        body: JSON.stringify(measured, null, 2),
        contentType: "application/json",
      });
      expect(
        measured.map((m) => m.id).sort(),
        "the header/skeleton pairs on /style-guide (HEADER_PAIRS there, SKELETON_PAIRS here)"
      ).toEqual(SKELETON_PAIRS.map((p) => p.id).sort());

      const phone = width < SM;
      for (const pair of SKELETON_PAIRS) {
        const m = measured.find((x) => x.id === pair.id);
        if (!m) continue;
        const at = `${pair.id} at ${label}px`;

        // The two boxes are the same width, so the two layouts are comparable.
        expect.soft(Math.abs(m.headerBoxWidth - m.skeletonBoxWidth), `${at}: header box ${px(m.headerBoxWidth)} wide, skeleton box ${px(m.skeletonBoxWidth)}`).toBeLessThanOrEqual(SAME_X);
        expect.soft(m.h1, `${at}: no h1 in the PageHeader`).not.toBeNull();
        expect.soft(m.title, `${at}: no data-skeleton-part="title" box in the PageHeaderSkeleton`).not.toBeNull();

        // No module chip in the header, and no chip box before the
        // skeleton's title box, at any width.
        expect.soft(m.headerChip, `${at}: a module chip is on screen (the new look has none)`).toBe(false);
        expect.soft(m.skeletonChip, `${at}: the skeleton draws a box before its title box`).toBe(false);
        // The pair shows the state it is there for. Eyebrow: there exactly
        // when the pair's page passes one; one line, or two below sm for the
        // count eyebrow. The skeleton reserves a line exactly when the header
        // has one, or the title moves by a line when the page lands.
        expect.soft(m.headerEyebrow !== null, `${at}: an eyebrow above the PageHeader's title row`).toBe(pair.eyebrow);
        expect.soft(
          m.skeletonEyebrow !== null,
          `${at}: an eyebrow placeholder in the skeleton (the header ${m.headerEyebrow === null ? "has no eyebrow" : "has one"})`
        ).toBe(m.headerEyebrow !== null);
        const lines = phone ? pair.phoneEyebrowLines : 1;
        if (m.headerEyebrow !== null) {
          expect.soft(
            Math.abs(m.headerEyebrow - EYEBROW_HEIGHT[lines]),
            `${at}: the PageHeader eyebrow is ${px(m.headerEyebrow)} tall; ${lines} line${lines === 1 ? "" : "s"} is ${EYEBROW_HEIGHT[lines]}px`
          ).toBeLessThanOrEqual(TITLE_MATCH);
        }
        if (m.headerEyebrow !== null && m.skeletonEyebrow !== null) {
          expect.soft(
            Math.abs(m.skeletonEyebrow - m.headerEyebrow),
            `${at}: the skeleton's eyebrow placeholder is ${px(m.skeletonEyebrow)} tall, the PageHeader's eyebrow ${px(m.headerEyebrow)}`
          ).toBeLessThanOrEqual(TITLE_MATCH);
        }
        // Actions: a cluster with a pill in the header exactly when the
        // skeleton reserves one, and the two roots aligned the same way.
        expect.soft(m.headerPills > 0, `${at}: ${m.headerPills} pill(s) in the PageHeader's cluster`).toBe(pair.actions);
        expect.soft(m.skeletonPills > 0, `${at}: ${m.skeletonPills} pill placeholder(s) in the skeleton`).toBe(pair.actions);
        expect.soft(m.headerAlign, `${at}: no heading row (data-part="row") in the PageHeader`).not.toBeNull();
        expect.soft(m.skeletonAlign, `${at}: the skeleton row's align-items`).toBe(m.headerAlign);

        // R15: the title box starts where the h1 does.
        if (!m.h1 || !m.title) continue;
        expect.soft(
          Math.abs(m.title.left - m.h1.left),
          `${at}: skeleton title x ${px(m.title.left)}, h1 x ${px(m.h1.left)} (from each box's left edge)`
        ).toBeLessThanOrEqual(TITLE_MATCH);
        expect.soft(
          Math.abs(m.title.top - m.h1.top),
          `${at}: skeleton title y ${px(m.title.top)}, h1 y ${px(m.h1.top)} (from each box's top; eyebrow ${m.skeletonEyebrow === null ? "none" : px(m.skeletonEyebrow)} in the skeleton, ${m.headerEyebrow === null ? "none" : px(m.headerEyebrow)} in the header)`
        ).toBeLessThanOrEqual(TITLE_MATCH);
      }
    });
  });
}

import { createElement as h, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Tabs as TabsPrimitive } from "radix-ui";
import { describe, expect, it, vi } from "vitest";

// ============================================================
// The list card pieces: what each one says to a screen reader, and that the
// pieces render on the server (no hooks, no "use client").
// ============================================================

// next/link needs the app router around it; a plain <a> is all these tests read.
vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => {
    const { href, children, ...rest } = props;
    for (const key of ["scroll", "prefetch", "replace"]) delete rest[key];
    return h("a", { href: href as string, ...rest }, children as ReactNode);
  },
}));

import {
  ListBody,
  ListCard,
  ListPager,
  ListSearch,
  ListTab,
  ListTabs,
  ListTabsList,
  ListTabsTrigger,
  ListToolbar,
  SectionCard,
  listRange,
  listToolClass,
} from "./list-card";

const html = (node: ReactNode) => renderToStaticMarkup(node);

describe("listRange", () => {
  it("names the rows on the open page", () => {
    expect(listRange(1, 25, 140)).toBe("1–25 of 140");
    expect(listRange(6, 25, 140)).toBe("126–140 of 140");
    expect(listRange(1, 25, 7)).toBe("1–7 of 7");
  });

  it("groups digits the Indian way and has words for an empty list", () => {
    expect(listRange(2, 500, 123456)).toBe("501–1,000 of 1,23,456");
    expect(listRange(1, 25, 0)).toBe("0 results");
  });
});

describe("listToolClass", () => {
  it("turns plum while a filter is on, without keeping the plain colours", () => {
    expect(listToolClass()).toContain("border-border");
    const on = listToolClass(true);
    expect(on).toContain("border-primary");
    expect(on).toContain("text-primary");
    expect(on).not.toContain("border-border");
    expect(on).not.toContain("text-foreground");
  });
});

// ListTabs and ListTab require `children`, and createElement's types want a
// required prop inside the props object; these tests pass children as
// arguments, as JSX does.
const kids = h as unknown as (
  type: typeof ListTabs | typeof ListTab,
  props: Record<string, unknown>,
  ...children: ReactNode[]
) => ReactElement;

describe("ListTabs", () => {
  it("is a nav of links when the tabs have addresses, and marks the open one", () => {
    const out = html(
      kids(ListTabs, { label: "Invoices by status" },
        kids(ListTab, { href: "/invoices", active: true, count: 1400 }, "All"),
        kids(ListTab, { href: "/invoices?status=OVERDUE", count: 0 }, "Overdue")),
    );
    expect(out).toMatch(/^<nav[^>]*aria-label="Invoices by status"/);
    expect(out).toContain('aria-current="page"');
    expect(out.match(/aria-current/g)).toHaveLength(1);
    expect(out).toContain('href="/invoices?status=OVERDUE"');
    expect(out).toContain(">1,400<");
    // A count of nought is still a count.
    expect(out).toContain(">0<");
    expect(out).not.toContain("aria-pressed");
  });

  it("is a group of pressed / not pressed buttons when the tabs only narrow the list", () => {
    const out = html(
      kids(ListTabs, { label: "Type" },
        kids(ListTab, { active: true, onClick: () => {} }, "All"),
        kids(ListTab, { onClick: () => {} }, "Corporate")),
    );
    expect(out).toMatch(/^<div[^>]*role="group"/);
    expect(out).toContain('aria-pressed="true"');
    expect(out).toContain('aria-pressed="false"');
    expect(out).toContain('type="button"');
    expect(out).not.toContain("<a ");
    // No count asked for, none drawn.
    expect(out).not.toContain("tabular-nums");
  });

  it("keeps the right-hand slot outside the scrolling tabs", () => {
    const out = html(
      kids(ListTabs, { label: "Bookings", end: h("span", { id: "switch" }, "List") },
        kids(ListTab, { href: "/bookings", active: true }, "All")),
    );
    expect(out).toMatch(/^<div[^>]*data-slot="list-tabs"/);
    expect(out.indexOf("</nav>")).toBeLessThan(out.indexOf('id="switch"'));
  });

  it("draws a real tablist inside a Tabs root", () => {
    const out = html(
      h(TabsPrimitive.Root, { defaultValue: "a" },
        h(ListTabsList, { "aria-label": "Sections" },
          h(ListTabsTrigger, { value: "a", count: 3 }, "Open"),
          h(ListTabsTrigger, { value: "b" }, "Closed")),
        h(TabsPrimitive.Content, { value: "a" }, "rows")),
    );
    expect(out).toContain('role="tablist"');
    expect(out.match(/role="tab"/g)).toHaveLength(2);
    expect(out).toContain('aria-selected="true"');
    expect(out).toContain('data-state="active"');
  });
});

describe("the rest of the list card", () => {
  it("stacks toolbar, rows and pager in one card", () => {
    const out = html(
      h(ListCard, null,
        h(ListToolbar, { end: h("button", { type: "button" }, "Export") },
          h(ListSearch, { placeholder: "Search invoices", defaultValue: "" })),
        h(ListBody, null, "rows"),
        h(ListPager, { summary: listRange(2, 25, 140), page: 2, pageCount: 6, onPage: () => {} })),
    );
    expect(out).toMatch(/^<div[^>]*data-slot="list-card"/);
    expect(out).toContain('data-frame=""');
    expect(out).toContain('type="search"');
    // The placeholder is the box's name when no label is given.
    expect(out).toContain('aria-label="Search invoices"');
    expect(out).toContain("26–50 of 140");
    expect(out).toContain('aria-label="Previous page"');
    expect(out).toContain('aria-label="Next page"');
    expect(out).not.toContain('disabled=""');
  });

  it("switches off the step that has nowhere to go, and links the other when pages have addresses", () => {
    const first = html(h(ListPager, { page: 1, pageCount: 3, hrefFor: (p: number) => `/x?page=${p}` }));
    expect(first).toMatch(/<button[^>]*aria-label="Previous page"[^>]*disabled/);
    expect(first).toContain('href="/x?page=2"');
    const only = html(h(ListPager, { page: 1, pageCount: 0, onPage: () => {} }));
    expect(only.match(/disabled=""/g)).toHaveLength(2);
    expect(only).toContain("1 / 1");
  });
});

describe("SectionCard", () => {
  it("has a heading row only when there is something to put in it", () => {
    const full = html(h(SectionCard, { title: "Collections", description: "By month", action: h("a", { href: "/collections" }, "Open") }, "body"));
    expect(full).toContain("<h2");
    expect(full).toContain("Collections");
    expect(full).toContain("By month");
    expect(full).toContain('href="/collections"');
    expect(html(h(SectionCard, null, "body"))).not.toContain("<header");
  });
});

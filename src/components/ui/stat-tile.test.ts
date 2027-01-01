import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// ============================================================
// StatTile and MetricStrip: the marks the staff look is written against
// (globals.css, "Interactive design"), and that a tile with an address is a
// link. The look itself is CSS; these only pin what it hangs on.
// ============================================================

vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => {
    const { href, children, ...rest } = props;
    for (const key of ["scroll", "prefetch", "replace"]) delete rest[key];
    return h("a", { href: href as string, ...rest }, children as ReactNode);
  },
}));

import { MetricStrip } from "./metric-strip";
import { StatTile } from "./stat-tile";

const html = (node: ReactNode) => renderToStaticMarkup(node);

describe("StatTile", () => {
  it("carries the marks the look is written against", () => {
    const out = html(h(StatTile, { label: "Billed", value: "₹1.14 Cr", sub: "33 confirmed bookings", icon: h("i") }));
    expect(out).toMatch(/^<div[^>]*data-slot="stat-tile"/);
    for (const part of ["band", "label-box", "label", "chip", "arrow", "value", "sub"]) {
      expect(out, part).toContain(`data-part="${part}"`);
    }
    expect(out).toContain("Billed");
    expect(out).toContain("₹1.14 Cr");
    expect(out).toContain("33 confirmed bookings");
    expect(out).not.toContain("data-icon");
  });

  it("keeps its corners outside the staff app", () => {
    expect(html(h(StatTile, { label: "a", value: 1 }))).toContain("rounded-[var(--look-r-card,22px)]");
  });

  it("is a link when it has an address, and keeps its icon when asked", () => {
    const out = html(h(StatTile, { label: "Received", value: "₹41.64L", href: "/payments", showIcon: true, icon: h("i") }));
    expect(out).toMatch(/^<a[^>]*href="\/payments"/);
    expect(out).toContain('data-slot="stat-tile"');
    expect(out).toContain('data-icon="show"');
  });

  it("draws the trend and the change lines when given", () => {
    const out = html(h(StatTile, { label: "Won", value: 4, delta: 2, deltaLabel: "vs last week", trend: { text: "+12% vs last month", tone: "up" } }));
    expect(out).toContain('data-part="trend"');
    expect(out).toContain("+12% vs last month");
    expect(out).toContain('data-part="delta"');
    expect(out).toContain("vs last week");
  });
});

describe("MetricStrip", () => {
  it("is one box around its tiles", () => {
    const out = html(h(MetricStrip, { "aria-label": "Totals" }, h(StatTile, { label: "a", value: 1 }), h(StatTile, { label: "b", value: 2 })));
    expect(out).toMatch(/^<div[^>]*data-slot="metric-strip"/);
    expect(out).toContain('aria-label="Totals"');
    expect(out.match(/data-slot="stat-tile"/g)).toHaveLength(2);
  });
});

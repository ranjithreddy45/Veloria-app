import { describe, expect, it } from "vitest";
import { leavesPage, type LinkClick } from "./leaving-click";

const here = "https://app.test/leads?scope=all&q=sy";
const click = (href: string, more: Partial<LinkClick> = {}): LinkClick => ({ href, target: "", download: false, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more });

describe("leavesPage", () => {
  it("is true for a plain click on another page", () => {
    expect(leavesPage(click("https://app.test/leads/abc"), here)).toBe(true);
    expect(leavesPage(click("/contacts/abc", { target: "_self" }), here)).toBe(true);
    expect(leavesPage(click("https://other.test/leads"), here)).toBe(true);
  });

  it("is false for the same list with other filters", () => {
    expect(leavesPage(click("https://app.test/leads?scope=all&page=2"), here)).toBe(false);
    expect(leavesPage(click("#top"), here)).toBe(false);
  });

  it("is false when this tab stays where it is", () => {
    const to = "https://app.test/leads/abc";
    for (const more of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { target: "_blank" }, { download: true }]) {
      expect(leavesPage(click(to, more), here)).toBe(false);
    }
    expect(leavesPage(click("mailto:a@test.local"), here)).toBe(false);
    expect(leavesPage(click("tel:+910000000000"), here)).toBe(false);
    expect(leavesPage(click("http://"), here)).toBe(false);
  });
});

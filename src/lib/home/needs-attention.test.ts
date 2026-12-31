import { describe, expect, it } from "vitest";
import { dueText, mixRows, verbFor, type AttentionRow } from "./needs-attention";

const row = (id: string): AttentionRow => ({ id, kind: "followup", name: id, what: "", ownerId: null, ownerName: null, dueKey: null, amount: null, href: "/" });
const ids = (rows: AttentionRow[]) => rows.map((r) => r.id);

describe("mixRows", () => {
  it("takes one of each in turn and keeps each list's order", () => {
    expect(ids(mixRows([[row("a1"), row("a2"), row("a3")], [row("b1")], [row("c1"), row("c2")]]))).toEqual(["a1", "b1", "c1", "a2", "c2", "a3"]);
  });
  it("copes with nothing", () => {
    expect(mixRows([])).toEqual([]);
    expect(mixRows([[], []])).toEqual([]);
  });
});

describe("dueText", () => {
  it("names today and yesterday, and shows the year only when it differs", () => {
    expect(dueText("2027-01-01", "2027-01-01")).toBe("Today");
    expect(dueText("2026-12-31", "2027-01-01")).toBe("Yesterday");
    expect(dueText("2026-12-17", "2026-12-31")).toBe("17 Dec");
    expect(dueText("2026-12-17", "2027-01-01")).toBe("17 Dec 2026");
  });
});

describe("verbFor", () => {
  it("only tells the person who holds a lead to follow it up", () => {
    expect(verbFor({ kind: "followup", ownerId: "me" }, "me")).toBe("Follow up");
    expect(verbFor({ kind: "followup", ownerId: "other" }, "me")).toBe("Open lead");
    expect(verbFor({ kind: "followup", ownerId: null }, "me")).toBe("Assign");
    expect(verbFor({ kind: "payment", ownerId: "me" }, "me")).toBe("Open invoice");
    expect(verbFor({ kind: "approval", ownerId: "me" }, "me")).toBe("Review");
  });
});

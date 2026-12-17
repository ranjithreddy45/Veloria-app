import { describe, expect, it } from "vitest";
import {
  expandSeparateEvents,
  checkSeparateEventReason,
  duplicateQuoteMessage,
  findBlockingQuote,
  isBlockingQuote,
  isSeparateEventNote,
  SEPARATE_EVENT_NOTE_PREFIX,
} from "./quote-duplicates";

describe("isBlockingQuote", () => {
  it("every live status blocks; rejected, replaced and tier options don't", () => {
    for (const s of ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "CONVERTED"])
      expect(isBlockingQuote({ status: s })).toBe(true);
    expect(isBlockingQuote({ status: "REJECTED" })).toBe(false);
    expect(isBlockingQuote({ status: "SENT", supersededById: "x" })).toBe(false);
    expect(isBlockingQuote({ status: "SENT", tierLabel: "GOLD" })).toBe(false);
  });
});

describe("findBlockingQuote", () => {
  it("returns the issued live quote first, else the newest, or null", () => {
    const rows = [
      { id: "a", status: "REJECTED", createdAt: "2026-12-10" },
      { id: "b", status: "SENT", createdAt: "2026-12-01" },
      { id: "c", status: "DRAFT", createdAt: "2026-12-05" },
    ];
    expect(findBlockingQuote(rows)?.id).toBe("b"); // issued beats a newer draft
    expect(findBlockingQuote(rows.filter((r) => r.id !== "b"))?.id).toBe("c");
    expect(findBlockingQuote([{ id: "a", status: "REJECTED" }])).toBeNull();
    expect(findBlockingQuote([])).toBeNull();
  });
});

describe("checkSeparateEventReason", () => {
  it("needs a real reason, trimmed and bounded", () => {
    expect(checkSeparateEventReason("   ").ok).toBe(false);
    expect(checkSeparateEventReason("wedding").ok).toBe(false);
    expect(checkSeparateEventReason("x".repeat(301)).ok).toBe(false);
    expect(checkSeparateEventReason("  Engagement   on 12 Jan  ")).toEqual({ ok: true, reason: "Engagement on 12 Jan" });
  });
});

describe("messages and markers", () => {
  it("words the refusal for drafts and quotes waiting for approval", () => {
    expect(duplicateQuoteMessage("VG-Q-1", false, "DRAFT")).toMatch(/draft.*change it/);
    expect(duplicateQuoteMessage("VG-Q-1", true, "PENDING_APPROVAL")).toMatch(/waiting for approval/);
  });
  it("points editors to Edit quote and everyone else to Request revision", () => {
    expect(duplicateQuoteMessage("VG-Q-00012", true)).toMatch(/VG-Q-00012.*Edit quote/);
    expect(duplicateQuoteMessage("VG-Q-00012", false)).toMatch(/Request revision/);
  });
  it("recognises the separate-event creation note", () => {
    expect(isSeparateEventNote(`${SEPARATE_EVENT_NOTE_PREFIX} engagement (VG-Q-1 created)`)).toBe(true);
    expect(isSeparateEventNote("VG-Q-1 created")).toBe(false);
    expect(isSeparateEventNote(null)).toBe(false);
  });
});

describe("expandSeparateEvents", () => {
  it("follows new versions and tier siblings, not unrelated quotes", () => {
    const rows = [
      { id: "a", supersededById: "b" },
      { id: "b", supersededById: null, quoteGroupId: "g" },
      { id: "c", quoteGroupId: "g" },
      { id: "d" },
    ];
    expect([...expandSeparateEvents(rows, new Set(["a"]))].sort()).toEqual(["a", "b", "c"]);
    expect(expandSeparateEvents(rows, new Set()).size).toBe(0);
  });
});

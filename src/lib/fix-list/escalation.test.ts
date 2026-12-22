import { describe, expect, it } from "vitest";
import {
  ageInDays,
  emailList,
  fixListDay,
  fixStage,
  inDigestWindow,
  parseFixListMode,
  planFixSync,
  type ExistingFixRow,
} from "./escalation";
import type { FixCandidate } from "./types";

// India is UTC+05:30: 04:30Z = 10:00 IST.
const at = (iso: string) => new Date(iso);

describe("fix list: age and stage", () => {
  it("counts whole India calendar days", () => {
    const now = at("2026-12-22T04:30:00Z"); // Tue 22 Dec, 10:00 IST
    expect(ageInDays(at("2026-12-22T00:00:00Z"), now)).toBe(0); // 05:30 IST today
    expect(ageInDays(at("2026-12-21T18:30:00Z"), now)).toBe(0); // 00:00 IST today
    expect(ageInDays(at("2026-12-21T15:30:00Z"), now)).toBe(1); // 21:00 IST yesterday
    expect(ageInDays(at("2026-12-19T04:30:00Z"), now)).toBe(3);
    expect(ageInDays(at("2026-12-15T18:29:00Z"), now)).toBe(7); // 23:59 IST on the 15th
    expect(ageInDays(at("2026-12-15T18:30:00Z"), now)).toBe(6); // 00:00 IST on the 16th
  });

  it("is never negative for a future 'since'", () => {
    expect(ageInDays(at("2026-12-25T00:00:00Z"), at("2026-12-22T04:30:00Z"))).toBe(0);
  });

  it("escalates at 3 and 7 days", () => {
    expect([0, 1, 2].map(fixStage)).toEqual(["OWNER", "OWNER", "OWNER"]);
    expect([3, 4, 6].map(fixStage)).toEqual(["MANAGER", "MANAGER", "MANAGER"]);
    expect([7, 30].map(fixStage)).toEqual(["OWNER_REPORT", "OWNER_REPORT"]);
  });

  it("names the India day", () => {
    expect(fixListDay(at("2026-12-22T18:29:00Z"))).toBe("2026-12-22");
    expect(fixListDay(at("2026-12-22T18:30:00Z"))).toBe("2026-12-23");
  });

  it("sends only from 10:00 to 11:59 India time", () => {
    expect(inDigestWindow(at("2026-12-22T04:29:00Z"))).toBe(false); // 09:59
    expect(inDigestWindow(at("2026-12-22T04:30:00Z"))).toBe(true); // 10:00
    expect(inDigestWindow(at("2026-12-22T06:29:00Z"))).toBe(true); // 11:59
    expect(inDigestWindow(at("2026-12-22T06:30:00Z"))).toBe(false); // 12:00
  });
});

describe("fix list: mode and addresses", () => {
  it("is off unless it says preview or on", () => {
    expect(parseFixListMode(undefined)).toBe("off");
    expect(parseFixListMode("")).toBe("off");
    expect(parseFixListMode("yes")).toBe("off");
    expect(parseFixListMode(" Preview ")).toBe("preview");
    expect(parseFixListMode("ON")).toBe("on");
  });

  it("reads a comma list of addresses", () => {
    expect(emailList("A@x.com, b@y.in;a@x.com bad")).toEqual(["a@x.com", "b@y.in"]);
    expect(emailList(undefined)).toEqual([]);
  });
});

describe("fix list: sync plan", () => {
  const now = at("2026-12-22T05:00:00Z");
  const cand = (recordId: string, over: Partial<FixCandidate> = {}): FixCandidate => ({
    checkKey: "lead_paid_not_won",
    recordType: "Lead",
    recordId,
    ownerUserId: "u1",
    label: `Lead ${recordId}`,
    href: `/leads/${recordId}`,
    ...over,
  });
  const row = (recordId: string, over: Partial<ExistingFixRow> = {}): ExistingFixRow => ({
    id: `row-${recordId}`,
    recordId,
    recordType: "Lead",
    ownerUserId: "u1",
    label: `Lead ${recordId}`,
    href: `/leads/${recordId}`,
    resolvedAt: null,
    ...over,
  });

  it("creates new items with the check's since, else now", () => {
    const since = at("2026-12-10T10:00:00Z");
    const plan = planFixSync("lead_paid_not_won", [cand("a", { since }), cand("b")], [], now);
    expect(plan.creates.map((c) => [c.recordId, c.since])).toEqual([
      ["a", since],
      ["b", now],
    ]);
    expect(plan.creates[0]).toMatchObject({ checkKey: "lead_paid_not_won", firstSeenAt: now, lastSeenAt: now });
  });

  it("ignores a since in the future or invalid", () => {
    const plan = planFixSync("x", [cand("a", { since: at("2027-01-01T00:00:00Z") }), cand("b", { since: new Date("nope") })], [], now);
    expect(plan.creates.map((c) => c.since)).toEqual([now, now]);
  });

  it("only touches items seen again with nothing changed", () => {
    const plan = planFixSync("x", [cand("a")], [row("a")], now);
    expect(plan).toEqual({ creates: [], updates: [], touchIds: ["row-a"], resolveIds: [] });
  });

  it("refreshes owner, label and link but keeps since", () => {
    const plan = planFixSync("x", [cand("a", { ownerUserId: "u2", label: "New" })], [row("a")], now);
    expect(plan.updates).toEqual([
      { id: "row-a", data: { recordType: "Lead", ownerUserId: "u2", label: "New", href: "/leads/a", lastSeenAt: now } },
    ]);
    expect(plan.updates[0].data).not.toHaveProperty("since");
  });

  it("re-opens a fixed item that came back, counting from again", () => {
    const plan = planFixSync("x", [cand("a")], [row("a", { resolvedAt: at("2026-12-20T00:00:00Z") })], now);
    expect(plan.updates).toEqual([
      { id: "row-a", data: { recordType: "Lead", ownerUserId: "u1", label: "Lead a", href: "/leads/a", lastSeenAt: now, resolvedAt: null, since: now } },
    ]);
  });

  it("resolves open items the check no longer finds, and leaves fixed ones alone", () => {
    const plan = planFixSync("x", [cand("a")], [row("a"), row("b"), row("c", { resolvedAt: at("2026-12-01T00:00:00Z") })], now);
    expect(plan.resolveIds).toEqual(["row-b"]);
  });

  it("a check that found nothing resolves all its open items", () => {
    expect(planFixSync("x", [], [row("a"), row("b")], now).resolveIds).toEqual(["row-a", "row-b"]);
  });

  it("takes one candidate per record", () => {
    const plan = planFixSync("x", [cand("a", { label: "first" }), cand("a", { label: "second" })], [], now);
    expect(plan.creates.map((c) => c.label)).toEqual(["first"]);
  });

  it("never writes a dismissal field", () => {
    const plan = planFixSync("x", [cand("a", { label: "changed" }), cand("b")], [row("a"), row("b", { resolvedAt: now })], now);
    for (const u of plan.updates) {
      expect(u.data).not.toHaveProperty("dismissedAt");
      expect(u.data).not.toHaveProperty("dismissReason");
    }
  });
});

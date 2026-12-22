import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ageInDays,
  emailList,
  escalationStage,
  fixListDay,
  fixStage,
  inDigestWindow,
  parseFixListMode,
  planFixSync,
  remindedDays,
  withTimeout,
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

  it("escalates from the first reminder, not from when the problem began", () => {
    const now = at("2026-12-22T04:30:00Z");
    expect(remindedDays(null, now)).toBeNull();
    expect(escalationStage(null, now)).toBe("OWNER"); // never reminded: owner only, however old
    expect(escalationStage(undefined, now)).toBe("OWNER");
    expect(escalationStage(at("2026-12-20T04:30:00Z"), now)).toBe("OWNER"); // 2 days
    expect(escalationStage(at("2026-12-19T04:30:00Z"), now)).toBe("MANAGER"); // 3 days
    expect(escalationStage(at("2026-12-15T04:30:00Z"), now)).toBe("OWNER_REPORT"); // 7 days
    expect(remindedDays(at("2026-12-19T04:30:00Z"), now)).toBe(3);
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

describe("fix list: send timeout", () => {
  afterEach(() => vi.useRealTimers());

  it("passes a quick answer through", async () => {
    await expect(withTimeout(Promise.resolve({ success: true }), 20_000)).resolves.toEqual({ success: true });
  });

  it("fails a send that does not answer in time", async () => {
    vi.useFakeTimers();
    const never = new Promise<never>(() => undefined);
    const p = withTimeout(never, 20_000, "email");
    const check = expect(p).rejects.toThrow("email timed out after 20 s");
    await vi.advanceTimersByTimeAsync(20_000);
    await check;
  });

  it("passes a send's own error through", async () => {
    await expect(withTimeout(Promise.reject(new Error("smtp down")), 20_000)).rejects.toThrow("smtp down");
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
    expect(plan).toEqual({ creates: [], updates: [], touchIds: ["row-a"], keptIds: [], resolveIds: [] });
  });

  it("a new owner starts their own reminder clock; since is kept", () => {
    const plan = planFixSync("x", [cand("a", { ownerUserId: "u2", label: "New" })], [row("a")], now);
    expect(plan.updates).toEqual([
      { id: "row-a", data: { recordType: "Lead", ownerUserId: "u2", label: "New", href: "/leads/a", lastSeenAt: now, firstNotifiedAt: null } },
    ]);
    expect(plan.updates[0].data).not.toHaveProperty("since");
  });

  it("refreshes label and link for the same owner without touching the reminder clock", () => {
    const plan = planFixSync("x", [cand("a", { label: "New", href: "/leads/a?tab=pay" })], [row("a")], now);
    expect(plan.updates).toEqual([
      { id: "row-a", data: { recordType: "Lead", ownerUserId: "u1", label: "New", href: "/leads/a?tab=pay", lastSeenAt: now } },
    ]);
    expect(plan.updates[0].data).not.toHaveProperty("firstNotifiedAt");
  });

  it("re-opens a fixed item that came back, counting from again", () => {
    const plan = planFixSync("x", [cand("a")], [row("a", { resolvedAt: at("2026-12-20T00:00:00Z") })], now);
    expect(plan.updates).toEqual([
      {
        id: "row-a",
        data: { recordType: "Lead", ownerUserId: "u1", label: "Lead a", href: "/leads/a", lastSeenAt: now, resolvedAt: null, since: now, firstNotifiedAt: null },
      },
    ]);
  });

  it("keeps a skipped record's open row open and untouched (only lastSeenAt)", () => {
    const plan = planFixSync("x", [cand("a")], [row("a"), row("b", { ownerUserId: "old-head" }), row("c")], now, ["b"]);
    expect(plan.keptIds).toEqual(["row-b"]);
    expect(plan.resolveIds).toEqual(["row-c"]);
    expect(plan.updates).toEqual([]);
    expect(plan.creates).toEqual([]);
  });

  it("treats a candidate with no owner as skipped, never as fixed", () => {
    const ownerless = cand("b", { ownerUserId: "" as unknown as string });
    const plan = planFixSync("x", [ownerless, cand("n", { ownerUserId: null as unknown as string })], [row("b"), row("n")], now);
    expect(plan.keptIds).toEqual(["row-b", "row-n"]);
    expect(plan.resolveIds).toEqual([]);
    expect(plan.creates).toEqual([]);
  });

  it("creates nothing and re-opens nothing for a skipped record", () => {
    const plan = planFixSync("x", [], [row("b", { resolvedAt: at("2026-12-01T00:00:00Z") })], now, ["b", "new"]);
    expect(plan).toEqual({ creates: [], updates: [], touchIds: [], keptIds: [], resolveIds: [] });
  });

  it("a record both found with an owner and listed as skipped is found", () => {
    const plan = planFixSync("x", [cand("a", { ownerUserId: "" as unknown as string }), cand("a")], [row("a")], now, ["a"]);
    expect(plan.touchIds).toEqual(["row-a"]);
    expect(plan.keptIds).toEqual([]);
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

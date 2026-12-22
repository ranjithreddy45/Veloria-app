import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FixCandidate, FixCheck, FixFindResult } from "./types";

// ------------------------------------------------------------
// In-memory stand-ins for the tables the engine touches.
// ------------------------------------------------------------

type Row = Record<string, unknown>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === "OR") return (v as Row[]).some((w) => matches(row, w));
    const cur = row[k];
    if (v === null) return cur === null || cur === undefined;
    if (v instanceof Date) return cur instanceof Date && cur.getTime() === v.getTime();
    if (typeof v === "object") {
      const o = v as Row;
      if ("in" in o) return (o.in as unknown[]).includes(cur);
      if ("notIn" in o) return !(o.notIn as unknown[]).includes(cur);
      if ("lt" in o) return cur instanceof Date && cur < (o.lt as Date);
      if ("startsWith" in o) return typeof cur === "string" && cur.startsWith(o.startsWith as string);
      throw new Error(`unsupported filter ${k}: ${JSON.stringify(o)}`);
    }
    return cur === v;
  });
}

const db = vi.hoisted(() => ({
  items: [] as Record<string, unknown>[],
  lanes: new Set<string>(),
  notifications: [] as Record<string, unknown>[],
  users: [] as Record<string, unknown>[],
  failNotification: false,
}));

vi.mock("@/lib/prisma", () => {
  let seq = 0;
  return {
    prisma: {
      fixListItem: {
        findMany: vi.fn(async ({ where }: { where?: Row }) => db.items.filter((r) => matches(r, where)).map((r) => ({ ...r }))),
        createMany: vi.fn(async ({ data }: { data: Row[] }) => {
          for (const d of data) db.items.push({ id: `new-${++seq}`, resolvedAt: null, dismissedAt: null, firstNotifiedAt: null, lastNotifiedDay: null, ...d });
          return { count: data.length };
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
          const r = db.items.find((x) => x.id === where.id)!;
          Object.assign(r, data);
          return r;
        }),
        updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
          const hit = db.items.filter((r) => matches(r, where));
          for (const r of hit) Object.assign(r, data);
          return { count: hit.length };
        }),
      },
      cronLaneLease: {
        createMany: vi.fn(async ({ data }: { data: { lane: string }[] }) => {
          let count = 0;
          for (const d of data) {
            if (db.lanes.has(d.lane)) continue;
            db.lanes.add(d.lane);
            count++;
          }
          return { count };
        }),
        findMany: vi.fn(async ({ where }: { where: Row }) => [...db.lanes].filter((lane) => matches({ lane }, where)).map((lane) => ({ lane }))),
        deleteMany: vi.fn(async ({ where }: { where: { lane: string } }) => ({ count: db.lanes.delete(where.lane) ? 1 : 0 })),
      },
      notification: {
        create: vi.fn(async ({ data }: { data: Row }) => {
          if (db.failNotification) throw new Error("db down");
          db.notifications.push(data);
          return data;
        }),
      },
      user: { findMany: vi.fn(async ({ where }: { where: Row }) => db.users.filter((u) => matches(u, where))) },
      employee: { findMany: vi.fn(async () => []) },
    },
  };
});

const sendEmail = vi.hoisted(() => vi.fn());
const sendWhatsApp = vi.hoisted(() => vi.fn());
const reportSystemFailure = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email", () => ({ sendEmail, isEmailConfigured: () => true }));
vi.mock("@/lib/integrations/whatsapp", () => ({ sendWhatsApp }));
vi.mock("@/lib/ops-alert", () => ({ reportSystemFailure }));
vi.mock("@/lib/cron/lease", () => ({ claimCronLease: vi.fn(async () => "holder") }));
vi.mock("@/lib/hr-ops/server/people", () => ({ roleHolders: vi.fn(async () => [{ userId: "boss" }]) }));
const fixChecks = vi.hoisted(() => [] as unknown[]);
vi.mock("./checks/index.server", () => ({ FIX_CHECKS: fixChecks }));

import { fixListWeekOld, reportCheckFailures, runFixList, sendFixListDigests, sendFixListPreviewNow, syncFixList } from "./run.server";

// India is UTC+05:30: 04:40Z = 10:10 IST.
const AT_10 = new Date("2026-12-22T04:40:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d: number, from = AT_10) => new Date(from.getTime() - d * DAY);

const check = (key: FixCheck["key"], find: () => Promise<FixFindResult>, title = `Title ${key}`): FixCheck => ({ key, title, howToFix: "Fix it.", find });
const cand = (recordId: string, ownerUserId: string, over: Partial<FixCandidate> = {}): FixCandidate => ({
  checkKey: "lead_paid_not_won",
  recordType: "Lead",
  recordId,
  ownerUserId,
  label: `Lead ${recordId}`,
  href: `/leads/${recordId}`,
  ...over,
});
const item = (id: string, over: Row = {}): Row => ({
  id,
  checkKey: "lead_paid_not_won",
  recordType: "Lead",
  recordId: `rec-${id}`,
  ownerUserId: "rep",
  label: `Lead ${id}`,
  href: `/leads/${id}`,
  since: daysAgo(1),
  firstSeenAt: daysAgo(1),
  lastSeenAt: daysAgo(0),
  resolvedAt: null,
  dismissedAt: null,
  firstNotifiedAt: null,
  lastNotifiedDay: null,
  ...over,
});
const CHECKS = [check("lead_paid_not_won", async () => ({ candidates: [], skippedRecordIds: [] })), check("invoice_paid_not_covered", async () => ({ candidates: [], skippedRecordIds: [] }))];

const ENV_KEYS = ["FIX_LIST_MODE", "FIX_LIST_PREVIEW_TO", "FIX_LIST_WHATSAPP_TEMPLATE"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.FIX_LIST_MODE = "on";
  process.env.FIX_LIST_PREVIEW_TO = "owner@example.com";
  process.env.FIX_LIST_WHATSAPP_TEMPLATE = "crm_fix_list";
  db.items = [];
  db.lanes = new Set();
  db.notifications = [];
  db.failNotification = false;
  db.users = [
    { id: "rep", name: "Nayana Gowda", email: "rep@example.com", phone: "9876543210", isActive: true },
    { id: "boss", name: "Boss", email: "boss@example.com", phone: null, isActive: true },
    { id: "leaver", name: "Left", email: "left@example.com", phone: null, isActive: false },
  ];
  sendEmail.mockReset().mockResolvedValue({ success: true });
  sendWhatsApp.mockReset().mockResolvedValue({ success: true });
  reportSystemFailure.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ------------------------------------------------------------

describe("fix list engine: sync", () => {
  it("keeps a skipped record open (lastSeenAt only) and never resolves an ownerless candidate", async () => {
    db.items = [
      item("a", { recordId: "A" }),
      item("b", { recordId: "B", ownerUserId: "old-head", firstNotifiedAt: daysAgo(4) }),
      item("c", { recordId: "C" }),
      item("gone", { recordId: "G" }),
    ];
    const c = check("lead_paid_not_won", async () => ({
      candidates: [cand("A", "rep"), cand("C", "" as unknown as string)],
      skippedRecordIds: ["B"],
    }));
    const res = await syncFixList(AT_10, [c]);
    expect(res.checks[0]).toMatchObject({ key: "lead_paid_not_won", found: 1, skipped: 2, kept: 2, resolved: 1 });
    const by = (id: string) => db.items.find((r) => r.id === id)!;
    expect(by("b")).toMatchObject({ resolvedAt: null, ownerUserId: "old-head", lastSeenAt: AT_10, firstNotifiedAt: daysAgo(4) });
    expect(by("c")).toMatchObject({ resolvedAt: null, lastSeenAt: AT_10 });
    expect(by("gone").resolvedAt).toEqual(AT_10);
  });

  it("an owner change resets the reminder clock", async () => {
    db.items = [item("a", { recordId: "A", firstNotifiedAt: daysAgo(5) })];
    await syncFixList(AT_10, [check("lead_paid_not_won", async () => ({ candidates: [cand("A", "boss")], skippedRecordIds: [] }))]);
    expect(db.items[0]).toMatchObject({ ownerUserId: "boss", firstNotifiedAt: null });
  });

  it("a check that throws, or returns the old shape, resolves nothing", async () => {
    db.items = [item("a", { recordId: "A" })];
    const res = await syncFixList(AT_10, [
      check("lead_paid_not_won", async () => {
        throw new Error("boom");
      }),
      check("invoice_paid_not_covered", async () => [] as unknown as FixFindResult),
    ]);
    expect(res.checks.map((c) => c.error)).toEqual(["boom", "check did not return { candidates, skippedRecordIds }"]);
    expect(db.items[0].resolvedAt).toBeNull();
  });
});

describe("fix list engine: failed checks", () => {
  it("tells the admins once a day per check, and leaves its items out of today's messages", async () => {
    db.items = [item("a"), item("inv", { checkKey: "invoice_paid_not_covered" })];
    const sync = { checks: [{ key: "invoice_paid_not_covered", created: 0, updated: 0, resolved: 0, error: "timeout" }] };
    await reportCheckFailures(sync, AT_10);
    await reportCheckFailures(sync, new Date(AT_10.getTime() + 15 * 60 * 1000));
    expect(reportSystemFailure).toHaveBeenCalledTimes(1);
    expect(reportSystemFailure.mock.calls[0][0].title).toContain("invoice_paid_not_covered");
    expect(db.lanes.has("fix-list:2026-12-22:check-failed:invoice_paid_not_covered")).toBe(true);

    const r = await sendFixListDigests(AT_10, CHECKS);
    expect(r.leftOut).toEqual(["invoice_paid_not_covered"]);
    expect(db.notifications[0].title).toBe("CRM fix list: 1 to fix");
    expect(db.items.find((i) => i.id === "inv")!.lastNotifiedDay).toBeNull();
  });

  it("runFixList reports a check that failed in its own sync and leaves it out of the 10 AM send", async () => {
    db.items = [item("a"), item("inv", { checkKey: "invoice_paid_not_covered" })];
    fixChecks.splice(
      0,
      fixChecks.length,
      check("lead_paid_not_won", async () => ({ candidates: [cand("rec-a", "rep")], skippedRecordIds: [] })),
      check("invoice_paid_not_covered", async () => {
        throw new Error("boom");
      }),
    );
    try {
      const r = await runFixList(AT_10);
      expect(reportSystemFailure).toHaveBeenCalledTimes(1);
      expect(r.digests).toMatchObject({ recipients: 1, leftOut: ["invoice_paid_not_covered"] });
      expect(db.notifications[0].title).toBe("CRM fix list: 1 to fix");
      expect(db.items.find((i) => i.id === "inv")!.resolvedAt).toBeNull(); // a failed check resolves nothing
    } finally {
      fixChecks.splice(0, fixChecks.length);
    }
  });
});

describe("fix list engine: daily message (on)", () => {
  it("claims each channel separately: a failed email is retried alone, with no second bell", async () => {
    db.items = [item("a"), item("b")];
    sendEmail.mockResolvedValueOnce({ success: false, error: "smtp down" });
    const first = await sendFixListDigests(AT_10, CHECKS);
    expect(first).toMatchObject({ recipients: 1, bells: 1, emails: 0, whatsapps: 1, failed: 1 });
    expect(db.lanes.has("fix-list:2026-12-22:rep:bell")).toBe(true);
    expect(db.lanes.has("fix-list:2026-12-22:rep:wa")).toBe(true);
    expect(db.lanes.has("fix-list:2026-12-22:rep:email")).toBe(false); // given back
    expect(reportSystemFailure).not.toHaveBeenCalled(); // before 11:00: just retried

    const second = await sendFixListDigests(new Date(AT_10.getTime() + 5 * 60 * 1000), CHECKS);
    expect(second).toMatchObject({ bells: 0, emails: 1, whatsapps: 0, failed: 0 });
    expect(db.notifications).toHaveLength(1);
    expect(sendWhatsApp).toHaveBeenCalledTimes(1);
    expect(sendWhatsApp.mock.calls[0][0].params).toEqual({ name: "Nayana", count: "2", link: expect.stringMatching(/\/fix-list$/) });

    const third = await sendFixListDigests(new Date(AT_10.getTime() + 10 * 60 * 1000), CHECKS);
    expect(third).toMatchObject({ recipients: 0, bells: 0, emails: 0, whatsapps: 0 });
  });

  it("a delivered message starts the owner's reminder clock on their own items only", async () => {
    const earlier = daysAgo(2);
    db.items = [item("a"), item("b", { firstNotifiedAt: earlier }), item("x", { ownerUserId: "leaver", since: daysAgo(5) })];
    await sendFixListDigests(AT_10, CHECKS);
    const by = (id: string) => db.items.find((r) => r.id === id)!;
    expect(by("a").firstNotifiedAt).toEqual(AT_10);
    expect(by("b").firstNotifiedAt).toEqual(earlier); // only where it was empty
    // an inactive owner's never-reminded item does not escalate (checks re-own it at the next sync)
    expect(db.notifications.find((n) => n.userId === "boss")).toBeUndefined();
    expect(by("x").firstNotifiedAt).toBeNull();
  });

  it("nothing marked when nothing reached the person", async () => {
    process.env.FIX_LIST_WHATSAPP_TEMPLATE = "";
    db.items = [item("a")];
    db.failNotification = true;
    sendEmail.mockResolvedValue({ success: false, error: "down" });
    const r = await sendFixListDigests(AT_10, CHECKS);
    expect(r).toMatchObject({ recipients: 0, failed: 2 });
    expect(db.items[0]).toMatchObject({ firstNotifiedAt: null, lastNotifiedDay: null });
    expect([...db.lanes]).toEqual([]);
  });

  it("does not escalate an old problem the owner was never reminded about", async () => {
    db.items = [item("a", { since: daysAgo(30) })];
    await sendFixListDigests(AT_10, CHECKS);
    expect(db.notifications.map((n) => n.userId)).toEqual(["rep"]);
  });

  it("tells the admins once when sends still fail from 11:00", async () => {
    db.items = [item("a")];
    sendEmail.mockResolvedValue({ success: false, error: "smtp down" });
    const at11 = new Date("2026-12-22T05:40:00Z"); // 11:10 IST
    await sendFixListDigests(at11, CHECKS);
    await sendFixListDigests(new Date(at11.getTime() + 5 * 60 * 1000), CHECKS);
    expect(reportSystemFailure).toHaveBeenCalledTimes(1);
    expect(reportSystemFailure.mock.calls[0][0].title).toContain("failed send");
  });

  it("stops starting new people when the time budget is spent; they are not claimed", async () => {
    db.items = [item("a")];
    const r = await sendFixListDigests(AT_10, CHECKS, { startedAt: Date.now() - 121_000 });
    expect(r).toMatchObject({ recipients: 0, deferred: 1 });
    expect([...db.lanes]).toEqual([]);
    expect(db.notifications).toHaveLength(0);
  });

  it("a send that does not answer in 20 s counts as failed and is retried later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    db.items = [item("a")];
    sendEmail.mockReturnValue(new Promise(() => undefined));
    const p = sendFixListDigests(AT_10, CHECKS);
    await vi.advanceTimersByTimeAsync(20_000);
    const r = await p;
    expect(r).toMatchObject({ bells: 1, emails: 0, failed: 1 });
    expect(db.lanes.has("fix-list:2026-12-22:rep:email")).toBe(false);
  });

  it("sends nothing outside 10:00–11:59 India time", async () => {
    db.items = [item("a")];
    const r = await sendFixListDigests(new Date("2026-12-22T07:00:00Z"), CHECKS);
    expect(r.skipped).toMatch(/10:00/);
    expect(db.notifications).toHaveLength(0);
  });
});

describe("fix list engine: preview", () => {
  it("10 AM preview mode: one combined email, no bell, no reminder clock", async () => {
    process.env.FIX_LIST_MODE = "preview";
    db.items = [item("a")];
    const r = await sendFixListDigests(AT_10, CHECKS);
    expect(r).toMatchObject({ mode: "preview", emails: 1, bells: 0, whatsapps: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].to).toBe("owner@example.com");
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(db.notifications).toHaveLength(0);
    expect(db.items[0]).toMatchObject({ firstNotifiedAt: null, lastNotifiedDay: null });
  });

  it("preview now: any time, ignores claims, only the preview address, counts only", async () => {
    const at3pm = new Date("2026-12-22T09:30:00Z");
    db.items = [item("a"), item("b")];
    db.lanes.add("fix-list:2026-12-22:preview:owner@example.com"); // today's preview already went
    const stillThere = check("lead_paid_not_won", async () => ({ candidates: [cand("rec-a", "rep"), cand("rec-b", "rep")], skippedRecordIds: [] }));
    const r = await sendFixListPreviewNow(at3pm, [stillThere, CHECKS[1]]);
    expect(r).toMatchObject({ mode: "on", people: 1, items: 2, emails: 1, failed: 0 });
    expect(r.checks).toEqual([
      { key: "lead_paid_not_won", open: 2 },
      { key: "invoice_paid_not_covered", open: 0 },
    ]);
    expect(JSON.stringify(r)).not.toContain("Nayana");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("owner@example.com");
    expect(mail.html).toContain("This is what the CRM fix list would send today");
    expect(mail.html).toContain("Mode: on.");
    expect(mail.html).toContain("<b>1 person</b> would get a message");
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(db.notifications).toHaveLength(0);
    expect(db.items.every((i) => i.firstNotifiedAt === null && i.lastNotifiedDay === null)).toBe(true);
    expect([...db.lanes]).toEqual(["fix-list:2026-12-22:preview:owner@example.com"]); // no claim written
  });

  it("preview now leaves out a check that failed in its sync", async () => {
    db.items = [item("a"), item("inv", { checkKey: "invoice_paid_not_covered" })];
    const failing = check("invoice_paid_not_covered", async () => {
      throw new Error("boom");
    });
    const stillThere = check("lead_paid_not_won", async () => ({ candidates: [cand("rec-a", "rep")], skippedRecordIds: [] }));
    const r = await sendFixListPreviewNow(AT_10, [stillThere, failing]);
    expect(r.checks).toEqual([
      { key: "lead_paid_not_won", open: 1 },
      { key: "invoice_paid_not_covered", open: 0, failed: true },
    ]);
    expect(reportSystemFailure).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].html).toContain("Left out today because the check failed");
  });

  it("preview now does nothing while the fix list is off", async () => {
    process.env.FIX_LIST_MODE = "off";
    const r = await sendFixListPreviewNow(AT_10, CHECKS);
    expect(r.skipped).toBe("FIX_LIST_MODE is off");
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("fix list engine: 7 PM list", () => {
  it("counts from the first reminder; never an item not reminded yet", async () => {
    const at7pm = new Date("2026-12-22T13:30:00Z");
    db.items = [
      item("r8", { firstNotifiedAt: daysAgo(8, at7pm), since: daysAgo(8, at7pm) }),
      item("r7", { firstNotifiedAt: daysAgo(7, at7pm), since: daysAgo(20, at7pm) }),
      item("old-but-new", { firstNotifiedAt: daysAgo(2, at7pm), since: daysAgo(40, at7pm) }),
      item("never", { firstNotifiedAt: null, since: daysAgo(40, at7pm) }),
      item("done", { firstNotifiedAt: daysAgo(9, at7pm), resolvedAt: at7pm }),
    ];
    expect(await fixListWeekOld(at7pm)).toEqual([{ userId: "rep", name: "Nayana Gowda", count: 2, oldestDays: 8 }]);
  });
});

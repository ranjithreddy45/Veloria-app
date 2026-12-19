import { describe, expect, it } from "vitest";
import { istAt } from "./follow-up-time";
import { compareQueue, QUEUE_GROUPS, queueItem, responseClock, shortSpan, type QueueInput } from "./lead-queue";
import { addWorkingMinutes, firstCallDue } from "./working-hours";

const now = istAt("2026-12-23", 15, 0); // Wed 3 PM IST
const H = 3_600_000;
const base: QueueInput = {
  status: "CONTACTED",
  source: "GOOGLE_ADS",
  createdAt: istAt("2026-12-01", 10),
  followUpDate: null,
  score: 50,
  lastContactAt: null,
  lastTouchedAt: istAt("2026-12-01", 11),
  hasVisit: false,
};
const item = (o: Partial<QueueInput>) => queueItem({ ...base, ...o }, now);

describe("queueItem groups", () => {
  it.each([
    ["a new lead nobody called", { status: "NEW", createdAt: new Date(now.getTime() - H) }, "NEW"],
    ["a new lead nobody called for 20 days", { status: "NEW", createdAt: istAt("2026-12-03", 10) }, "NEW"],
    ["missed yesterday", { followUpDate: istAt("2026-12-22", 11) }, "OVERDUE"],
    ["missed 29 days ago", { followUpDate: istAt("2026-11-24", 16) }, "OVERDUE"],
    ["missed 31 days ago", { followUpDate: istAt("2026-11-22", 11) }, "BACKLOG"],
    ["due earlier today", { followUpDate: istAt("2026-12-23", 11) }, "TODAY"],
    ["due later today", { followUpDate: istAt("2026-12-23", 17) }, "TODAY"],
    ["due tomorrow", { followUpDate: istAt("2026-12-24", 11) }, "UPCOMING"],
    ["no follow-up at all", {}, "NO_STEP"],
    ["followed up, nothing planned after", { followUpDate: istAt("2026-12-22", 11), lastContactAt: istAt("2026-12-22", 12) }, "NO_STEP"],
    ["won", { status: "WON", followUpDate: istAt("2026-12-22", 11) }, "CLOSED"],
    ["lost", { status: "LOST" }, "CLOSED"],
  ] as [string, Partial<QueueInput>, string][])("%s", (_n, o, group) => {
    expect(item(o).group).toBe(group);
  });

  it("every open lead has one action; closed leads have none", () => {
    expect(item({}).action).toMatchObject({ verb: "Set a next step" });
    expect(item({ status: "NEW" }).action?.verb).toBe("Call now");
    expect(item({ followUpDate: istAt("2026-12-22", 23) }).action?.when).toBe("1 day late (22 Dec 2026)");
    expect(item({ status: "LOST" }).action).toBeNull();
  });

  it("sorts in the agreed order", () => {
    const items = [
      item({ status: "LOST" }),
      item({ followUpDate: istAt("2026-10-01", 11) }),
      item({ followUpDate: istAt("2026-12-24", 11) }),
      item({}),
      item({ followUpDate: istAt("2026-12-23", 17) }),
      item({ followUpDate: istAt("2026-12-22", 11) }),
      item({ status: "NEW" }),
    ].sort(compareQueue);
    expect(items.map((i) => i.group)).toEqual([...QUEUE_GROUPS]);
  });

  it("new: newest first; overdue: most recent first; today: earliest first", () => {
    const a = item({ status: "NEW", createdAt: new Date(now.getTime() - 5 * H) });
    const b = item({ status: "NEW", createdAt: new Date(now.getTime() - 1 * H) });
    expect(compareQueue(b, a)).toBeLessThan(0);
    expect(compareQueue(item({ followUpDate: istAt("2026-12-22", 11) }), item({ followUpDate: istAt("2026-12-10", 11) }))).toBeLessThan(0);
    expect(compareQueue(item({ followUpDate: istAt("2026-12-23", 11) }), item({ followUpDate: istAt("2026-12-23", 17) }))).toBeLessThan(0);
  });
});

describe("quick filters", () => {
  it("uncontacted covers new leads and any open lead with nothing logged", () => {
    expect(item({ status: "NEW" }).views).toContain("uncontacted");
    expect(item({ status: "CONTACTED", lastTouchedAt: null }).views).toContain("uncontacted");
    expect(item({}).views).not.toContain("uncontacted");
  });
  it("hot is open leads only", () => {
    expect(item({ score: 70 }).views).toContain("hot");
    expect(item({ status: "QUALIFIED", score: 0 }).views).toContain("hot");
    expect(item({ status: "LOST", score: 95 }).views).toEqual([]);
  });
  it("old backlog is not counted as overdue", () => {
    const v = item({ followUpDate: istAt("2026-10-01", 11) }).views;
    expect(v).toContain("backlog");
    expect(v).not.toContain("overdue");
  });
  it("site visits", () => expect(item({ hasVisit: true }).views).toContain("visits"));
});

describe("working hours and the timer", () => {
  it("in hours: 5 minutes later", () => {
    expect(addWorkingMinutes(istAt("2026-12-23", 14, 0), 5)).toEqual(istAt("2026-12-23", 14, 5));
  });
  it("before opening, after closing, and across closing time", () => {
    expect(addWorkingMinutes(istAt("2026-12-23", 3, 0), 5)).toEqual(istAt("2026-12-23", 10, 35));
    expect(addWorkingMinutes(istAt("2026-12-23", 19, 30), 5)).toEqual(istAt("2026-12-24", 10, 35));
    expect(addWorkingMinutes(istAt("2026-12-23", 19, 28), 5)).toEqual(istAt("2026-12-24", 10, 33));
  });
  it("opens at 10:30, not before, and works Sundays", () => {
    expect(addWorkingMinutes(istAt("2026-12-23", 10, 29), 5)).toEqual(istAt("2026-12-23", 10, 35));
    expect(addWorkingMinutes(istAt("2026-12-23", 10, 30), 5)).toEqual(istAt("2026-12-23", 10, 35));
    expect(firstCallDue(istAt("2026-12-20", 12, 0))).toEqual(istAt("2026-12-20", 12, 5)); // a Sunday
    expect(firstCallDue(istAt("2026-12-19", 22, 0))).toEqual(istAt("2026-12-20", 10, 35));
  });
  it("reads right before, after and outside hours", () => {
    const created = istAt("2026-12-23", 14, 0);
    const due = addWorkingMinutes(created, 5);
    expect(responseClock(created, due, istAt("2026-12-23", 14, 2))).toEqual({ text: "waiting 2 min, 3 min left", late: false });
    expect(responseClock(created, due, istAt("2026-12-23", 14, 14))).toEqual({ text: "waiting 14 min, late", late: true });
    const night = istAt("2026-12-22", 23, 0);
    expect(responseClock(night, addWorkingMinutes(night, 5), istAt("2026-12-23", 1, 0)).text).toBe("by 10:35 AM (after hours)");
  });
  it("shortSpan", () => {
    expect([shortSpan(0), shortSpan(14 * 60_000), shortSpan(30 * H), shortSpan(72 * H)]).toEqual(["just now", "14 min", "30 h", "3 d"]);
  });
});

describe("flags and manager views", () => {
  const at = new Date("2026-12-19T06:00:00Z");
  const days = (n: number) => new Date(at.getTime() + n * 86_400_000);
  const lead = (over: Partial<QueueInput>): QueueInput => ({
    status: "CONTACTED", source: "WEBSITE", createdAt: days(-30), followUpDate: days(1), score: 0, lastContactAt: null, lastTouchedAt: days(-1), hasVisit: false, ...over,
  });
  it("flags stale and good fit on open leads only", () => {
    const l = { lastTouchedAt: days(-20), eventDate: days(40), guestCount: 200 };
    expect(queueItem(lead(l), at)).toMatchObject({ goodFit: true, staleSince: days(-20), views: expect.arrayContaining(["stale", "fit"]) });
    expect(queueItem(lead({ ...l, status: "LOST" }), at)).toMatchObject({ goodFit: false, staleSince: null });
  });
  it("closed leads still count as replied to, visited and won this month", () => {
    const views = (over: Partial<QueueInput>) => queueItem(lead({ status: "WON", firstRespondedAt: days(-29), everVisited: true, ...over }), at).views;
    expect(views({ wonAt: days(-5) })).toEqual(["replied", "visited", "wonmonth"]);
    // 30 Nov 6:30 PM UTC is already 1 Dec in India.
    expect(views({ wonAt: new Date("2026-11-30T18:30:00Z") })).toContain("wonmonth");
    expect(views({ wonAt: new Date("2026-11-30T18:29:00Z") })).not.toContain("wonmonth");
  });
});

import { describe, expect, it } from "vitest";
import { cleanSavedQuery, currentRange, filterQuery, parseFilterQuery, rangeOf } from "./dashboard-query";
import { deltaIntent, fmtDelta, fmtValue } from "./dashboard-format";
import { monthRange } from "./dashboards";

// 21 Dec 2026, 12:00 IST.
const NOW = new Date("2026-12-21T06:30:00Z");

describe("dashboard filters in the address", () => {
  it("defaults to the current month and reads KIND:KEY", () => {
    expect(parseFilterQuery({}, NOW).range.key).toBe("2026-12");
    expect(parseFilterQuery({}, NOW, "DAY").range.key).toBe("2026-12-21");
    expect(parseFilterQuery({ range: currentRange("WEEK", NOW).kind + ":" + currentRange("WEEK", NOW).key }, NOW).range.kind).toBe("WEEK");
    expect(currentRange("MONTH", NOW).key).toBe("2026-12");
  });

  it("a custom from/to wins over range; a bad one falls back and says so", () => {
    const p = parseFilterQuery({ range: "MONTH:2026-12", from: "2026-12-01", to: "2026-12-10" }, NOW);
    expect(p.range.kind).toBe("CUSTOM");
    expect(p.range.key).toBe("2026-12-01..2026-12-10");
    const bad = parseFilterQuery({ from: "2026-12-10", to: "2026-12-01", range: "nonsense" }, NOW);
    expect(bad.rangeFallback).toBe(true);
    expect(bad.range.key).toBe("2026-12");
    expect(rangeOf("MONTH")).toBeNull();
  });

  it("keeps plain ids only, drops names and unknown priorities, caps each list", () => {
    const p = parseFilterQuery({ company: ["c1", "<script>", "c1"], person: "a b", priority: ["HIGH", "URGENT"], department: Array.from({ length: 60 }, (_, i) => `d${i}`) }, NOW);
    expect(p.dims.companyIds).toEqual(["c1"]);
    expect(p.dims.people).toBeUndefined();
    expect(p.dims.priorities).toEqual(["HIGH"]);
    expect(p.dims.departmentIds).toHaveLength(50);
  });

  it("filterQuery is the inverse of parseFilterQuery; saved views are cleaned", () => {
    const dims = { companyIds: ["c1"], people: ["e1", "e2"], priorities: ["CRITICAL" as const] };
    const q = filterQuery(monthRange("2026-11"), dims);
    const back = parseFilterQuery(new URLSearchParams(q), NOW);
    expect(back.range.key).toBe("2026-11");
    expect(back.dims.companyIds).toEqual(["c1"]);
    expect(back.dims.people).toEqual(["e1", "e2"]);
    expect(cleanSavedQuery(`?${q}&evil=1`, NOW)).toBe(q);
    expect(cleanSavedQuery("range=BAD:1", NOW)).toBeNull();
  });
});

describe("how a number reads", () => {
  it("writes the unit and 'No data' out", () => {
    expect(fmtValue("PCT", 80)).toBe("80%");
    expect(fmtValue("AVG_DAYS", 1)).toBe("1 day");
    expect(fmtValue("COUNT", null)).toBe("No data");
    expect(fmtValue("PER_HIRE", 125000)).toBe("₹1,25,000");
  });

  it("a point-in-time figure has no comparison; a rise in overdue reads as bad", () => {
    const prev = { value: 2, range: monthRange("2026-11"), refs: [] };
    expect(fmtDelta({ unit: "COUNT", delta: 3, previous: prev, snapshot: true })).toBeNull();
    const d = fmtDelta({ unit: "PCT", delta: -5, previous: prev, snapshot: false });
    expect(d?.text).toContain("5 points");
    expect(d?.tone).toBe("down");
    expect(deltaIntent("tasks_overdue", "up")).toBe("bad");
    expect(deltaIntent("tasks_on_time_rate", "down")).toBe("bad");
    expect(deltaIntent("tasks_completed", "up")).toBe("good");
    expect(deltaIntent("tasks_assigned", "up")).toBe("neutral");
  });
});

describe("plainQuery (Next 16 searchParams are not plain objects)", () => {
  it("lets z.record accept a class-backed query object", async () => {
    const { z } = await import("zod");
    const { plainQuery } = await import("./dashboard-query");
    class Params {
      constructor() {
        Object.assign(this, { range: "month:2026-12" });
      }
    }
    const rec = z.record(z.string(), z.string().optional());
    expect(rec.safeParse(new Params()).success).toBe(false); // the bug: "expected record, received object"
    expect(z.preprocess(plainQuery, rec).safeParse(new Params())).toEqual({ success: true, data: { range: "month:2026-12" } });
    expect(plainQuery(undefined)).toBeUndefined();
  });
});

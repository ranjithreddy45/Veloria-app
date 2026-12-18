import { describe, expect, it } from "vitest";
import { parseLeadQueueParams, parseQueueSort, QUEUE_FILTER_KEYS } from "./lead-queue-params";
import { allFilterKeys, urlFilterPage } from "@/lib/view-memory/url-pages";

describe("parseLeadQueueParams", () => {
  it("older links mean what they always did", () => {
    const p = parseLeadQueueParams({ scope: "all", status: "NEW", createdFrom: "2026-12-01", createdTo: "2026-12-18", due: "overdue", sort: "cold" });
    expect(p.filters).toMatchObject({ scope: "all", createdFrom: "2026-12-01", createdTo: "2026-12-18", due: "overdue" });
    expect(p.statuses).toEqual(["NEW"]);
    expect(p.sort).toEqual({ by: "cold" });
    expect(parseQueueSort("score")).toEqual({ by: "score", desc: true });
    expect(parseQueueSort("recent")).toEqual({ by: "created", desc: true });
  });
  it("nonsense falls back to the plain list", () => {
    const p = parseLeadQueueParams({ scope: "everything", show: "x", sort: "-drop", page: "-2", rows: "9999", layout: "x", click: "maybe" });
    expect(p).toMatchObject({ show: null, sort: { by: "todo" }, page: 1, rows: 25, layout: "list", click: null });
    expect(p.filters.scope).toBeUndefined();
  });
  it("reads several owners and sorts both ways", () => {
    expect(parseLeadQueueParams({ owner: "u1, u2,u1" }).owners).toEqual(["u1", "u2"]);
    expect(parseQueueSort("-event")).toEqual({ by: "event", desc: true });
    expect(parseQueueSort("event")).toEqual({ by: "event", desc: false });
  });
  it("every filter is remembered between visits", () => {
    const remembered = allFilterKeys(urlFilterPage("/leads")!);
    for (const k of QUEUE_FILTER_KEYS) expect(remembered, k).toContain(k);
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({
  assignmentRule: { findMany: vi.fn(async () => []) },
  user: { findUnique: vi.fn(async () => ({ isActive: true, role: "SALES_HEAD" })) },
}));
const r = vi.hoisted(() => ({
  smart: vi.fn(async () => null),
  leastBusy: vi.fn(async () => "leastBusyRep"),
  record: vi.fn(async () => undefined),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm/sales-team-db", () => ({ pickTeamAssignee: vi.fn(async () => null) }));
vi.mock("@/lib/routing/smart-router", () => ({
  chooseSmartAssignee: r.smart,
  pickLeastBusySalesRep: r.leastBusy,
  recordRoutingDecision: r.record,
}));

import { evaluateAssignmentRules } from "./evaluate";

describe("least-busy fallback switch", () => {
  const saved = process.env.LEAD_ROUTING_LEAST_BUSY_FALLBACK;
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    if (saved === undefined) delete process.env.LEAD_ROUTING_LEAST_BUSY_FALLBACK;
    else process.env.LEAD_ROUTING_LEAST_BUSY_FALLBACK = saved;
  });

  it("is off by default: an unmatched lead stays unassigned (default owner)", async () => {
    delete process.env.LEAD_ROUTING_LEAST_BUSY_FALLBACK;
    expect(await evaluateAssignmentRules({ source: "WEBSITE" })).toBeNull();
    expect(r.leastBusy).not.toHaveBeenCalled();
    expect(r.smart).not.toHaveBeenCalled();
  });

  it("routes an unmatched lead to the least-busy rep when switched on", async () => {
    process.env.LEAD_ROUTING_LEAST_BUSY_FALLBACK = "on";
    expect(await evaluateAssignmentRules({ source: "WEBSITE" })).toBe("leastBusyRep");
  });

  it("anything other than 'on' keeps it off", async () => {
    process.env.LEAD_ROUTING_LEAST_BUSY_FALLBACK = "true";
    expect(await evaluateAssignmentRules({ source: "WEBSITE" })).toBeNull();
  });
});

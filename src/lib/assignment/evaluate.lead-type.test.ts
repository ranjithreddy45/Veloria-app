import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  assignmentRule: { findMany: vi.fn(), update: vi.fn<(args: { data: { lastAssignedIdx: number } }) => Promise<object>>(async () => ({})) },
  user: { findUnique: vi.fn(async () => ({ isActive: true, role: "SALES_EXEC" })) },
}));
// No sales team has members on live, so team routing hands over to the rules.
const m = vi.hoisted(() => ({ team: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm/sales-team-db", () => ({ pickTeamAssignee: m.team }));

import { evaluateAssignmentRules } from "./evaluate";

const corporate = {
  id: "corp", entityType: "LEAD", isActive: true, priority: 10,
  conditions: [{ field: "salesTeam", operator: "equals", value: "CORPORATE" }],
  assignToUserId: null, assignToTeam: ["rishav", "aravind"], assignmentMethod: "ROUND_ROBIN", lastAssignedIdx: 0,
};
const area = (keys: string[], to: string) => ({
  id: `area-${to}`, entityType: "LEAD", isActive: true, priority: 20,
  conditions: [{ field: "area", operator: "in", value: keys }],
  assignToUserId: to, assignToTeam: [], assignmentMethod: "DIRECT", lastAssignedIdx: 0,
});
const RULES = [
  corporate,
  area(["YELAHANKA", "KR_PURAM"], "sunitha"),
  area(["HOSA_ROAD", "HSR_LAYOUT"], "nayana"),
  area(["INDIRANAGAR", "SARJAPUR"], "meera"),
];

describe("the owner's allocation, 18 Dec 2026", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    corporate.lastAssignedIdx = 0;
    db.assignmentRule.findMany.mockResolvedValue(RULES);
    db.assignmentRule.update.mockImplementation(async ({ data }) => {
      corporate.lastAssignedIdx = data.lastAssignedIdx;
      return {};
    });
  });

  it("each area goes to its person", async () => {
    expect(await evaluateAssignmentRules({ area: "YELAHANKA" })).toBe("sunitha");
    expect(await evaluateAssignmentRules({ area: "KR_PURAM" })).toBe("sunitha");
    expect(await evaluateAssignmentRules({ area: "HOSA_ROAD" })).toBe("nayana");
    expect(await evaluateAssignmentRules({ area: "HSR_LAYOUT" })).toBe("nayana");
    expect(await evaluateAssignmentRules({ area: "INDIRANAGAR" })).toBe("meera");
    expect(await evaluateAssignmentRules({ area: "SARJAPUR" })).toBe("meera");
  });

  it("an area nobody was named for, or no area, is left as before", async () => {
    expect(await evaluateAssignmentRules({ area: "BELLANDUR" })).toBeNull();
    expect(await evaluateAssignmentRules({ area: "" })).toBeNull();
  });

  it("corporate leads alternate between the two, by event type or by campaign", async () => {
    const got = [
      await evaluateAssignmentRules({ eventType: "Corporate Event" }),
      await evaluateAssignmentRules({ salesTeam: "CORPORATE" }),
      await evaluateAssignmentRules({ eventType: "Conference" }),
      await evaluateAssignmentRules({ eventType: "Product launch" }),
    ];
    expect(got).toEqual(["aravind", "rishav", "aravind", "rishav"]);
  });

  it("a corporate lead for one of the named areas goes to the corporate pair", async () => {
    expect(["rishav", "aravind"]).toContain(await evaluateAssignmentRules({ eventType: "Corporate Event", area: "YELAHANKA" }));
  });

  it("a rule whose conditions cannot be read is skipped, and the others still run", async () => {
    db.assignmentRule.findMany.mockResolvedValue([
      { ...area(["HEBBAL"], "broken"), conditions: "oops" },
      { ...area(["HEBBAL"], "empty"), conditions: [] },
      { ...area(["YELAHANKA"], "viaText"), conditions: JSON.stringify([{ field: "area", operator: "equals", value: "YELAHANKA" }]) },
    ]);
    expect(await evaluateAssignmentRules({ area: "YELAHANKA" })).toBe("viaText");
    expect(await evaluateAssignmentRules({ area: "HEBBAL" })).toBeNull();
  });

  it("a wedding or a lead with no event type is not corporate", async () => {
    expect(await evaluateAssignmentRules({ eventType: "Wedding", area: "HOSA_ROAD" })).toBe("nayana");
    expect(await evaluateAssignmentRules({ eventType: "", area: "" })).toBeNull();
  });

  it("when the area arrives later, the corporate rule still outranks the area rule", async () => {
    const only = { onlyField: ["area", "salesTeam"] };
    expect(["rishav", "aravind"]).toContain(await evaluateAssignmentRules({ eventType: "Seminar", area: "INDIRANAGAR" }, only));
    expect(await evaluateAssignmentRules({ eventType: "Birthday Party", area: "INDIRANAGAR" }, only)).toBe("meera");
  });
});

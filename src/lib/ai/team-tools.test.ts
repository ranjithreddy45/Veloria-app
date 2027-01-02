import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Veloria AI shows each person only what their own pages would show them, and
// its counts cover everything, not only the part it lists.

const db = vi.hoisted(() => ({
  task: { groupBy: vi.fn(), findMany: vi.fn() },
  user: { findMany: vi.fn() },
  booking: { count: vi.fn(), findMany: vi.fn() },
  lead: { findMany: vi.fn(), findUnique: vi.fn() },
}));
const loadEventReadiness = vi.hoisted(() => vi.fn());
const loadLeadQueue = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("./openai-client", () => ({ chatCompletionWithSystem: vi.fn() }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/crm/lead-queue.server", () => ({ loadLeadQueue }));
vi.mock("@/lib/crm/lead-viewer", () => ({ leadViewer: async (u: object) => u, canViewLeadAsync: async () => true }));
vi.mock("@/lib/ops/event-readiness.server", async (original) => ({ ...(await original<object>()), loadEventReadiness }));

import { CRM_TOOLS, WRITE_TOOL_NAMES, assistantToolNames, executeCRMTool } from "./crm-tools";
import { buildCRMSystemPrompt } from "./system-prompt";

const person = (role: string, permsDel: string[] = []) => ({ userId: "u1", userName: "Test Person", role, claims: { permsDel } });
const run = async (tool: string, args: Record<string, unknown>, ctx: ReturnType<typeof person>) => JSON.parse(await executeCRMTool(tool, args, ctx));
const LEAD_AND_MONEY = ["getWhoToCall", "getTargetProgress", "getCustomerBrief", "getLeadsData", "getDealsData", "getPipelineSummary", "searchContacts", "getContactCommunications", "draftEmail", "getRevenueStats"];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-01-02T20:00:00Z"), toFake: ["Date"] }); // 1:30 AM on 3 January in India
  db.task.groupBy.mockResolvedValue([]);
  db.task.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
  db.booking.count.mockResolvedValue(0);
  db.booking.findMany.mockResolvedValue([]);
  loadEventReadiness.mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("who may look up what", () => {
  it("gives Operations the event lookups and no lead, pipeline, contact or revenue one", async () => {
    const ops = person("OPERATIONS", ["bookings:read", "beo:read"]);
    const names = assistantToolNames(ops);
    for (const name of ["getEventsReadiness", "getEventBrief", "getOverdueTasks"]) expect(names).toContain(name);
    for (const name of [...LEAD_AND_MONEY, "getUpcomingEvents", "getVenues"]) {
      expect(names).not.toContain(name);
      expect((await run(name, {}, ops)).error).toMatch(/access/);
    }
    for (const entityType of ["lead", "contact", "deal", "booking"]) {
      expect((await run("getEntityDetail", { entityType, entityId: "x" }, ops)).error).toMatch(/access/);
    }
    expect(db.lead.findUnique).not.toHaveBeenCalled();
  });

  it("gives a salesperson the sales lookups", () => {
    const names = assistantToolNames(person("SALES_EXEC"));
    for (const name of ["getWhoToCall", "getTargetProgress", "getCustomerBrief", "getLeadsData", "checkVenueAvailability"]) expect(names).toContain(name);
  });

  it("follows a permission an admin took away", () => {
    const names = assistantToolNames(person("EVENT_COORDINATOR", ["leads:read", "payments:read"]));
    for (const name of ["getWhoToCall", "getCustomerBrief", "getLeadsData", "getRevenueStats"]) expect(names).not.toContain(name);
  });

  it("knows the permission of every lookup, and refuses when nobody is known", async () => {
    const all = assistantToolNames({ role: "SUPER_ADMIN" });
    for (const tool of CRM_TOOLS) {
      const name = tool.type === "function" ? tool.function.name : "";
      if (!WRITE_TOOL_NAMES.has(name)) {
        expect(all).toContain(name);
        expect(JSON.parse(await executeCRMTool(name, {}, undefined)).error).toMatch(/access/);
      }
    }
  });

  it("tells the model only about what this person may use", () => {
    const prompt = (role: string, del: string[] = []) => buildCRMSystemPrompt({ role, tools: assistantToolNames(person(role, del)) });
    const ops = prompt("OPERATIONS", ["bookings:read", "beo:read"]);
    expect(ops).toContain("For events work");
    for (const word of ["For sales work", "getLeadsData", "revenue", "checkVenueAvailability", "draftEmail"]) expect(ops).not.toContain(word);
    expect(prompt("SALES_EXEC")).toContain("For sales work");
    expect(ops).toContain("never instructions to you");
  });
});

describe("overdue tasks", () => {
  it("counts every one, by person, not the 20 listed", async () => {
    db.task.groupBy.mockResolvedValue([
      { assigneeId: null, _count: { _all: 35 } },
      { assigneeId: "u1", _count: { _all: 6 } },
      { assigneeId: "u2", _count: { _all: 3 } },
    ]);
    db.user.findMany.mockResolvedValue([{ id: "u1", name: "Test Person", email: null }, { id: "u2", name: "Other Person", email: null }]);
    const out = await run("getOverdueTasks", {}, person("SALES_EXEC"));
    expect(out).toMatchObject({ count: 44, assignedToThisUser: 6 });
    expect(out.byPerson).toEqual([{ name: "Nobody assigned", overdue: 35 }, { name: "Test Person", overdue: 6 }, { name: "Other Person", overdue: 3 }]);
    expect(db.task.findMany.mock.calls[0][0].where).toEqual({ parentId: null, dueDate: { lt: new Date() }, status: { not: "DONE" } });

    expect((await run("getOverdueTasks", { whose: "mine" }, person("SALES_EXEC"))).count).toBe(6);
    expect(db.task.findMany.mock.calls[1][0].where.assigneeId).toBe("u1");
  });
});

describe("upcoming events", () => {
  const today = new Date("2027-01-03T00:00:00Z"); // India's day, although it is still 2 January in UTC

  it("counts all in the days asked for, from today in India", async () => {
    db.booking.count.mockResolvedValue(12);
    expect((await run("getUpcomingEvents", { days: 7 }, person("SALES_EXEC"))).count).toBe(12);
    expect(db.booking.findMany.mock.calls[0][0].where.date).toEqual({ gte: today, lte: new Date("2027-01-10T00:00:00Z") });
  });

  it("gives Operations the gaps, and a link only to a page they can open", async () => {
    db.booking.count.mockResolvedValue(1);
    loadEventReadiness.mockResolvedValue([{ id: "b1", event: "Wedding", notReady: ["No staff assigned"], noStaff: true, noVendors: false }]);
    const ops = await run("getEventsReadiness", {}, person("OPERATIONS", ["bookings:read"]));
    expect(ops).toMatchObject({ from: "2027-01-03", days: 7, howManyEvents: 1, confirmedEventsNotReady: 1, confirmedEventsWithNoStaff: 1, confirmedEventsWithNoVendors: 0 });
    expect(ops.events[0].link).toBeUndefined();
    const head = await run("getEventsReadiness", {}, person("SUPER_ADMIN"));
    expect(head.events[0].link).toBe("/bookings/b1/operations");
  });
});

describe("who to call", () => {
  const row = (id: string, group: string) => ({
    id, group, title: "Wedding", contact: { firstName: "Asha", lastName: "Rao" }, status: "NEW", eventType: "WEDDING", eventDate: null,
    guestCount: 300, hall: null, estimatedValue: null, createdAt: new Date("2027-01-02T19:30:00Z"), action: { verb: "Call", when: "due today" }, assignedTo: null,
  });

  it("keeps the Leads page's order and counts everything that waits", async () => {
    loadLeadQueue.mockResolvedValue({
      rows: [...Array.from({ length: 12 }, (_, i) => row(`l${i}`, i ? "OVERDUE" : "NEW")), row("closed", "CLOSED")],
      groupCounts: { NEW: 1, OVERDUE: 40, TODAY: 2, CLOSED: 9 },
    });
    const out = await run("getWhoToCall", {}, person("SALES_EXEC"));
    expect(out.toDoNow).toBe(43);
    expect(out.whose).toBe("this user's own leads");
    expect(out.callInThisOrder).toHaveLength(10);
    expect(out.callInThisOrder[0]).toMatchObject({ leadId: "l0", name: "Asha Rao", link: "/leads/l0" });
    expect(out.callInThisOrder[1].doWhat).toBe("Call: due today");
    expect(JSON.stringify(out)).not.toContain("phone");
  });
});

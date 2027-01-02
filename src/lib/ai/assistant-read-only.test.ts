import { afterEach, describe, expect, it, vi } from "vitest";

// Veloria AI starts read-only: until VELORIA_AI_ACTIONS is "on" the model is
// not offered the tools that create or change records, is told so, and a
// request for one is refused without touching the database.

const db = vi.hoisted(() => ({
  task: { create: vi.fn() },
  communication: { create: vi.fn() },
  contact: { create: vi.fn(), findFirst: vi.fn() },
  lead: { create: vi.fn() },
  deal: { update: vi.fn(), findUnique: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("./openai-client", () => ({ chatCompletionWithSystem: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("@/lib/activity-logger", () => ({ logActivity: vi.fn() }));

import { CRM_TOOLS, WRITE_TOOL_NAMES, assistantTools, executeCRMTool } from "./crm-tools";
import { buildCRMSystemPrompt } from "./system-prompt";

const names = (tools: typeof CRM_TOOLS) =>
  tools.map((t) => (t.type === "function" ? t.function.name : "?"));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Veloria AI read-only start", () => {
  it("names only tools that exist", () => {
    for (const name of WRITE_TOOL_NAMES) expect(names(CRM_TOOLS)).toContain(name);
  });

  it("offers the model no tool that changes data", () => {
    vi.stubEnv("VELORIA_AI_ACTIONS", "");
    const offered = names(assistantTools());
    for (const name of WRITE_TOOL_NAMES) expect(offered).not.toContain(name);
    expect(offered).toHaveLength(CRM_TOOLS.length - WRITE_TOOL_NAMES.size);
    expect(offered).toContain("getLeadsData");
    expect(offered).toContain("checkVenueAvailability");
  });

  it("offers every tool once actions are switched on", () => {
    vi.stubEnv("VELORIA_AI_ACTIONS", "on");
    expect(names(assistantTools())).toEqual(names(CRM_TOOLS));
  });

  it("refuses a change the model asks for anyway, and writes nothing", async () => {
    vi.stubEnv("VELORIA_AI_ACTIONS", "");
    const ctx = { userId: "u1", userName: "Test Person", role: "SUPER_ADMIN" };
    for (const name of WRITE_TOOL_NAMES) {
      const out = JSON.parse(await executeCRMTool(name, { title: "x", contactId: "c1", dealId: "d1" }, ctx));
      expect(out.error).toMatch(/cannot create or change records/);
    }
    expect(db.task.create).not.toHaveBeenCalled();
    expect(db.communication.create).not.toHaveBeenCalled();
    expect(db.contact.create).not.toHaveBeenCalled();
    expect(db.lead.create).not.toHaveBeenCalled();
    expect(db.deal.update).not.toHaveBeenCalled();
  });

  it("tells the model what it may do", () => {
    const readOnly = buildCRMSystemPrompt({ name: "Test Person", role: "SALES_EXEC" });
    expect(readOnly).toContain("You CANNOT create or change records yet");
    expect(readOnly).not.toContain("createTask");
    expect(readOnly).not.toContain("${");

    const acting = buildCRMSystemPrompt({ name: "Test Person", role: "SALES_EXEC", actions: true });
    expect(acting).toContain("createTask");
    expect(acting).toContain("For ACTION tools");
    expect(acting).not.toContain("You CANNOT create or change records yet");

    for (const prompt of [readOnly, acting]) {
      expect(prompt).toContain("never quote a price");
      expect(prompt).toContain("Reply in the language the user writes in");
      expect(prompt).toContain("Always use tools to get real data");
    }
  });
});

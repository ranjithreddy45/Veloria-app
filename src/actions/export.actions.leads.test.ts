import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ role: "SALES_EXEC", findMany: vi.fn(async (_: { where: Record<string, unknown> }) => []) }));
vi.mock("@/../auth", () => ({ auth: vi.fn(async () => ({ user: { id: "rep", role: m.role } })) }));
vi.mock("@/lib/crm/lead-viewer", () => ({ leadViewer: vi.fn(async (u: { id: string; role: string }) => ({ id: u.id, role: u.role })) }));
vi.mock("@/lib/prisma", () => {
  const empty = { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => []) };
  return { prisma: new Proxy({}, { get: (_, k) => (k === "lead" ? { ...empty, findMany: m.findMany } : empty) }) };
});

import { exportLeads } from "./export.actions";

beforeEach(() => {
  vi.clearAllMocks();
  m.role = "SALES_EXEC";
});

it.each(["all", "unassigned"] as const)("a salesperson cannot take '%s' leads away in a file", async (scope) => {
  expect(await exportLeads({ scope })).toMatchObject({ success: false, error: expect.stringContaining("Only a manager") });
  expect(m.findMany).not.toHaveBeenCalled();
});

it("their own leads still export, and a manager exports every lead", async () => {
  expect((await exportLeads({ scope: "mine" })).success).toBe(true);
  expect(m.findMany.mock.calls[0][0].where).toMatchObject({ assignedToId: "rep" });
  m.role = "SALES_HEAD";
  expect((await exportLeads({ scope: "all" })).success).toBe(true);
  expect(m.findMany.mock.calls[1][0].where).not.toHaveProperty("assignedToId");
});

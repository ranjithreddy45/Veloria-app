import { expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ stages: vi.fn(async (_: { include: { deals: { where: unknown } } }) => []), scoped: false, team: null as string | null }));
vi.mock("@/lib/prisma", () => ({ prisma: { pipelineStage: { findMany: m.stages } } }));
vi.mock("@/../auth", () => ({ auth: async () => ({ user: { id: "u1", role: "SALES_HEAD" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/permissions", async (real) => ({ ...(await real<object>()), hasPermission: () => true }));
vi.mock("@/lib/crm-venue/scope", async (real) => ({
  ...(await real<object>()),
  venueScopeFor: async () => (m.scoped ? { scoped: true, userId: "u1", venueIds: ["v1"] } : { scoped: false }),
}));
vi.mock("@/lib/crm/lead-viewer", async (real) => ({ ...(await real<object>()), leadViewer: async () => ({ id: "u1", role: "SALES_HEAD", salesTeam: null }) }));

import { getPipelineStages } from "./pipeline.actions";

const boardFilter = () => JSON.stringify(m.stages.mock.calls.at(-1)![0].include.deals.where);

it("a hidden or trashed lead's deal is off the board, for everyone", async () => {
  await getPipelineStages();
  expect(boardFilter()).toContain('"lead":{"deletedAt":null');
  await getPipelineStages({ team: "WEDDING" });
  expect(boardFilter()).toContain('"lead":{"deletedAt":null');
  m.scoped = true;
  await getPipelineStages();
  expect(boardFilter()).toContain('{"AND":[{"lead":{"deletedAt":null}}');
});

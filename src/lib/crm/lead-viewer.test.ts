import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ user: { findUnique: vi.fn() }, lead: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crm-venue/scope", () => ({ getCrmVenueIds: vi.fn(async () => []), leadInScope: vi.fn(async () => false) }));

import { changeableLeadIds } from "./lead-viewer";

const rows = [
  { id: "mine", assignedToId: "rep", salesTeam: null },
  { id: "theirs", assignedToId: "other", salesTeam: null },
  { id: "nobody", assignedToId: null, salesTeam: null },
];

describe("which of the ticked leads a bulk action may touch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.user.findUnique.mockResolvedValue({ salesTeam: null });
    db.lead.findMany.mockResolvedValue(rows);
  });
  const ids = rows.map((r) => r.id);

  it("a salesperson: only their own, though they can see them all", async () => {
    expect(await changeableLeadIds({ id: "rep", role: "SALES_EXEC" }, ids)).toEqual(["mine"]);
  });
  it("a manager: all of them, with nothing to look up", async () => {
    expect(await changeableLeadIds({ id: "head", role: "SALES_HEAD" }, ids)).toEqual(ids);
    expect(db.lead.findMany).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findMany } } }));

import { CALL_AGENT_ROLES, findAgentByFirstName } from "./call-agent";

beforeEach(() => findMany.mockReset());

describe("findAgentByFirstName", () => {
  it("credits the one active rep with that first name", async () => {
    findMany.mockResolvedValue([{ id: "u1" }]);
    expect(await findAgentByFirstName(" Rishav ")).toBe("u1");
    const { where } = findMany.mock.calls[0]![0];
    // The trailing space keeps "Ravi" from matching "Ravindra".
    expect(where).toMatchObject({ isActive: true, name: { startsWith: "Rishav ", mode: "insensitive" } });
  });

  it("credits nobody when two reps share the name, or none has it", async () => {
    findMany.mockResolvedValueOnce([{ id: "u1" }, { id: "u2" }]).mockResolvedValueOnce([]);
    expect(await findAgentByFirstName("Jaffer")).toBeNull();
    expect(await findAgentByFirstName("Dilkash")).toBeNull();
  });

  it("does not guess from a full name, a wildcard or nothing", async () => {
    for (const n of ["Rishav Kumar", "%", "a_b", "", null, undefined]) expect(await findAgentByFirstName(n)).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("never credits an admin", () => {
    expect(CALL_AGENT_ROLES).not.toContain("SUPER_ADMIN");
    expect(CALL_AGENT_ROLES).not.toContain("ADMIN");
  });
});

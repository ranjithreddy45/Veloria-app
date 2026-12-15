import { describe, it, expect } from "vitest";
import { buildLeadListWhere } from "./lead-filters";

const rep = { id: "rishav", role: "SALES_EXEC", salesTeam: null };

describe("ad quality filter", () => {
  it("filters on leadQuality, separately from status", () => {
    const { where } = buildLeadListWhere({ quality: "QUALIFIED" }, rep);
    expect(where.leadQuality).toBe("QUALIFIED");
    expect(where.status).toBeUndefined();
    expect(where.assignedToId).toBe("rishav");
  });

  it("Junk covers every junk reason and Duplicate", () => {
    const { where } = buildLeadListWhere({ quality: "JUNK" }, rep);
    expect(where.leadQuality).toEqual({
      in: ["JUNK_ACCIDENTAL", "JUNK_WRONG_SERVICE", "JUNK_OUT_OF_AREA", "JUNK_PRICE_ONLY", "JUNK_UNREACHABLE", "DUPLICATE"],
    });
  });

  it("combines with a status filter", () => {
    const { where } = buildLeadListWhere({ quality: "QUALIFIED", status: "CONTACTED" }, rep);
    expect(where.leadQuality).toBe("QUALIFIED");
    expect(where.status).toBe("CONTACTED");
  });

  it("ignores unknown values", () => {
    expect(buildLeadListWhere({ quality: "BOGUS" }, rep).where.leadQuality).toBeUndefined();
    expect(buildLeadListWhere({}, rep).where.leadQuality).toBeUndefined();
  });
});

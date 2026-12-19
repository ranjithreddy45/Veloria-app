import { describe, expect, it } from "vitest";
import { buildLeadListWhere, leadSearchConditions } from "./lead-filters";

const admin = { id: "a1", role: "ADMIN" };
const phones = (q: string) => JSON.stringify(leadSearchConditions(q)).match(/"phone":\{"contains":"([^"]+)"/g) ?? [];

describe("search", () => {
  it("every word must match, so a full name finds one person", () => {
    const c = leadSearchConditions("Asha  Rao");
    expect(c).toHaveLength(2);
    expect(JSON.stringify(c[0])).toContain("Asha");
    expect(JSON.stringify(c[1])).toContain("Rao");
  });
  it.each(["+91 98765 43210", "09876543210", "98765-43210", "9876543210"])("finds a phone typed as %s", (q) => {
    const found = phones(q).join(" ");
    expect(found).toContain('"9876543210"');
    for (const stored of ["98765 43210", "98765-43210", "987 654 3210", "987-654-3210", "9876-543-210"]) expect(found).toContain(`"${stored}"`);
  });
  it("digits can also be part of an email", () => expect(JSON.stringify(leadSearchConditions("1990"))).toContain('"email":{"contains":"1990"'));
  it("finds the last four digits", () => expect(phones("3210").join()).toContain('"3210"'));
  it("a search can never widen who may see what", () => {
    const r = buildLeadListWhere({ search: "asha", scope: "mine" }, { id: "r1", role: "SALES_EXEC" });
    expect(r.where.assignedToId).toBe("r1");
    expect(r.where.OR).toBeUndefined();
  });
});

describe("status", () => {
  it("takes one, several, and ignores made-up ones", () => {
    expect(buildLeadListWhere({ status: "NEW" }, admin).where.status).toBe("NEW");
    expect(buildLeadListWhere({ status: "NEW,WON,NOPE" }, admin).where.status).toEqual({ in: ["NEW", "WON"] });
    expect(buildLeadListWhere({ status: "NOPE" }, admin).where.status).toBeUndefined();
  });
  it("with overdue, keeps only the open ones picked", () => {
    expect(buildLeadListWhere({ status: "NEW,WON", due: "overdue" }, admin).where.status).toBe("NEW");
    expect(buildLeadListWhere({ status: "WON", due: "overdue" }, admin).where.status).toEqual({ in: [] });
  });
});

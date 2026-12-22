// Go-live fixes (journey audit issues 4, 7, 8): raising a requisition without
// an ATS opening, department matching, CRM links only where they open, and one
// "waiting for you" count. Pure functions only.
import { describe, expect, it } from "vitest";
import { hiringWaiting, hiringWaitingParts, matchDepartment, raiseGap, requisitionDepartment, MAX_REQUEST_POSITIONS } from "./recruitment";
import { canOpenHref, crmAccessFrom, refLink } from "./scorecard-links";

const base = {
  jobOpeningId: null as string | null,
  role: "Banquet captain" as string | null,
  departmentId: "dep-ops" as string | null,
  legalEntityId: "co-1" as string | null,
  positions: 2 as number | null,
  ownerUserId: "u-hr" as string | null,
  reason: "Two weddings a week need a second captain",
  band: "B" as const,
  signingDate: null as Date | null,
  benchRoleId: null as string | null,
};

describe("raiseGap — a hiring request without an ATS opening", () => {
  it("accepts a complete request", () => {
    expect(raiseGap(base)).toBeNull();
  });
  it("needs the role, department, company and headcount when there is no opening", () => {
    expect(raiseGap({ ...base, role: " " })).toMatch(/role/i);
    expect(raiseGap({ ...base, role: "x".repeat(121) })).toMatch(/120/);
    expect(raiseGap({ ...base, departmentId: null })).toMatch(/department/i);
    expect(raiseGap({ ...base, legalEntityId: null })).toMatch(/company/i);
    expect(raiseGap({ ...base, positions: null })).toMatch(/number of people/i);
    expect(raiseGap({ ...base, positions: 0 })).toMatch(/number of people/i);
    expect(raiseGap({ ...base, positions: 1.5 })).toMatch(/number of people/i);
    expect(raiseGap({ ...base, positions: MAX_REQUEST_POSITIONS + 1 })).toMatch(/number of people/i);
    expect(raiseGap({ ...base, positions: MAX_REQUEST_POSITIONS })).toBeNull();
  });
  it("needs none of those when an existing opening is picked", () => {
    expect(raiseGap({ ...base, jobOpeningId: "op-1", role: null, departmentId: null, legalEntityId: null, positions: null })).toBeNull();
  });
  it("always needs an owner and a business reason", () => {
    expect(raiseGap({ ...base, ownerUserId: null })).toMatch(/owner/i);
    expect(raiseGap({ ...base, reason: "  short  " })).toMatch(/business reason/i);
    expect(raiseGap({ ...base, jobOpeningId: "op-1", ownerUserId: null })).toMatch(/owner/i);
  });
  it("keeps the new venue launch rules", () => {
    expect(raiseGap({ ...base, band: "LAUNCH" })).toMatch(/signing date/i);
    expect(raiseGap({ ...base, band: "LAUNCH", signingDate: new Date("2027-01-10") })).toMatch(/bench/i);
    expect(raiseGap({ ...base, band: "LAUNCH", signingDate: new Date("2027-01-10"), benchRoleId: "b1" })).toBeNull();
    expect(raiseGap({ ...base, signingDate: new Date("not a date") })).toMatch(/invalid signing date/i);
  });
});

describe("matchDepartment — the opening's free text to a Department", () => {
  const deps = [
    { id: "dep-sales", name: "Sales Team" },
    { id: "dep-ops", name: "Operations" },
  ];
  it("matches by id", () => expect(matchDepartment("dep-ops", deps)).toBe("dep-ops"));
  it("ignores case and spacing", () => {
    expect(matchDepartment("  sales   TEAM ", deps)).toBe("dep-sales");
    expect(matchDepartment("operations", deps)).toBe("dep-ops");
    expect(matchDepartment("Sales\tTeam", deps)).toBe("dep-sales");
  });
  it("matches a department whose own name has stray spaces", () => {
    expect(matchDepartment("Kitchen", [{ id: "dep-k", name: " Kitchen  " }])).toBe("dep-k");
  });
  it("is null for empty or unknown text", () => {
    expect(matchDepartment(null, deps)).toBeNull();
    expect(matchDepartment("   ", deps)).toBeNull();
    expect(matchDepartment("Sales", deps)).toBeNull();
  });
  it("the department chosen when raised wins over the opening's text", () => {
    expect(requisitionDepartment("dep-ops", "dep-sales")).toBe("dep-ops");
    expect(requisitionDepartment(null, "dep-sales")).toBe("dep-sales");
    expect(requisitionDepartment(null, null)).toBeNull();
  });
});

describe("CRM links only where the viewer's permissions open them", () => {
  const staff = crmAccessFrom({ user: { role: "OPERATIONS_HEAD" } });
  const hr = crmAccessFrom({ user: { role: "HR_MANAGER" } });
  const admin = crmAccessFrom({ user: { role: "ADMIN" } });
  it("reads the role's permissions and the session overrides", () => {
    expect(staff.perms).not.toContain("recruit:read");
    expect(hr.perms).toEqual(expect.arrayContaining(["recruit:read", "hr:read"]));
    expect(admin.perms).toEqual(expect.arrayContaining(["recruit:read", "hr:read", "performance:read"]));
    expect(crmAccessFrom({ user: { role: "OPERATIONS_HEAD", permsAdd: ["recruit:read"] } }).perms).toContain("recruit:read");
    expect(crmAccessFrom({ user: { role: "HR_MANAGER", permsDel: ["recruit:read"] } }).perms).not.toContain("recruit:read");
    expect(crmAccessFrom(null).perms).toEqual([]);
  });
  it("canOpenHref: CRM pages need their route permission; HR-ops pages are always offered", () => {
    expect(canOpenHref("/recruitment/candidates/c1", staff)).toBe(false);
    expect(canOpenHref("/recruitment/candidates/c1", hr)).toBe(true);
    expect(canOpenHref("/people/e1?tab=x", staff)).toBe(false);
    expect(canOpenHref("/hr-ops/recruitment/r1", staff)).toBe(true);
    expect(canOpenHref("/hr-ops/recruitment/my-part", { perms: [] })).toBe(true);
  });
  it("refLink gives plain text (null) for a CRM record the viewer can't open", () => {
    expect(refLink({ type: "RecCandidate", id: "c1" }, staff)).toBeNull();
    expect(refLink({ type: "Employee", id: "e1" }, staff)).toBeNull();
    expect(refLink({ type: "KraScorecard", id: "k1" }, staff)).toBeNull();
    expect(refLink({ type: "Regularization", id: "g1" }, staff)).toBeNull();
    expect(refLink({ type: "RecCandidate", id: "c1" }, hr)).toBe("/recruitment/candidates/c1");
    // HR-ops pages are never hidden; they check access themselves.
    expect(refLink({ type: "RecRequisition", id: "r1@join" }, staff)).toBe("/hr-ops/recruitment/r1");
    // Without the viewer's access, the link is built as before.
    expect(refLink({ type: "RecCandidate", id: "c1" })).toBe("/recruitment/candidates/c1");
  });
});

describe("hiringWaiting — one count for My Work and the approval centre", () => {
  const empty = { requisitionIds: [], decidableApprovalIds: [], reviewableConflictIds: [], needEvaluatorCandidateIds: [], owedInterviewIds: [], undeclaredEvaluationIds: [] };
  it("adds every kind, counting an approval seen on both pages once", () => {
    const w = hiringWaiting({ ...empty, requisitionIds: ["r1"], decidableApprovalIds: ["a1", "a2", "a1"], reviewableConflictIds: ["c1"], needEvaluatorCandidateIds: ["k1"], owedInterviewIds: ["i1", "i2"], undeclaredEvaluationIds: ["e1"] });
    expect(w).toEqual({ requisitions: 1, approvals: 2, conflicts: 1, evaluatorsNeeded: 1, interviews: 2, evaluations: 1, total: 8 });
  });
  it("is zero with nothing waiting", () => {
    expect(hiringWaiting(empty).total).toBe(0);
    expect(hiringWaitingParts(hiringWaiting(empty))).toEqual([]);
  });
  it("says what the count is made of", () => {
    const w = hiringWaiting({ ...empty, decidableApprovalIds: ["a1"], owedInterviewIds: ["i1", "i2"] });
    expect(hiringWaitingParts(w)).toEqual(["1 approval", "2 interview scorecards"]);
  });
});

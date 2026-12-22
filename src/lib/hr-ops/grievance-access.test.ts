// S-1 (spec 2.1): who is conflicted on a grievance, and where it goes instead. Synthetic ids only.
import { describe, expect, it } from "vitest";
import type { Grant, Viewer } from "./access";
import { canHandleGrievance, conflictMessage, grievanceConflict, handlerRolesFor, subjectLevel, whoHandles, type GrievanceSubject } from "./grievance-access";

const VG = "entity-a";
const OTHER = "entity-b";
const g = (role: Grant["role"], legalEntityId: string | null = VG): Grant => ({ role, legalEntityId, departmentId: null, location: null });
const viewer = (over: Partial<Viewer>): Viewer => ({ userId: "u-x", employeeId: null, grants: [], isSuperAdmin: false, bootstrapOpen: false, managedEmployeeIds: new Set(), ...over });

// Org: e-ceo ← e-mgmt ← e-hrhead ← e-hrexec ; e-mgmt ← e-sales ← e-rep ; e-mgmt2 ← e-ceo
const ceo = viewer({ userId: "u-ceo", employeeId: "e-ceo", grants: [g("CEO")] });
const mgmt = viewer({ userId: "u-mgmt", employeeId: "e-mgmt", grants: [g("MANAGEMENT")] });
const mgmt2 = viewer({ userId: "u-mgmt2", employeeId: "e-mgmt2", grants: [g("MANAGEMENT")] });
const hrHead = viewer({ userId: "u-hrhead", employeeId: "e-hrhead", grants: [g("HR_HEAD")] });
const committee = viewer({ userId: "u-posh", employeeId: "e-hrexec", grants: [g("POSH_COMMITTEE")] });
const chains: Record<string, string[]> = {
  "e-ceo": [],
  "e-mgmt": ["e-ceo"],
  "e-mgmt2": ["e-ceo"],
  "e-hrhead": ["e-mgmt", "e-ceo"],
  "e-hrexec": ["e-hrhead", "e-mgmt", "e-ceo"],
  "e-sales": ["e-mgmt", "e-ceo"],
  "e-rep": ["e-sales", "e-mgmt", "e-ceo"],
};
const roles: Record<string, GrievanceSubject["roles"]> = { "e-ceo": ["CEO"], "e-mgmt": ["MANAGEMENT"], "e-mgmt2": ["MANAGEMENT"], "e-hrhead": ["HR_HEAD"], "e-hrexec": ["HR_EXECUTIVE", "POSH_COMMITTEE"] };
const subject = (id: string): GrievanceSubject => ({ employeeId: id, userId: `u-${id.slice(2)}`, managerChain: chains[id], roles: roles[id] ?? [] });
const about = (id: string | null, type = "GENERAL") => ({ legalEntityId: VG, type, aboutEmployeeId: id });
const line = (v: Viewer, id: string | null) => ({ subject: id ? subject(id) : null, viewerChain: (v.employeeId && chains[v.employeeId]) || [] });
const can = (v: Viewer, id: string | null, type = "GENERAL") => canHandleGrievance(v, about(id, type), line(v, id));
const why = (v: Viewer, id: string | null, type = "GENERAL") => grievanceConflict(v, about(id, type), line(v, id));

describe("grievance conflicts (S-1)", () => {
  it("levels and the next level up", () => {
    expect(subjectLevel([])).toBe("STAFF");
    expect(subjectLevel(["RECRUITER"])).toBe("HR");
    expect(subjectLevel(["HR_HEAD", "MANAGEMENT"])).toBe("MANAGEMENT");
    expect(subjectLevel(["CEO", "HR_HEAD"])).toBe("CEO");
    expect(handlerRolesFor("STAFF")).toEqual(["CEO", "MANAGEMENT", "HR_HEAD"]);
    expect(handlerRolesFor("HR")).toEqual(["CEO", "MANAGEMENT"]);
    expect(handlerRolesFor("MANAGEMENT")).toEqual(["CEO"]);
  });

  it("a grievance naming nobody: anyone with the permission, nobody without", () => {
    expect([ceo, mgmt, hrHead].every((v) => can(v, null))).toBe(true);
    expect(why(hrHead, null)).toBeNull();
    expect(can(viewer({ grants: [g("HR_HEAD", OTHER)] }), null)).toBe(false);
    expect(can(viewer({ grants: [g("HR_EXECUTIVE")] }), null)).toBe(false);
  });

  it("about the HR Head: never the HR Head, nor their manager; goes to other management and the CEO", () => {
    expect(why(hrHead, "e-hrhead")).toBe("SUBJECT");
    expect(can(hrHead, "e-hrhead")).toBe(false);
    expect(why(mgmt, "e-hrhead")).toBe("MANAGES_SUBJECT");
    expect(can(mgmt2, "e-hrhead")).toBe(true);
    expect(can(ceo, "e-hrhead")).toBe(true); // up the line, but the last level up
  });

  it("about the HR Head, matched by login when the viewer has no employee record", () => {
    const loginOnly = viewer({ userId: "u-hrhead", employeeId: null, grants: [g("HR_HEAD"), g("MANAGEMENT")] });
    expect(why(loginOnly, "e-hrhead")).toBe("SUBJECT");
  });

  it("about anyone in HR: the HR Head is their manager and HR, so management or the CEO handle it", () => {
    expect(why(hrHead, "e-hrexec", "GENERAL")).toBe("MANAGES_SUBJECT");
    const peerHrHead = viewer({ userId: "u-hr2", employeeId: "e-hr2", grants: [g("HR_HEAD")] });
    expect(why(peerHrHead, "e-hrexec")).toBe("LEVEL");
    expect(can(mgmt2, "e-hrexec")).toBe(true);
  });

  it("about a member of management: only the CEO, not a management peer, not anyone below them", () => {
    expect(why(mgmt2, "e-mgmt")).toBe("LEVEL");
    expect(why(hrHead, "e-mgmt")).toBe("REPORTS_TO_SUBJECT");
    expect(can(ceo, "e-mgmt")).toBe(true);
  });

  it("about a CEO: another CEO grant holder only", () => {
    const coFounder = viewer({ userId: "u-cf", employeeId: "e-cf", grants: [g("CEO")] });
    expect(why(ceo, "e-ceo")).toBe("SUBJECT");
    expect(why(mgmt, "e-ceo")).toBe("REPORTS_TO_SUBJECT");
    expect(why(mgmt2, "e-ceo")).toBe("REPORTS_TO_SUBJECT");
    expect(why(viewer({ userId: "u-m3", employeeId: "e-m3", grants: [g("MANAGEMENT")] }), "e-ceo")).toBe("LEVEL");
    expect(can(coFounder, "e-ceo")).toBe(true);
  });

  it("about a sales rep: their managers up the line are conflicted (a CEO excepted); the HR Head outside the line handles it", () => {
    const salesHeadWithHr = viewer({ userId: "u-sales", employeeId: "e-sales", grants: [g("HR_HEAD")] });
    expect(why(salesHeadWithHr, "e-rep")).toBe("MANAGES_SUBJECT");
    expect(why(mgmt, "e-rep")).toBe("MANAGES_SUBJECT");
    expect(can(hrHead, "e-rep")).toBe(true);
    expect(can(ceo, "e-rep")).toBe(true);
  });

  it("a direct report's complaint against their manager is hidden from that manager", () => {
    const mgr = viewer({ userId: "u-sales", employeeId: "e-sales", grants: [g("MANAGEMENT")] });
    expect(why(mgr, "e-sales")).toBe("SUBJECT");
    expect(can(mgmt2, "e-sales")).toBe(true);
  });

  it("POSH: the committee only; a member in the person's line is conflicted, a CEO too", () => {
    const ceoOnCommittee = viewer({ userId: "u-ceo", employeeId: "e-ceo", grants: [g("CEO"), g("POSH_COMMITTEE")] });
    expect(can(ceo, "e-rep", "POSH")).toBe(false); // no committee seat
    expect(why(ceoOnCommittee, "e-rep", "POSH")).toBe("MANAGES_SUBJECT");
    expect(can(committee, "e-rep", "POSH")).toBe(true); // no level rule for POSH
    expect(can(committee, "e-hrexec", "POSH")).toBe(false); // about the member themself
  });

  it("the refusal names who handles it and never says which rule applied", () => {
    const m = conflictMessage({ type: "GENERAL" }, subject("e-mgmt"));
    expect(m).toContain("The CEO / Founder handles it.");
    expect(m).not.toMatch(/about you/i);
    expect(whoHandles({ type: "GENERAL" }, subject("e-hrhead"))).toBe("Management or the CEO / Founder handle it.");
    expect(whoHandles({ type: "POSH" }, null)).toMatch(/Internal Committee/);
  });
});

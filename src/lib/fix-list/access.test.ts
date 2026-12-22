import { describe, expect, it } from "vitest";
import { ageText, canDismissItem, canSeeOwner, cleanReason, hasTeam, isTeamMember, seesEveryone, type FixViewer } from "./access";

const viewer = (v: Partial<FixViewer> = {}): FixViewer => ({
  userId: "me",
  role: "SALES_EXEC",
  isManagement: false,
  reportUserIds: new Set<string>(),
  ...v,
});
const open = (ownerUserId: string) => ({ ownerUserId, resolvedAt: null, dismissedAt: null });

describe("who sees what", () => {
  it("staff see only their own items", () => {
    const v = viewer({ role: "STAFF" });
    expect(seesEveryone(v)).toBe(false);
    expect(hasTeam(v)).toBe(false);
    expect(canSeeOwner(v, "me")).toBe(true);
    expect(canSeeOwner(v, "someone")).toBe(false);
  });

  it("a manager sees their direct reports, not other people", () => {
    const v = viewer({ reportUserIds: new Set(["a", "b"]) });
    expect(hasTeam(v)).toBe(true);
    expect(isTeamMember(v, "a")).toBe(true);
    expect(canSeeOwner(v, "b")).toBe(true);
    expect(canSeeOwner(v, "c")).toBe(false);
    expect(seesEveryone(v)).toBe(false);
  });

  it("the viewer is never their own team member", () => {
    const v = viewer({ reportUserIds: new Set(["me"]) });
    expect(hasTeam(v)).toBe(false);
    expect(isTeamMember(v, "me")).toBe(false);
  });

  it("SUPER_ADMIN and ADMIN see everyone", () => {
    for (const role of ["SUPER_ADMIN", "ADMIN"]) {
      const v = viewer({ role });
      expect(seesEveryone(v)).toBe(true);
      expect(canSeeOwner(v, "anyone")).toBe(true);
    }
  });

  it("HR-ops Management / CEO see everyone, whatever their CRM role", () => {
    const v = viewer({ role: "STAFF", isManagement: true });
    expect(seesEveryone(v)).toBe(true);
    expect(canSeeOwner(v, "anyone")).toBe(true);
  });

  it("other head roles do not see everyone by role alone", () => {
    for (const role of ["SALES_HEAD", "FINANCE", "HR_MANAGER", "OPERATIONS_HEAD", null, undefined]) {
      expect(seesEveryone(viewer({ role }))).toBe(false);
    }
  });
});

describe("who may say 'This is correct'", () => {
  it("the owner may", () => {
    expect(canDismissItem(viewer(), open("me"))).toEqual({ ok: true });
  });

  it("their manager may", () => {
    expect(canDismissItem(viewer({ reportUserIds: new Set(["a"]) }), open("a"))).toEqual({ ok: true });
  });

  it("admins and management may, for anyone", () => {
    expect(canDismissItem(viewer({ role: "ADMIN" }), open("x")).ok).toBe(true);
    expect(canDismissItem(viewer({ isManagement: true }), open("x")).ok).toBe(true);
  });

  it("anyone else may not", () => {
    const d = canDismissItem(viewer({ reportUserIds: new Set(["a"]) }), open("b"));
    expect(d.ok).toBe(false);
  });

  it("an item already fixed or already marked correct can't be marked again", () => {
    const v = viewer({ role: "ADMIN" });
    expect(canDismissItem(v, { ownerUserId: "me", resolvedAt: new Date(), dismissedAt: null }).ok).toBe(false);
    expect(canDismissItem(v, { ownerUserId: "me", resolvedAt: null, dismissedAt: new Date() }).ok).toBe(false);
  });
});

describe("the reason", () => {
  it("needs at least 10 characters after trimming", () => {
    expect(cleanReason("   too short   ").ok).toBe(false); // 9 characters once trimmed
    expect(cleanReason("  123456789  ").ok).toBe(false);
    expect(cleanReason("1234567890")).toEqual({ ok: true, reason: "1234567890" });
  });

  it("rejects empty and non-string input", () => {
    expect(cleanReason("").ok).toBe(false);
    expect(cleanReason("          ").ok).toBe(false);
    expect(cleanReason(undefined).ok).toBe(false);
    expect(cleanReason(12345678901).ok).toBe(false);
  });

  it("collapses inner whitespace and caps the length", () => {
    expect(cleanReason("  paid   in\n cash  today ")).toEqual({ ok: true, reason: "paid in cash today" });
    const long = cleanReason("x".repeat(900));
    expect(long.ok && long.reason.length).toBe(500);
  });
});

describe("age text", () => {
  it("reads as plain words", () => {
    expect(ageText(0)).toBe("today");
    expect(ageText(1)).toBe("1 day");
    expect(ageText(3)).toBe("3 days");
  });
});

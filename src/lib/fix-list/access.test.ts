import { describe, expect, it } from "vitest";
import {
  TEAM_HIGHLIGHT_DAYS,
  WEEK_OLD_DAYS,
  ageText,
  canDismissItem,
  canSeeOwner,
  cleanReason,
  fixListOpenFor,
  hasTeam,
  isTeamMember,
  remindedDays,
  reminderStage,
  reminderText,
  seesEveryone,
  type FixViewer,
} from "./access";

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

describe("before FIX_LIST_MODE is on", () => {
  it("ordinary staff and managers are kept out while off or in preview", () => {
    for (const mode of ["off", "preview"] as const) {
      expect(fixListOpenFor(viewer(), mode)).toBe(false);
      expect(fixListOpenFor(viewer({ role: "SALES_HEAD", reportUserIds: new Set(["a"]) }), mode)).toBe(false);
    }
  });

  it("admins and management still see it, so the owner can preview", () => {
    for (const mode of ["off", "preview", "on"] as const) {
      expect(fixListOpenFor(viewer({ role: "SUPER_ADMIN" }), mode)).toBe(true);
      expect(fixListOpenFor(viewer({ role: "ADMIN" }), mode)).toBe(true);
      expect(fixListOpenFor(viewer({ isManagement: true }), mode)).toBe(true);
    }
  });

  it("everyone once it is on", () => {
    expect(fixListOpenFor(viewer({ role: "STAFF" }), "on")).toBe(true);
  });
});

describe("attendance about the viewer themself", () => {
  const att = (ownerUserId: string, aboutUserIds: (string | null)[]) => ({ ...open(ownerUserId), recordType: "Attendance", aboutUserIds });

  it("refuses when the day is the viewer's own, even for an admin who owns the item", () => {
    expect(canDismissItem(viewer(), att("me", ["me", null])).ok).toBe(false);
    expect(canDismissItem(viewer({ role: "SUPER_ADMIN" }), att("someone", ["me", null])).ok).toBe(false);
    expect(canDismissItem(viewer({ isManagement: true }), att("me", ["me", "x"])).ok).toBe(false);
  });

  it("refuses when the viewer entered the day by hand", () => {
    expect(canDismissItem(viewer(), att("me", ["emp", "me"])).ok).toBe(false);
  });

  it("allows the decider when the day is someone else's", () => {
    expect(canDismissItem(viewer(), att("me", ["emp", null])).ok).toBe(true);
    expect(canDismissItem(viewer(), att("me", ["emp", "hr"])).ok).toBe(true);
  });

  it("only applies to Attendance records", () => {
    expect(canDismissItem(viewer(), { ...open("me"), recordType: "Lead", aboutUserIds: ["me"] }).ok).toBe(true);
  });
});

describe("escalation by first reminder", () => {
  // 10:00 IST on 22 Dec 2026 = 04:30 UTC.
  const now = new Date("2026-12-22T04:30:00Z");

  it("null firstNotifiedAt = not reminded yet = OWNER, shown as new", () => {
    expect(remindedDays(null, now)).toBeNull();
    expect(remindedDays(undefined, now)).toBeNull();
    expect(reminderStage(null)).toBe("OWNER");
    expect(reminderText(null)).toBe("new");
  });

  it("counts whole IST days since the first reminder", () => {
    expect(remindedDays(new Date("2026-12-22T04:30:00Z"), now)).toBe(0);
    // 23:00 IST on 21 Dec is the previous India day.
    expect(remindedDays(new Date("2026-12-21T17:30:00Z"), now)).toBe(1);
    expect(remindedDays(new Date("2026-12-19T04:30:00Z"), now)).toBe(3);
  });

  it("amber (MANAGER) from 3 days, red (OWNER_REPORT) from 7", () => {
    expect(TEAM_HIGHLIGHT_DAYS).toBe(3);
    expect(WEEK_OLD_DAYS).toBe(7);
    expect(reminderStage(0)).toBe("OWNER");
    expect(reminderStage(2)).toBe("OWNER");
    expect(reminderStage(3)).toBe("MANAGER");
    expect(reminderStage(6)).toBe("MANAGER");
    expect(reminderStage(7)).toBe("OWNER_REPORT");
  });

  it("reads as plain words", () => {
    expect(reminderText(0)).toBe("reminded today");
    expect(reminderText(1)).toBe("reminded 1 day");
    expect(reminderText(4)).toBe("reminded 4 days");
  });
});

describe("labels", () => {
  it("invoice_paid_not_covered tells Finance what fixed means", async () => {
    const { fixCheckLabel } = await import("./labels");
    expect(fixCheckLabel("invoice_paid_not_covered").howToFix).toBe(
      "Record the missing payment with its date, or correct the invoice status if it was marked Paid by mistake.",
    );
  });
});

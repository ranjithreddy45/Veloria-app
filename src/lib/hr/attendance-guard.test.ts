import { describe, it, expect } from "vitest";
import {
  isPunchPhoto, photoHash, signPunchToken, verifyPunchToken, decideGuardedPunch,
  mayDecideAttendance, overCorrectionLimit, monthWindow, PUNCH_TOKEN_TTL_MS,
} from "./attendance-guard";

const jpeg = "data:image/jpeg;base64," + "A".repeat(4000);

describe("punch photo", () => {
  it("accepts a camera JPEG data URL only", () => {
    expect(isPunchPhoto(jpeg)).toBe(true);
    expect(isPunchPhoto("https://example.test/a.jpg")).toBe(false);
    expect(isPunchPhoto("data:text/html;base64," + "A".repeat(4000))).toBe(false);
    expect(isPunchPhoto("data:image/jpeg;base64,AAAA")).toBe(false); // too small to be a photo
    expect(isPunchPhoto("data:image/jpeg;base64," + "A".repeat(500_000))).toBe(false); // too big
    expect(isPunchPhoto(undefined)).toBe(false);
  });
  it("hashes the same photo the same way", () => {
    expect(photoHash(jpeg)).toBe(photoHash(jpeg));
    expect(photoHash(jpeg)).not.toBe(photoHash(jpeg + "B"));
  });
});

describe("punch token", () => {
  const secret = "s3cret";
  const t0 = 1_766_400_000_000;
  it("is valid for the same user within the time limit", () => {
    const tok = signPunchToken(secret, "u1", t0);
    expect(verifyPunchToken(secret, "u1", tok, t0 + 60_000).ok).toBe(true);
  });
  it("is refused when stale, for another user, tampered or from the future", () => {
    const tok = signPunchToken(secret, "u1", t0);
    expect(verifyPunchToken(secret, "u1", tok, t0 + PUNCH_TOKEN_TTL_MS + 1).ok).toBe(false);
    expect(verifyPunchToken(secret, "u2", tok, t0 + 1000).ok).toBe(false);
    expect(verifyPunchToken(secret, "u1", tok.slice(0, -2) + "xx", t0 + 1000).ok).toBe(false);
    expect(verifyPunchToken("other", "u1", tok, t0 + 1000).ok).toBe(false);
    expect(verifyPunchToken(secret, "u1", signPunchToken(secret, "u1", t0 + 5 * 60_000), t0).ok).toBe(false);
    expect(verifyPunchToken(secret, "u1", undefined, t0).ok).toBe(false);
  });
});

describe("guarded punch", () => {
  const inside = { hasCoords: true, verified: true, reason: null, siteName: "HQ" };
  const outside = { hasCoords: true, verified: false, reason: "Location outside every site radius", siteName: null };
  it("needs a photo", () => {
    const d = decideGuardedPunch({ hasPhoto: false, geo: inside, kind: "IN" });
    expect(d).toMatchObject({ ok: false, code: "NO_PHOTO" });
  });
  it("needs a location", () => {
    const d = decideGuardedPunch({ hasPhoto: true, geo: { ...inside, hasCoords: false, verified: false }, kind: "IN" });
    expect(d).toMatchObject({ ok: false, code: "NO_LOCATION" });
  });
  it("inside the site is an office punch", () => {
    expect(decideGuardedPunch({ hasPhoto: true, geo: inside, kind: "IN" })).toEqual({ ok: true, mode: "OFFICE" });
  });
  it("outside asks for a reason, then records an away punch for approval", () => {
    expect(decideGuardedPunch({ hasPhoto: true, geo: outside, kind: "IN" })).toMatchObject({ ok: false, code: "AWAY_REASON_NEEDED", why: outside.reason });
    // Owner, 31 Dec 2026: HR approves an away day after checking with the manager.
    expect(decideGuardedPunch({ hasPhoto: true, geo: outside, kind: "IN" })).toMatchObject({ error: expect.stringMatching(/HR approves it after checking with your manager/) });
    expect(decideGuardedPunch({ hasPhoto: true, geo: outside, kind: "IN", awayReason: "short" })).toMatchObject({ ok: false, code: "AWAY_REASON_NEEDED" });
    const d = decideGuardedPunch({ hasPhoto: true, geo: outside, kind: "OUT", awayReason: "  Site visit at the Hosa Road hall  " });
    expect(d).toMatchObject({ ok: true, mode: "AWAY", awayReason: "Site visit at the Hosa Road hall" });
    if (d.ok && d.mode === "AWAY") expect(d.flagReason).toMatch(/^Check-out: away from office/);
  });
  it("a coarse fix is treated as away, never as office", () => {
    const coarse = { hasCoords: true, verified: false, reason: "GPS accuracy ±800m is too coarse", siteName: null };
    expect(decideGuardedPunch({ hasPhoto: true, geo: coarse, kind: "IN" })).toMatchObject({ ok: false, code: "AWAY_REASON_NEEDED" });
  });
});

describe("who decides", () => {
  const base = { deciderUserId: "hr", deciderIsManagement: false, subjectUserId: "emp", subjectIsApprover: false };
  it("HR decides an ordinary employee's day", () => {
    expect(mayDecideAttendance(base).ok).toBe(true);
  });
  it("nobody decides their own, not even Management", () => {
    expect(mayDecideAttendance({ ...base, subjectUserId: "hr" }).ok).toBe(false);
    expect(mayDecideAttendance({ ...base, deciderIsManagement: true, subjectUserId: "hr" }).ok).toBe(false);
  });
  it("HR's own attendance goes to Management", () => {
    expect(mayDecideAttendance({ ...base, subjectIsApprover: true }).ok).toBe(false);
    expect(mayDecideAttendance({ ...base, subjectIsApprover: true, deciderIsManagement: true }).ok).toBe(true);
  });
  it("past the monthly limit goes to Management", () => {
    expect(mayDecideAttendance({ ...base, needsManagement: true }).ok).toBe(false);
    expect(mayDecideAttendance({ ...base, needsManagement: true, deciderIsManagement: true }).ok).toBe(true);
  });
  it("whoever entered a day by hand can't also check it", () => {
    expect(mayDecideAttendance({ ...base, markedByUserId: "hr" }).ok).toBe(false);
    expect(mayDecideAttendance({ ...base, markedByUserId: "someone-else" }).ok).toBe(true);
  });
});

describe("monthly correction limit", () => {
  it("the first three are fine, the fourth needs Management", () => {
    expect(overCorrectionLimit(0, 3)).toBe(false);
    expect(overCorrectionLimit(2, 3)).toBe(false);
    expect(overCorrectionLimit(3, 3)).toBe(true);
    expect(overCorrectionLimit(3, null)).toBe(true); // default 3
    expect(overCorrectionLimit(3, 5)).toBe(false);
  });
  it("month window is the UTC calendar month of the day", () => {
    const { start, end } = monthWindow(new Date("2026-12-31T00:00:00.000Z"));
    expect(start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

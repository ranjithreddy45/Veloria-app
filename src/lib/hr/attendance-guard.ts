// ============================================================
// Attendance guard: the rules behind the photo + location punch and the
// "nobody approves their own attendance" checks. Pure, so it is unit-tested
// without a database. The server side (who is Management, is the switch on)
// lives in ./server/attendance-guard.ts.
// ============================================================

import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { hasPermission } from "@/lib/permissions";

/** A punch photo is a small JPEG taken in the app (about 30–60 KB). */
export const MAX_PUNCH_PHOTO_CHARS = 400_000;
/** The punch must be sent within this long of opening the camera. */
export const PUNCH_TOKEN_TTL_MS = 10 * 60_000;
/** A reason for punching away from the office must say something. */
export const MIN_AWAY_REASON = 10;
/** Policy fallback when no attendance policy sets a monthly correction limit. */
export const DEFAULT_CORRECTIONS_PER_MONTH = 3;

// ---------------------------------------------------------------- photo

/** Only a JPEG/PNG/WebP data URL taken by the app's camera is accepted. */
export function isPunchPhoto(v: unknown): v is string {
  return typeof v === "string"
    && v.length > 1_000
    && v.length <= MAX_PUNCH_PHOTO_CHARS
    && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
}

export function photoHash(dataUrl: string): string {
  return createHash("sha256").update(dataUrl).digest("hex");
}

// ---------------------------------------------------------------- token
// Issued when the camera opens, carrying the server's time. Stops a punch
// built from an old request, and gives the photo stamp the server's clock.

export function signPunchToken(secret: string, userId: string, issuedAtMs: number): string {
  const body = `${userId}.${issuedAtMs}`;
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${issuedAtMs}.${mac}`;
}

export function verifyPunchToken(
  secret: string, userId: string, token: unknown, nowMs: number,
): { ok: true } | { ok: false; error: string } {
  const stale = { ok: false as const, error: "The camera was open too long. Tap Check in again." };
  if (typeof token !== "string" || !token.includes(".")) return stale;
  const [issued, mac] = token.split(".", 2);
  const issuedAtMs = Number(issued);
  if (!Number.isFinite(issuedAtMs) || !mac) return stale;
  if (issuedAtMs > nowMs + 60_000 || nowMs - issuedAtMs > PUNCH_TOKEN_TTL_MS) return stale;
  const expected = signPunchToken(secret, userId, issuedAtMs).split(".", 2)[1];
  const a = Buffer.from(mac), b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return stale;
  return { ok: true };
}

// ---------------------------------------------------------------- location

export type GuardGeo = {
  /** A usable coordinate arrived at all (the browser allowed location). */
  hasCoords: boolean;
  /** Inside an assigned site with a trusted fix (evaluateGeo's verified). */
  verified: boolean | null;
  /** Why it could not be verified, from evaluateGeo. */
  reason: string | null;
  siteName: string | null;
};

export type GuardPunchDecision =
  | { ok: true; mode: "OFFICE" }
  | { ok: true; mode: "AWAY"; awayReason: string; flagReason: string }
  | { ok: false; code: "NO_PHOTO" | "NO_LOCATION" | "AWAY_REASON_NEEDED"; error: string; why?: string };

/**
 * What a guarded punch may do. Photo and location are required; inside the
 * site it is an office punch; anywhere else it needs a reason and then waits
 * for a manager's approval (owner decision, 22 Dec: allow as a field visit).
 */
export function decideGuardedPunch(input: {
  hasPhoto: boolean; geo: GuardGeo; awayReason?: string | null; kind: "IN" | "OUT";
}): GuardPunchDecision {
  const verb = input.kind === "IN" ? "check in" : "check out";
  if (!input.hasPhoto) return { ok: false, code: "NO_PHOTO", error: `Take a photo to ${verb}.` };
  if (!input.geo.hasCoords) {
    return {
      ok: false, code: "NO_LOCATION",
      error: `Allow location for this site to ${verb}. On a phone: Settings → your browser → Location → Allow, with Precise location on.`,
    };
  }
  if (input.geo.verified === true) return { ok: true, mode: "OFFICE" };
  const why = input.geo.reason ?? "Not at an office location";
  const reason = (input.awayReason ?? "").trim();
  if (reason.length < MIN_AWAY_REASON) {
    return {
      ok: false, code: "AWAY_REASON_NEEDED", why,
      error: "You're not at your office location. Say where you are and why; HR approves it after checking with your manager.",
    };
  }
  return {
    ok: true, mode: "AWAY", awayReason: reason.slice(0, 500),
    flagReason: `${input.kind === "IN" ? "Away from office" : "Check-out: away from office"}: “${reason.slice(0, 200)}” (${why})`,
  };
}

// ---------------------------------------------------------------- who decides

export type DecisionPeople = {
  deciderUserId: string;
  /** Holds an active CEO/Management HR role. */
  deciderIsManagement: boolean;
  subjectUserId: string | null;
  /** The person whose attendance it is could approve attendance themselves (HR). */
  subjectIsApprover: boolean;
  /** Correction past the monthly limit. */
  needsManagement?: boolean;
  /** The day was entered by hand by this user. */
  markedByUserId?: string | null;
};

/**
 * Does this login role make someone an attendance approver, so that only
 * Management decides theirs? Finance carries every admin permission (owner, 28
 * Sep 2026) but does not do HR's work, so HR reviews Finance's days like anyone
 * else's (owner, 31 Dec 2026). An HR role granted to a Finance person still counts.
 */
export function roleApprovesAttendance(role: string): boolean {
  return role !== "FINANCE" && (hasPermission(role, "hr:approve") || hasPermission(role, "hr:admin"));
}

/** Nobody decides their own; HR's own and over-the-limit ones go to Management. */
export function mayDecideAttendance(p: DecisionPeople): { ok: true } | { ok: false; error: string } {
  if (p.subjectUserId && p.subjectUserId === p.deciderUserId)
    return { ok: false, error: "This is your own attendance. Someone else has to decide it." };
  if (p.markedByUserId && p.markedByUserId === p.deciderUserId)
    return { ok: false, error: "You entered this day by hand, so someone else has to check it." };
  if (p.subjectIsApprover && !p.deciderIsManagement)
    return { ok: false, error: "This person approves attendance themselves, so Management decides theirs." };
  if (p.needsManagement && !p.deciderIsManagement)
    return { ok: false, error: "This is past the monthly limit for corrections, so Management decides it." };
  return { ok: true };
}

/** Is this correction past the monthly limit? `earlier` = this month's earlier ones still counting. */
export function overCorrectionLimit(earlier: number, limit: number | null | undefined): boolean {
  const max = limit && limit > 0 ? limit : DEFAULT_CORRECTIONS_PER_MONTH;
  return earlier >= max;
}

/** UTC month window [start, end) around a UTC-midnight attendance date. */
export function monthWindow(date: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  return { start, end };
}

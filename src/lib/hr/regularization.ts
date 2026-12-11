// ============================================================
// Attendance regularization: pure helpers (no DB, no auth).
// ------------------------------------------------------------
// The form takes clock times typed in India ("09:30"). They MUST be turned
// into the real instant (09:30 IST = 04:00 UTC). The old code glued them onto
// the date as UTC ("…T09:30:00Z"), so every regularized punch showed 5½ hours
// late (09:30 → 3:00 PM) and the late/early report marked people late who
// weren't.
// ============================================================

import type { AttendanceStatus } from "@prisma/client";
import { FULL_DAY_MINUTES, HALF_DAY_MINUTES } from "./constants";

/** IST is a fixed +05:30 (no DST). */
const IST_OFFSET_MIN = 330;

/** What an employee can ask for on the Regularize form. */
export const REGULARIZATION_OPTIONS = [
  { value: "PRESENT", label: "Present", kind: "ATTENDANCE" },
  { value: "WFH", label: "Work from home", kind: "ATTENDANCE" },
  { value: "HALF_DAY", label: "Half day", kind: "ATTENDANCE" },
  { value: "LEAVE:SL", label: "Sick Leave", kind: "LEAVE", leaveCode: "SL" },
  { value: "LEAVE:EL", label: "Earned Leave", kind: "LEAVE", leaveCode: "EL" },
  { value: "LEAVE:WL", label: "Wellness Leave", kind: "LEAVE", leaveCode: "WL" },
  { value: "WEEK_OFF", label: "Week Off", kind: "WEEK_OFF" },
] as const;

export type RegularizationOptionValue = (typeof REGULARIZATION_OPTIONS)[number]["value"];
export const REGULARIZATION_LEAVE_CODES = ["SL", "EL", "WL"] as const;
export type RegularizationLeaveCode = (typeof REGULARIZATION_LEAVE_CODES)[number];

export type ParsedOption =
  | { kind: "ATTENDANCE"; status: "PRESENT" | "WFH" | "HALF_DAY" }
  | { kind: "LEAVE"; leaveCode: RegularizationLeaveCode }
  | { kind: "WEEK_OFF" };

/** Parse the form's option value. Legacy callers send a bare status, so ON_LEAVE
 * without a leave type is refused (it would mark leave without deducting any). */
export function parseRegularizationOption(v: string): ParsedOption | null {
  if (v === "PRESENT" || v === "WFH" || v === "HALF_DAY") return { kind: "ATTENDANCE", status: v };
  if (v === "WEEK_OFF" || v === "WEEKEND") return { kind: "WEEK_OFF" };
  if (v.startsWith("LEAVE:")) {
    const code = v.slice(6);
    if ((REGULARIZATION_LEAVE_CODES as readonly string[]).includes(code))
      return { kind: "LEAVE", leaveCode: code as RegularizationLeaveCode };
  }
  return null;
}

/** "HH:MM" (24h) → minutes after midnight, or null when malformed. */
export function parseClock(hhmm: string | undefined | null): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** An IST wall-clock time on a calendar day ("2026-12-05", "09:30") → the real UTC instant. */
export function istWallToUtc(ymd: string, hhmm: string): Date | null {
  const mins = parseClock(hhmm);
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (mins == null || !d) return null;
  const ms = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), 0, mins) - IST_OFFSET_MIN * 60_000;
  return new Date(ms);
}

export interface DaySnapshot {
  checkInAt: Date | null;
  checkOutAt: Date | null;
  status: AttendanceStatus;
  workedMinutes: number;
}

export interface AppliedDay {
  checkInAt: Date | null;
  checkOutAt: Date | null;
  status: AttendanceStatus;
  workedMinutes: number;
}

/**
 * The day as it should read once an ATTENDANCE regularization is approved.
 *
 * - A time the employee supplied replaces that punch; a time they left blank
 *   keeps the original punch (the usual case is "forgot to check out").
 * - Worked minutes come from the resulting In→Out, not a flat 8 hours.
 * - Status follows the same rule as a live check-out: a PRESENT day under the
 *   half-day threshold becomes HALF_DAY; WFH is never downgraded. With no
 *   complete In/Out pair, the requested status stands with its nominal hours.
 */
export function applyAttendanceRegularization(args: {
  requestedStatus: "PRESENT" | "WFH" | "HALF_DAY";
  requestedCheckIn: Date | null;
  requestedCheckOut: Date | null;
  original: DaySnapshot | null;
}): AppliedDay {
  const checkInAt = args.requestedCheckIn ?? args.original?.checkInAt ?? null;
  const rawOut = args.requestedCheckOut ?? args.original?.checkOutAt ?? null;
  // An Out before the In (a requested In later than the original Out, or a shift
  // past midnight) is resolved here; an impossible pair drops the Out.
  const checkOutAt = resolveOvernight(checkInAt, rawOut);

  if (checkInAt && checkOutAt && checkOutAt > checkInAt) {
    const workedMinutes = Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60_000);
    let status: AttendanceStatus = args.requestedStatus;
    if (status === "PRESENT" && workedMinutes < HALF_DAY_MINUTES) status = "HALF_DAY";
    return { checkInAt, checkOutAt, status, workedMinutes };
  }
  return {
    checkInAt,
    checkOutAt,
    status: args.requestedStatus,
    workedMinutes: args.requestedStatus === "HALF_DAY" ? HALF_DAY_MINUTES : FULL_DAY_MINUTES,
  };
}

/** Out must be after In. An Out earlier than In is read as the next morning
 * (events run past midnight), as long as the shift stays under 20 hours. */
export function resolveOvernight(checkIn: Date | null, checkOut: Date | null): Date | null {
  if (!checkIn || !checkOut) return checkOut;
  if (checkOut > checkIn) return checkOut;
  const next = new Date(checkOut.getTime() + 24 * 60 * 60_000);
  return next.getTime() - checkIn.getTime() <= 20 * 60 * 60_000 ? next : null;
}

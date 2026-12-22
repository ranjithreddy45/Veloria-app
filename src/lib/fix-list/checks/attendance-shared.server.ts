// ============================================================
// Shared by the two attendance checks: who must decide each punch, by the
// attendance guard's who-decides rules (pickAttendanceDecider in ./rules.ts,
// mirroring mayDecideAttendance). Reads only.
// ============================================================

import "server-only";
import { attendanceApprovers, attendanceReviewers, hrHeadIds, managementIds } from "./people.server";
import { pickAttendanceDecider } from "./rules";

export interface PunchSubject {
  markedById: string | null;
  employee: { userId: string | null; reportingManager: { userId: string | null } | null };
}

/**
 * A function naming who must decide each punch. With `viaManager`, the
 * reporting manager decides when they can act on the review page (away
 * punches: "the manager approves the day", owner 22 Dec 2026).
 */
export async function punchDeciders(rows: readonly PunchSubject[], viaManager: boolean) {
  const [hrHeads, mgmt, approvers, reviewers] = await Promise.all([
    hrHeadIds(),
    managementIds(),
    attendanceApprovers(rows.map((r) => r.employee.userId)),
    viaManager ? attendanceReviewers(rows.map((r) => r.employee.reportingManager?.userId)) : Promise.resolve(new Set<string>()),
  ]);
  return (r: PunchSubject): string | null => {
    const mgr = r.employee.reportingManager?.userId ?? null;
    return pickAttendanceDecider({
      subjectUserId: r.employee.userId,
      markedById: r.markedById,
      subjectIsApprover: !!r.employee.userId && approvers.has(r.employee.userId),
      reviewingManagerId: viaManager && mgr && reviewers.has(mgr) ? mgr : null,
      hrHeadIds: hrHeads,
      managementIds: mgmt,
    });
  };
}

export const punchName = (e: { firstName: string; lastName: string | null }) => [e.firstName, e.lastName].filter(Boolean).join(" ").trim() || "Someone";

/** "22 Dec" for a UTC-midnight attendance date. */
export function attendanceDay(date: Date): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]}`;
}

// ============================================================
// Check: an away-from-office punch (AttendanceRecord.awayStatus = PENDING,
// attendance guard, PR #130) not approved or rejected within 1 day. Only
// punches still on the review list (flagged, not cleared) count: that is what
// reviewPunch needs to decide one, so anything else can't be acted on.
// Owner: the person who must decide it, by the guard's rules: never the person
// themselves or whoever entered the day; an HR/Management person's own goes to
// Management; otherwise their reporting manager if they can act on the review
// page (hr:write / hr:admin, as reviewPunch requires), else the HR Head, else
// Management. Nobody = skipped (skippedRecordIds) + warning. People who have
// left (employee deleted or EXITED) are left out.
// Since: when it started waiting (away check-in; the check-out for an office
// check-in, or for an away day already decided once that went away again at
// check-out) + 1 day.
// Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { attendanceDay, punchDeciders, punchName } from "./attendance-shared.server";
import { AWAY_DECIDE_DAYS, addDays, awayPendingSince } from "./rules";

const KEY = "attendance_away_unapproved" as const;

export const attendanceAwayUnapproved: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find(now) {
    const rows = await prisma.attendanceRecord.findMany({
      where: { awayStatus: "PENDING", flagged: true, flagClearedAt: null, employee: { deletedAt: null, status: { not: "EXITED" } } },
      select: {
        id: true,
        date: true,
        visitType: true,
        checkInAt: true,
        checkOutAt: true,
        awayDecidedAt: true,
        createdAt: true,
        markedById: true,
        employee: { select: { firstName: true, lastName: true, userId: true, reportingManager: { select: { userId: true } } } },
      },
    });
    const late = rows.flatMap((r) => {
      const since = addDays(awayPendingSince(r), AWAY_DECIDE_DAYS);
      return since <= now ? [{ ...r, since }] : [];
    });
    if (!late.length) return { candidates: [], skippedRecordIds: [] };
    const deciderOf = await punchDeciders(late, true);

    const out: FixCandidate[] = [];
    const skipped: string[] = [];
    for (const r of late) {
      const owner = deciderOf(r);
      if (!owner) {
        skipped.push(r.id);
        continue;
      }
      out.push({
        checkKey: KEY,
        recordType: "Attendance",
        recordId: r.id,
        ownerUserId: owner,
        label: `${punchName(r.employee)} · away from office on ${attendanceDay(r.date)}`,
        href: "/people/attendance/flagged",
        since: r.since,
      });
    }
    if (skipped.length) console.warn(`[fix-list] ${KEY}: ${skipped.length} punch(es) skipped, nobody can decide them (no HR Head or Management)`);
    return { candidates: out, skippedRecordIds: skipped };
  },
};

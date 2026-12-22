// ============================================================
// Check: an away-from-office punch (AttendanceRecord.awayStatus = PENDING,
// attendance guard, PR #130) not approved or rejected within 1 day.
// Owner: the person who must decide it, by the guard's rules: never the person
// themselves or whoever entered the day; an HR/Management person's own goes to
// Management; otherwise their reporting manager if they can act on the review
// page (hr:write / hr:admin, as reviewPunch requires), else the HR Head, else
// Management. Nobody = skipped + warning. People who have left (employee
// deleted or EXITED) are left out.
// Since: when it started waiting (away check-in, else the check-out) + 1 day.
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
      where: { awayStatus: "PENDING", employee: { deletedAt: null, status: { not: "EXITED" } } },
      select: {
        id: true,
        date: true,
        visitType: true,
        checkInAt: true,
        checkOutAt: true,
        createdAt: true,
        markedById: true,
        employee: { select: { firstName: true, lastName: true, userId: true, reportingManager: { select: { userId: true } } } },
      },
    });
    const late = rows.flatMap((r) => {
      const since = addDays(awayPendingSince(r), AWAY_DECIDE_DAYS);
      return since <= now ? [{ ...r, since }] : [];
    });
    if (!late.length) return [];
    const deciderOf = await punchDeciders(late, true);

    const out: FixCandidate[] = [];
    let skipped = 0;
    for (const r of late) {
      const owner = deciderOf(r);
      if (!owner) {
        skipped++;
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
    if (skipped) console.warn(`[fix-list] ${KEY}: ${skipped} punch(es) skipped, nobody can decide them (no HR Head or Management)`);
    return out;
  },
};

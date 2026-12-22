// ============================================================
// Check: a flagged punch (AttendanceRecord.flagged, not cleared) not reviewed
// within 2 days. Away punches still waiting for a decision are the
// attendance_away_unapproved check's, so they are left out here.
// Owner: the HR Head. For an HR/Management person's own punch (incl. the HR
// Head's), or a day the HR Head entered by hand: Management (then the CEO),
// never the person themselves; guard rules as in
// src/lib/hr/attendance-guard.ts. Nobody = skipped (skippedRecordIds) +
// warning. People who have left (employee deleted or EXITED) are left out.
// Since: when it was flagged + 2 days: check-in for a punch; for a day entered
// by hand, the latest ATTENDANCE_MANUAL_MARK log on the record, else its
// updatedAt.
// Reads only.
// ============================================================

import "server-only";
import { prisma } from "@/lib/prisma";
import { FIX_CHECK_LABELS } from "@/lib/fix-list/labels";
import type { FixCandidate, FixCheck } from "@/lib/fix-list/types";
import { attendanceDay, punchDeciders, punchName } from "./attendance-shared.server";
import { FLAG_REVIEW_DAYS, addDays, flagRaisedAt } from "./rules";

const KEY = "attendance_flag_unreviewed" as const;

export const attendanceFlagUnreviewed: FixCheck = {
  key: KEY,
  ...FIX_CHECK_LABELS[KEY],
  async find(now) {
    const rows = await prisma.attendanceRecord.findMany({
      where: {
        flagged: true,
        flagClearedAt: null,
        OR: [{ awayStatus: null }, { awayStatus: { not: "PENDING" } }],
        employee: { deletedAt: null, status: { not: "EXITED" } },
      },
      select: {
        id: true,
        date: true,
        checkInAt: true,
        createdAt: true,
        updatedAt: true,
        markedById: true,
        employee: { select: { firstName: true, lastName: true, userId: true, reportingManager: { select: { userId: true } } } },
      },
    });
    const manualIds = rows.filter((r) => r.markedById).map((r) => r.id);
    const marks = manualIds.length
      ? await prisma.activityLog.groupBy({
          by: ["entityId"],
          where: { action: "ATTENDANCE_MANUAL_MARK", entityType: "ATTENDANCE", entityId: { in: manualIds } },
          _max: { createdAt: true },
        })
      : [];
    const markAt = new Map(marks.map((m) => [m.entityId, m._max.createdAt]));
    const late = rows.flatMap((r) => {
      const since = addDays(flagRaisedAt({ ...r, manualMarkAt: markAt.get(r.id) }), FLAG_REVIEW_DAYS);
      return since <= now ? [{ ...r, since }] : [];
    });
    if (!late.length) return { candidates: [], skippedRecordIds: [] };
    const deciderOf = await punchDeciders(late, false);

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
        label: `${punchName(r.employee)} · flagged punch on ${attendanceDay(r.date)}`,
        href: "/people/attendance/flagged",
        since: r.since,
      });
    }
    if (skipped.length) console.warn(`[fix-list] ${KEY}: ${skipped.length} punch(es) skipped, nobody can review them (no HR Head or Management)`);
    return { candidates: out, skippedRecordIds: skipped };
  },
};

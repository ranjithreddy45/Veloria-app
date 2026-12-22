// ============================================================
// Check: a flagged punch (AttendanceRecord.flagged, not cleared) not reviewed
// within 2 days. Away punches still waiting for a decision are the
// attendance_away_unapproved check's, so they are left out here.
// Owner: the HR Head. For an HR/Management person's own punch (incl. the HR
// Head's), or a day the HR Head entered by hand: Management (then the CEO),
// never the person themselves; guard rules as in
// src/lib/hr/attendance-guard.ts. Nobody = skipped + warning. People who have
// left (employee deleted or EXITED) are left out.
// Since: when it was flagged (check-in, or saving a hand-entered day) + 2 days.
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
        markedById: true,
        employee: { select: { firstName: true, lastName: true, userId: true, reportingManager: { select: { userId: true } } } },
      },
    });
    const late = rows.flatMap((r) => {
      const since = addDays(flagRaisedAt(r), FLAG_REVIEW_DAYS);
      return since <= now ? [{ ...r, since }] : [];
    });
    if (!late.length) return [];
    const deciderOf = await punchDeciders(late, false);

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
        label: `${punchName(r.employee)} · flagged punch on ${attendanceDay(r.date)}`,
        href: "/people/attendance/flagged",
        since: r.since,
      });
    }
    if (skipped) console.warn(`[fix-list] ${KEY}: ${skipped} punch(es) skipped, nobody can review them (no HR Head or Management)`);
    return out;
  },
};

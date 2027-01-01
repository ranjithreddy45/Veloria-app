import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getLeaveApprovalQueue } from "@/actions/hr-leave.actions";
import { getRegularizationQueue } from "@/actions/hr-attendance.actions";
import { TeamRequestsBoard } from "./_components/team-requests-board";

export const metadata: Metadata = { title: "Team Requests" };

// ============================================================
// Leave and attendance-correction requests routed to THIS user as the
// employee's reporting manager. Lives under /me (not /people) so a sales, ops
// or BD head without hr:read can still approve their own team — /people/* is
// hr:read-gated in middleware. Both queues are called with routedToMe, so even
// an HR approver sees only what is waiting on them here; the all-pending HR
// views stay at /people/leave/approvals and /people/attendance/regularizations.
// ============================================================

export default async function TeamRequestsPage() {
  if (!FEATURES.hr || (!FEATURES.hrLeave && !FEATURES.hrAttendance)) notFound();
  const session = await auth();
  if (!session?.user?.id) notFound();
  // Employee profile links point into /people, which only hr:read can open.
  const linkEmployee = hasPermission(session.user.role ?? "", "hr:read");

  const [leave, regn] = await Promise.all([
    FEATURES.hrLeave ? getLeaveApprovalQueue({ routedToMe: true }) : Promise.resolve({ rows: [] }),
    FEATURES.hrAttendance ? getRegularizationQueue({ routedToMe: true }) : Promise.resolve({ rows: [] }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team Requests"
        description="Review leave requests and attendance corrections for your team. Approve or reject each one; balances and attendance update by themselves."
      />
      <TeamRequestsBoard
        leave={leave.rows as never}
        regn={regn.rows as never}
        showLeave={FEATURES.hrLeave}
        showAttendance={FEATURES.hrAttendance}
        linkEmployee={linkEmployee}
      />
    </div>
  );
}

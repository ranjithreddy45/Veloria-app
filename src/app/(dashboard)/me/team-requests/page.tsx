import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Users } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getLeaveApprovalQueue } from "@/actions/hr-leave.actions";
import { getRegularizationQueue } from "@/actions/hr-attendance.actions";
import { ApprovalQueue } from "@/app/(dashboard)/people/leave/approvals/_components/approval-queue";
import { RegnQueue } from "@/app/(dashboard)/people/attendance/regularizations/_components/regn-queue";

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
        icon={Users}
        accent="emerald"
        eyebrow="My space"
        title="Team requests"
        description="Leave and attendance corrections from people who report to you. Approve or reject each one — balances and attendance update automatically."
      />

      {FEATURES.hrLeave && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">
            Leave requests{leave.rows.length > 0 ? ` (${leave.rows.length})` : ""}
          </h2>
          <ApprovalQueue rows={leave.rows as never} linkEmployee={linkEmployee} />
        </section>
      )}

      {FEATURES.hrAttendance && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">
            Attendance corrections{regn.rows.length > 0 ? ` (${regn.rows.length})` : ""}
          </h2>
          <RegnQueue rows={regn.rows as never} linkEmployee={linkEmployee} />
        </section>
      )}
    </div>
  );
}

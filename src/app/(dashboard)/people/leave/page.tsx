import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, CalendarCheck2, CalendarOff, UserRoundX } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getMyLeaveDashboard, getLeaveTypes, getHolidays } from "@/actions/hr-leave.actions";
import { LeaveHome } from "./_components/leave-home";
import { LeaveSetup } from "./_components/leave-setup";
import { LeaveAdminMenu } from "./_components/leave-admin-menu";
import { LeaveApplyButton } from "./_components/leave-apply-button";
import { EmptyState } from "@/components/ui/empty-state";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Leave" };

export default async function LeavePage() {
  if (!FEATURES.hr || !FEATURES.hrLeave) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  const canApprove = hasPermission(role, "hr:approve");
  const canAdmin = hasPermission(role, "hr:admin");

  const [dashboard, types, holidays] = await Promise.all([
    getMyLeaveDashboard(),
    getLeaveTypes(true),
    getHolidays(),
  ]);
  const needsSetup = types.length === 0;
  // The same test that shows LeaveHome below (it holds the apply dialog).
  const canApply = !needsSetup && !!dashboard && dashboard.linked !== false;

  // Upcoming holidays only (today onwards), serialized for the client.
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const upcomingHolidays = holidays
    .filter((h) => new Date(h.date) >= startToday)
    .slice(0, 6)
    .map((h) => ({ id: h.id, name: h.name, date: new Date(h.date).toISOString() }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave"
        description="Apply for time off, track your balances and see where each request stands."
      >
        <Link href="/people/leave/calendar" className={LOOK_BUTTON}><CalendarDays className="size-4 text-blue-600" aria-hidden /> Team calendar</Link>
        {canApprove && (
          <Link href="/people/leave/approvals" className={LOOK_BUTTON}><CalendarCheck2 className="size-4 text-emerald-600" aria-hidden /> Approvals</Link>
        )}
        {/* Balances, Leave types and Holidays: the HR set-up pages. */}
        {canAdmin && <LeaveAdminMenu />}
        {/* The main action, only when the person has balances to apply against. */}
        {canApply && <LeaveApplyButton />}
      </PageHeader>

      {needsSetup ? (
        canAdmin ? <LeaveSetup /> : (
          <div className={LOOK_CARD}>
            <EmptyState icon={<CalendarOff />} title="Leave hasn’t been set up yet" description="Ask an HR Manager to set up the leave types." />
          </div>
        )
      ) : !dashboard ? (
        <div className={LOOK_CARD}>
          <EmptyState icon={<UserRoundX />} title="Please sign in" description="Sign in again to see your leave." />
        </div>
      ) : dashboard.linked === false ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<UserRoundX />}
            title="Your login is not linked to an employee record"
            description={`There’s no leave balance to show until HR links your account.${canApprove ? " You can still review team requests from Approvals." : ""}`}
          />
        </div>
      ) : (
        <LeaveHome
          balances={dashboard.balances as never}
          requests={dashboard.requests as never}
          types={types as never}
          holidays={upcomingHolidays}
          applyInHeading
          filterRequests
        />
      )}
    </div>
  );
}

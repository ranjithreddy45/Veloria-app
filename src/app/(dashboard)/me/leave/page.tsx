import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarCheck, LogIn, UserX } from "lucide-react";
import { auth } from "@/../auth";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
import { getMyLeaveDashboard, getLeaveTypes, getHolidays } from "@/actions/hr-leave.actions";
import { LeaveHome } from "@/app/(dashboard)/people/leave/_components/leave-home";
import { LeaveApplyButton } from "@/app/(dashboard)/people/leave/_components/leave-apply-button";

export const metadata: Metadata = { title: "My leave" };

// ============================================================
// Employee self-service — "My Leave".
// ------------------------------------------------------------
// Outside the hr:read-gated /people tree so an ordinary employee can reach their
// own balances and requests. Self-scoped: getMyLeaveDashboard() resolves the
// signed-in user → their Employee row. Admin surfaces (approvals, holidays,
// team calendar) stay under /people with their own permission guards.
// ============================================================

export default async function MyLeavePage() {
  if (!FEATURES.hr || !FEATURES.hrLeave) notFound();
  const session = await auth();
  if (!session?.user?.id) notFound();

  const [dashboard, types, holidays] = await Promise.all([
    getMyLeaveDashboard(),
    getLeaveTypes(true),
    getHolidays(),
  ]);

  // Upcoming holidays only (today onwards), serialized for the client.
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const upcomingHolidays = holidays
    .filter((h) => new Date(h.date) >= startToday)
    .slice(0, 6)
    .map((h) => ({ id: h.id, name: h.name, date: new Date(h.date).toISOString() }));

  // The same test that shows LeaveHome below (it holds the apply dialog).
  const canApply = types.length > 0 && !!dashboard && dashboard.linked !== false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Leave"
        description="Check your balances and ask for time off. Weekends and holidays are left out of the count for you."
        // The page's one main action, only when there are balances to apply against.
        actions={canApply ? <LeaveApplyButton /> : undefined}
      />

      {types.length === 0 ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<CalendarCheck className="size-5" />}
            title="Leave isn’t set up yet"
            description="Leave types, balances and approval rules haven’t been configured. Ask an HR Manager to set them up."
          />
        </div>
      ) : !dashboard ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<LogIn className="size-5" />}
            title="Please sign in"
            description="Your balances are private to you, so we need an active session before they can be shown."
          />
        </div>
      ) : dashboard.linked === false ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<UserX className="size-5" />}
            title="No employee profile linked"
            description="Your login isn’t connected to an employee record yet, so there’s no leave balance to show. Ask HR to link your profile."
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

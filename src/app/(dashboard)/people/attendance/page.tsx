import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardCheck, MapPin, ShieldAlert, UserRoundX } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { LOOK_BUTTON, LOOK_CARD } from "@/lib/ui/workspace-look";
import { getMyAttendance, getAttendanceEmployees } from "@/actions/hr-attendance.actions";
import { AttendanceHome } from "./_components/attendance-home";

export const metadata: Metadata = { title: "Attendance" };

export default async function AttendancePage() {
  if (!FEATURES.hr || !FEATURES.hrAttendance) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  const canApprove = hasPermission(role, "hr:approve");
  const canReadHr = hasPermission(role, "hr:read");
  const canAdmin = hasPermission(role, "hr:admin");
  const canMarkManually = hasPermission(role, "hr:write") || canAdmin;

  const [data, employees] = await Promise.all([
    getMyAttendance(),
    canMarkManually ? getAttendanceEmployees() : Promise.resolve([]),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        description="Check in and out, track your hours and ask for corrections."
      >
        {canReadHr && (
          <Link href="/people/attendance/flagged" className={LOOK_BUTTON}>
            <ShieldAlert className="size-4 text-amber-600" aria-hidden /> Flagged
          </Link>
        )}
        {canApprove && (
          <Link href="/people/attendance/regularizations" className={LOOK_BUTTON}>
            <ClipboardCheck className="size-4 text-indigo-500" aria-hidden /> Regularizations
          </Link>
        )}
        {canAdmin && (
          <Link href="/people/attendance/sites" className={LOOK_BUTTON}>
            <MapPin className="size-4 text-emerald-600" aria-hidden /> Sites
          </Link>
        )}
      </PageHeader>

      {!data ? (
        <div className={LOOK_CARD}>
          <EmptyState icon={<UserRoundX />} title="Please sign in" description="Sign in again to see your attendance." />
        </div>
      ) : data.linked === false ? (
        <div className={LOOK_CARD}>
          <EmptyState
            icon={<UserRoundX />}
            title="Your login is not linked to an employee record"
            description={`Attendance can’t be tracked until HR links your account.${canApprove ? " You can still review regularizations." : ""}`}
          />
        </div>
      ) : (
        <AttendanceHome today={data.today as never} records={data.records as never} stats={data.stats} canMarkManually={canMarkManually} employees={employees} regularizations={data.regularizations} wide />
      )}
    </div>
  );
}

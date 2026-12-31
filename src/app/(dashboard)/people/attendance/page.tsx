import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardCheck, MapPin, ShieldAlert } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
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
        description="Check in and out, track your hours, and ask for corrections. Office and multi-site rules are applied for you."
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
        <div className="rounded-[17px] border border-dashed border-border bg-card/40 p-10 text-center text-body text-muted-foreground">Please sign in.</div>
      ) : data.linked === false ? (
        <div className="rounded-[17px] border border-dashed border-border bg-card/40 p-10 text-center text-body text-muted-foreground">
          Your account isn’t linked to an employee record yet, so attendance can’t be tracked.
          {canApprove && " You can still review regularizations."}
        </div>
      ) : (
        <AttendanceHome today={data.today as never} records={data.records as never} stats={data.stats} canMarkManually={canMarkManually} employees={employees} regularizations={data.regularizations} />
      )}
    </div>
  );
}

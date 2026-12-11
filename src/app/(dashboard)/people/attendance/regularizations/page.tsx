import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getRegularizationQueue, getRecentApprovedRegularizations } from "@/actions/hr-attendance.actions";
import { RegnQueue, ApprovedRegnList } from "./_components/regn-queue";

export const metadata: Metadata = { title: "Regularizations" };

export default async function RegularizationsPage() {
  if (!FEATURES.hr || !FEATURES.hrAttendance) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:read")) redirect("/people");
  const canApprove = hasPermission(session?.user?.role ?? "", "hr:approve");

  const [{ rows }, approved] = await Promise.all([
    getRegularizationQueue(),
    canApprove ? getRecentApprovedRegularizations() : Promise.resolve({ rows: [] }),
  ]);

  return (
    <div className="space-y-6">
      <Link href="/people/attendance" className="inline-flex items-center gap-1.5 text-body text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Back to attendance
      </Link>
      <PageHeader
        title="Attendance regularizations"
        description="Corrections, leave and week-offs requested by your team. Approving applies the corrected times to that day; undoing puts the original punches back."
      />
      <RegnQueue rows={rows as never} />
      {canApprove && (
        <section className="space-y-3">
          <h2 className="text-body font-semibold">Recently approved (45 days)</h2>
          <ApprovedRegnList rows={approved.rows as never} />
        </section>
      )}
    </div>
  );
}

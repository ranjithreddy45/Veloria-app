import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { listPolicies } from "@/actions/hr-attendance-policy.actions";
import { AddPolicyButton, PolicyAdmin } from "./_components/policy-admin";
import { LookBanner } from "../../_components/look-banner";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Attendance Policies" };

export default async function AttendancePolicyPage() {
  if (!FEATURES.hr) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:admin")) redirect("/people");

  const policies = await listPolicies();
  const active = policies.filter((p) => p.active).length;
  const defaultName = policies.find((p) => p.isDefault)?.name;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Policy"
        description="Set grace minutes, half-day thresholds and weekly days off. One policy is the organisation default."
      >
        <Link href="/people/attendance" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> Back to attendance
        </Link>
        <AddPolicyButton />
      </PageHeader>
      {policies.length > 0 && (
        <LookBanner
          title={`${active} active${defaultName ? ` · default: ${defaultName}` : ""}`}
          href="/people/attendance"
          linkLabel="Attendance"
        >
          Grace period, half-day and full-day hours, late marks, weekly offs and overtime for each policy.
        </LookBanner>
      )}
      <PolicyAdmin policies={policies} />
    </div>
  );
}

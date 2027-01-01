import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getReimbursementApproverConfig } from "@/actions/hr-reimbursement.actions";
import { ApproverConfigForm } from "./_components/approver-config-form";
import { LookBanner } from "../../../_components/look-banner";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Reimbursement approvers" };

export default async function ReimbursementApproversPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:admin")) redirect("/people/payroll/reimbursements");

  const cfg = await getReimbursementApproverConfig();
  if (!cfg.success) redirect("/people/payroll/reimbursements");
  const routeCount = cfg.data.routes.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reimbursement Approvers"
        description="Set an approver sequence for each person or team, and a monthly fuel cap for a person."
      >
        <Link href="/people/payroll/reimbursements" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden /> Reimbursement claims
        </Link>
      </PageHeader>
      <LookBanner
        title={routeCount === 0 ? "Everyone is on the default route" : `${routeCount} ${routeCount === 1 ? "route" : "routes"} set for a person or a team`}
        href="/people/payroll/reimbursements"
        linkLabel="Reimbursements"
      >
        A claim follows the person&apos;s own route if there is one, then their manager&apos;s team route, then the
        default route: one step at a time, never skipped, and only then to payment. Nobody approves their own claim.
        Approvers are told when a claim reaches them, and the employee is told at every step.
      </LookBanner>
      {/* A form reads best in one narrow column; the title and the line above span the page like every other page. */}
      <div className="max-w-3xl">
        <ApproverConfigForm config={cfg.data} />
      </div>
    </div>
  );
}

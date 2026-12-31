import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Receipt, Clock, CheckCircle2, BadgeIndianRupee, UserCheck } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { listReimbursements, reimbursementStats } from "@/actions/hr-reimbursement.actions";
import { ReimbursementsTable } from "./_components/reimbursements-table";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Reimbursement approvals" };

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

export default async function ReimbursementsPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "hr:payroll")) redirect("/people");

  const [rows, stats] = await Promise.all([listReimbursements(), reimbursementStats()]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reimbursement approvals"
        description="Every expense claim and where it stands. A claim goes to the first approver, then the second approver for the employee's department, then to Finance for payment. Each step is recorded with name and time."
        icon={Receipt}
        accent="emerald"
      >
        <Link href="/people/payroll/reimbursements/approvers" className={LOOK_BUTTON}>
          <UserCheck className="size-4 text-emerald-600" aria-hidden /> Approvers
        </Link>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile
          label="Pending review"
          value={stats.pending}
          accent="amber"
          icon={<Clock />}
          sub="Awaiting 1st or 2nd approval"
        />
        <StatTile
          label="Approved, awaiting pay"
          value={stats.approved}
          accent="indigo"
          icon={<CheckCircle2 />}
          sub="With Finance for payment"
        />
        <StatTile
          label="Pending amount"
          value={inr(stats.pendingAmount)}
          accent="emerald"
          icon={<BadgeIndianRupee />}
          sub="Across pending claims"
        />
      </div>

      <ReimbursementsTable rows={rows} />

      <p className="text-detail text-muted-foreground">
        Approvals here are only available to the configured approver for that step (and Super Admins).
        Finance schedules approved claims on a pay run or records a direct payment under Accounting → Reimbursements.
      </p>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Settings2 } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { listPayrollRunPeriods, getStatutoryRegister } from "@/actions/hr-statutory-reports.actions";
import { RegistersView } from "./_components/registers-view";
import { FilingExportsCard } from "./_components/filing-exports-card";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Statutory Registers" };

export default async function RegistersPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:payroll")) redirect("/people");

  const periods = await listPayrollRunPeriods();
  // Default to the most recent period, if any.
  const first = periods[0];
  const initial = first
    ? await getStatutoryRegister({ fy: first.fy, month: first.month })
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Statutory Registers"
        description="Review monthly contributions and prepare statutory filing totals: PF, ESI, PT and TDS for each employee."
      >
        <Link href="/people/payroll/statutory-config" className={LOOK_BUTTON}>
          <Settings2 className="size-4" aria-hidden /> Configuration
        </Link>
      </PageHeader>
      <RegistersView periods={periods as never} initial={initial as never} />
      <FilingExportsCard periods={periods} />
    </div>
  );
}

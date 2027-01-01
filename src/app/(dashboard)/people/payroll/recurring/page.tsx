import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TrendingUp, TrendingDown } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { listRecurring, listRecurringEmployees } from "@/actions/hr-recurring.actions";
import { NewRecurringButton } from "./_components/new-recurring-button";
import { RecurringTable } from "./_components/recurring-table";

export const metadata: Metadata = { title: "Recurring pay" };

export default async function RecurringPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "hr:payroll")) redirect("/people");

  const [rows, employees] = await Promise.all([
    listRecurring(),
    listRecurringEmployees(),
  ]);

  const activeEarnings = rows.filter((r) => r.active && r.kind === "EARNING").length;
  const activeDeductions = rows.filter((r) => r.active && r.kind === "DEDUCTION").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recurring Pay"
        description="Maintain earnings or deductions that repeat every pay period."
      >
        <NewRecurringButton employees={employees} />
      </PageHeader>

      <MetricStrip>
        <StatTile
          label="Active earnings"
          value={activeEarnings}
          accent="emerald"
          icon={<TrendingUp />}
          sub="Added to salary each run"
        />
        <StatTile
          label="Active deductions"
          value={activeDeductions}
          accent="rose"
          icon={<TrendingDown />}
          sub="Subtracted from salary each run"
        />
        <StatTile label="Paused" value={rows.filter((r) => !r.active).length} sub="Not applied until activated" />
      </MetricStrip>

      <RecurringTable rows={rows} />
    </div>
  );
}

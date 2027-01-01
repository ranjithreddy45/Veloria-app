import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { HandCoins, Users, BadgeIndianRupee } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { listAdvances, listAdvanceEmployees } from "@/actions/hr-advance.actions";
import { NewAdvanceButton } from "./_components/new-advance-button";
import { AdvancesTable } from "./_components/advances-table";

export const metadata: Metadata = { title: "Salary advances" };

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

export default async function AdvancesPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "hr:payroll")) redirect("/people");

  const [advances, employees] = await Promise.all([
    listAdvances(),
    listAdvanceEmployees(),
  ]);

  const activeAdvances = advances.filter((a) => a.status === "ACTIVE");
  const totalOutstanding = activeAdvances.reduce((s, a) => s + a.outstanding, 0);
  const recoveredToDate = advances.reduce((s, a) => s + a.recovered, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Salary Advances"
        description="Set up a salary advance and its monthly recovery instalments."
      >
        <NewAdvanceButton employees={employees} />
      </PageHeader>

      <MetricStrip>
        <StatTile
          label="Total outstanding"
          value={inr(totalOutstanding)}
          accent="emerald"
          icon={<HandCoins />}
          sub="Across active advances"
        />
        <StatTile
          label="Active advances"
          value={activeAdvances.length}
          accent="indigo"
          icon={<Users />}
          sub="Currently being recovered"
        />
        <StatTile
          label="Recovered to date"
          value={inr(recoveredToDate)}
          accent="teal"
          icon={<BadgeIndianRupee />}
          sub="All advances, all runs"
        />
      </MetricStrip>

      <AdvancesTable rows={advances} />
    </div>
  );
}

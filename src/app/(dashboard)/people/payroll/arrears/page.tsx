import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Clock, BadgeIndianRupee, CheckCircle2 } from "lucide-react";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { istWallClock } from "@/lib/india-time";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { LookBanner } from "../../_components/look-banner";
import { listArrears, listArrearEmployees } from "@/actions/hr-arrear.actions";
import { NewArrearButton } from "./_components/new-arrear-button";
import { ArrearsTable } from "./_components/arrears-table";

export const metadata: Metadata = { title: "Salary arrears" };

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);

/** Current Indian financial year label (FY starts April), e.g. "2026-27". */
function currentFy(): string {
  const now = istWallClock(new Date());
  const y = now.getFullYear();
  const start = now.getMonth() + 1 >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export default async function ArrearsPage() {
  if (!FEATURES.hr || !FEATURES.hrPayroll) notFound();
  const session = await auth();
  const role = session?.user?.role ?? "";
  if (!hasPermission(role, "hr:payroll")) redirect("/people");

  const [arrears, employees] = await Promise.all([
    listArrears(),
    listArrearEmployees(),
  ]);

  const thisFy = currentFy();
  const pending = arrears.filter((a) => a.status === "PENDING");
  const paidThisFy = arrears.filter((a) => a.status === "PAID" && a.payFy === thisFy);
  const pendingTotal = pending.reduce((s, a) => s + a.amount, 0);
  const paidTotal = paidThisFy.reduce((s, a) => s + a.amount, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Arrears"
        description="Add a one-off amount owed to an employee to a chosen monthly payroll."
      >
        <NewArrearButton employees={employees} />
      </PageHeader>

      <MetricStrip>
        <StatTile
          label="Pending arrears"
          value={pending.length}
          accent="amber"
          icon={<Clock />}
          sub="Awaiting a payroll run"
        />
        <StatTile
          label="Pending amount"
          value={inr(pendingTotal)}
          accent="rose"
          icon={<BadgeIndianRupee />}
          sub="Total owed, not yet paid"
        />
        <StatTile
          label="Paid arrears"
          value={paidThisFy.length}
          accent="emerald"
          icon={<CheckCircle2 />}
          sub={`Paid this FY ${thisFy}`}
        />
        <StatTile
          label="Paid amount"
          value={inr(paidTotal)}
          accent="teal"
          icon={<BadgeIndianRupee />}
          sub={`Through runs, FY ${thisFy}`}
        />
      </MetricStrip>

      <LookBanner tone="amber" icon={<Clock />} title="A pending arrear is paid with the next payroll for its pay month">
        The run applies its statutory deductions when it pays the arrear. Once paid, the arrear is locked and can
        no longer be edited or cancelled here.
      </LookBanner>

      <ArrearsTable rows={arrears} employees={employees} />
    </div>
  );
}

import { redirect } from "next/navigation";
import Link from "next/link";
import { FileDownIcon } from "lucide-react";
import { auth } from "@/../auth";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";
import { formatINR } from "@/lib/utils";
import { hasPermission } from "@/lib/permissions";
import { getProfitAndLoss, getBalanceSheet, getTrialBalance, getFinFiscalYears } from "@/actions/finance.actions";
import { FinanceReports } from "../_components/finance-reports";
import { InvestorPackButton } from "../_components/investor-pack-button";
import { HEAD_BUTTONS } from "../_lib/look";

export const metadata = { title: "Finance Reports · Veloria Grand" };

export default async function FinanceReportsPage({ searchParams }: { searchParams: Promise<{ fy?: string }> }) {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!role || !hasPermission(role, "finance:read")) redirect("/dashboard");

  const { fy: fyParam } = await searchParams;
  const fiscalYears = await getFinFiscalYears();
  const fy = fyParam && fiscalYears.includes(fyParam) ? fyParam : (fiscalYears[0] ?? "");

  const [pl, bs, tb] = await Promise.all([
    getProfitAndLoss(fy || undefined),
    getBalanceSheet(),
    getTrialBalance(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        eyebrow={fy ? <span className="numeric">FY {fy}</span> : undefined}
        title="Reports"
        description="Review revenue, balances and the trial balance, worked out live from the posted ledger."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/finance/reports/tally"><FileDownIcon className="size-4" />Tally export</Link>
            </Button>
            <InvestorPackButton fy={fy} />
          </>
        }
      />

      {/* The year in one line (the owner's design): the same three totals the
          P&L tab ends on. */}
      <MetricStrip>
        <StatTile label="Revenue" value={<span className="numeric">{formatINR(pl.totalIncome)}</span>} sub="Recognized income" />
        <StatTile label="Expenses" value={<span className="numeric">{formatINR(pl.totalExpense)}</span>} sub="Posted costs" />
        <StatTile
          label={pl.netProfit >= 0 ? "Net profit" : "Net loss"}
          value={<span className="numeric">{formatINR(pl.netProfit)}</span>}
          sub={fy ? `FY ${fy}` : "Income less expenses"}
        />
      </MetricStrip>
      <FinanceReports fy={fy} fiscalYears={fiscalYears} pl={pl} bs={bs} tb={tb} />
    </div>
  );
}

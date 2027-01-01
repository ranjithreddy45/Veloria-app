import { redirect } from "next/navigation";
import { CalendarRange, Download } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { sessionAllows } from "@/lib/permission-claims";
import { getMonthlyTransactions } from "@/actions/finance-monthly.actions";
import { resolveMonthKey } from "./_lib/monthly";
import { MonthlyWorkspace } from "./_components/monthly-workspace";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata = { title: "Monthly Transactions · Veloria Grand" };

export default async function MonthlyTransactionsPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const session = await auth();
  if (!session?.user || !sessionAllows(session, "finance:read")) redirect("/dashboard");

  const { m } = await searchParams;
  const monthKey = resolveMonthKey(m, new Date());
  const res = await getMonthlyTransactions(monthKey);

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        title="Monthly transactions"
        description="Bank statements, every vendor payment and the money that came in, one India month at a time."
        actions={
          res.success ? (
            <Button asChild variant="outline" size="sm">
              <a href={`/api/finance/monthly?m=${res.data.monthKey}`} download>
                <Download className="size-4" /> Export month (CSV)
              </a>
            </Button>
          ) : undefined
        }
      />
      {res.success ? (
        <MonthlyWorkspace data={res.data} />
      ) : (
        <EmptyState icon={<CalendarRange className="size-5" />} title="Couldn't load this month" description={res.error} />
      )}
    </div>
  );
}

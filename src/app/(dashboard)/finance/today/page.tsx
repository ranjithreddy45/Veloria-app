import { redirect } from "next/navigation";
import Link from "next/link";
import { Clock, Wallet } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { runFinanceOpsTick } from "@/lib/finance-ops/server/chase-runner";
import { todayView } from "@/lib/finance-ops/server/today";
import { FinanceToday } from "./_components/finance-today";

export const metadata = { title: "Finance today · Veloria Grand" };
export const dynamic = "force-dynamic";

// Screen 1 (docs/finance-ops/screens/1-finance-today.html): money to collect
// for the next 7 days, "Act now" with the most urgent on top, what is due next.
// Finance and the MD only (spec §7 access).
export default async function FinanceTodayPage() {
  const actor = await getFinActor();
  if (!actor) redirect("/sign-in");
  if (!(await financeOpsOn())) {
    return <EmptyState icon={<Wallet className="size-5" />} title="Finance controls are off" description="Turn on Finance controls in HR-ops settings to use this page." />;
  }
  if (!actor.isFinance && !actor.isMd) {
    return <EmptyState icon={<Wallet className="size-5" />} title="Finance and the MD only" description="This page shows money owed and the bank. Ask Finance if you need something here." />;
  }
  const now = new Date();
  // Bring the list up to date before showing it (the cron does the same every 5 minutes; keyed, so harmless twice).
  try {
    await runFinanceOpsTick(now);
  } catch (e) {
    console.error("[FINANCE_TODAY] refresh", e);
  }
  const data = await todayView(now);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Finance today"
        description="Handle exceptions that need the MD, then today's urgent items and upcoming dues."
        actions={
          <Button asChild>
            <Link href="/finance/daily-close">
              <Clock aria-hidden />
              Daily close · 18:30
            </Link>
          </Button>
        }
      />
      <FinanceToday data={data} isMd={actor.isMd} isFinance={actor.isFinance} meId={actor.userId} />
    </div>
  );
}

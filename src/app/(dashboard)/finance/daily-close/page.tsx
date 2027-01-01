import { redirect } from "next/navigation";
import Link from "next/link";
import { Landmark } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { autoMatchReceipts, closeView } from "@/lib/finance-ops/server/close";
import { ensureFinanceOpsGuards } from "@/lib/finance-ops/db-guards";
import { prisma } from "@/lib/prisma";
import { DailyClose } from "./_components/daily-close";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export const metadata = { title: "Daily close · Veloria Grand" };
export const dynamic = "force-dynamic";

// Screen 2 (docs/finance-ops/screens/2-daily-close.html): receipts are matched
// automatically; Finance explains only what did not match, then closes the day.
export default async function DailyClosePage() {
  const actor = await getFinActor();
  if (!actor) redirect("/sign-in");
  if (!(await financeOpsOn())) {
    return <EmptyState icon={<Landmark className="size-5" />} title="Finance controls are off" description="Turn on Finance controls in HR-ops settings to use the daily close." />;
  }
  if (!actor.isFinance && !actor.isMd) {
    return <EmptyState icon={<Landmark className="size-5" />} title="Finance and the MD only" description="The daily close shows the bank. Ask Finance if you need something here." />;
  }
  const now = new Date();
  await ensureFinanceOpsGuards(prisma);
  try {
    await autoMatchReceipts(now);
  } catch (e) {
    console.error("[DAILY_CLOSE] match", e);
  }
  const [data, people] = await Promise.all([
    closeView(now),
    prisma.user.findMany({ where: { isActive: true, role: { notIn: ["CLIENT", "VENUE_OWNER", "VENDOR"] }, id: { not: actor.userId } }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 500 }),
  ]);
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        title="Daily close"
        description="Send by 18:30. Takes about 5 minutes."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/finance/today">Today</Link>
          </Button>
        }
      />
      <DailyClose data={data} canClose={actor.isFinance} people={people.map((p) => ({ id: p.id, name: p.name ?? "Someone" }))} />
    </div>
  );
}

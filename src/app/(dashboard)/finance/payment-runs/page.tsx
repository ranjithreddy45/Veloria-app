import { redirect } from "next/navigation";
import { Wallet } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { prepareScreen } from "@/lib/finance-ops/server/views";
import { PaymentRuns } from "./_components/payment-runs";

export const metadata = { title: "Payment runs · Veloria Grand" };
export const dynamic = "force-dynamic";

export default async function PaymentRunsPage() {
  const actor = await getFinActor();
  if (!actor) redirect("/sign-in");
  if (!(await financeOpsOn())) {
    return <EmptyState icon={<Wallet className="size-5" />} title="Finance controls are off" description="Turn on Finance controls in HR-ops settings to use payment runs." />;
  }
  if (!actor.isFinance && !actor.isMd && !actor.isEventOps) {
    return <EmptyState icon={<Wallet className="size-5" />} title="Not for your role" description="Payment runs are for Finance, Event Operations and the MD." />;
  }
  const data = await prepareScreen();
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance · Payments"
        title="Payment runs"
        description="Payments go out on Mondays and Thursdays. Finance prepares the run, Event Operations confirms the work, and the MD approves."
      />
      <PaymentRuns data={data} me={{ id: actor.userId, isMd: actor.isMd, isFinance: actor.isFinance, isEventOps: actor.isEventOps }} />
    </div>
  );
}

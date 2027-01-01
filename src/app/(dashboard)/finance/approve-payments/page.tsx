import { redirect } from "next/navigation";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { financeOpsOn, getFinActor } from "@/lib/finance-ops/server/actor";
import { approveScreen } from "@/lib/finance-ops/server/views";
import { ApprovePayments } from "./_components/approve-payments";

export const metadata = { title: "Approve payments · Veloria Grand" };
export const dynamic = "force-dynamic";

// Screen 3 (docs/finance-ops/screens/3-approve-payments.html): the MD ticks
// the payments that passed every check and approves them together.
export default async function ApprovePaymentsPage() {
  const actor = await getFinActor();
  if (!actor) redirect("/sign-in");
  if (!(await financeOpsOn())) {
    return <EmptyState icon={<ShieldCheck className="size-5" />} title="Finance controls are off" description="Turn on Finance controls in HR-ops settings to use payment runs." />;
  }
  if (!actor.isMd) {
    return <EmptyState icon={<ShieldCheck className="size-5" />} title="Only the MD approves payments" description="Finance prepares the run; the MD approves it here." />;
  }
  const data = await approveScreen();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Approve payments"
        description="Check work confirmation, account verification and independent sign-off."
        actions={
          <Button variant="outline" asChild>
            <Link href="/finance/payment-runs">All runs</Link>
          </Button>
        }
      />
      <ApprovePayments data={data} />
    </div>
  );
}

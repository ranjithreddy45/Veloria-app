import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getHrOpsAdmin } from "@/actions/hr-ops-admin.actions";
import { getHrOpsRules } from "@/actions/hr-ops-followup.actions";
import { FollowupSettings } from "./_components/followup-settings";
import { HrOpsSettings } from "./_components/hr-ops-settings";

export const metadata: Metadata = { title: "HR settings" };

// Who holds which HR-ops role, which modules are on, task categories and work
// calendars. Management only (an unscoped CEO/Management grant), or a CRM
// Super Admin to make the first grants. Every change is audited.
export default async function HrOpsSettingsPage() {
  const [res, followup] = await Promise.all([getHrOpsAdmin(), getHrOpsRules()]);
  const back = (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href="/hr-ops/tasks"><ArrowLeft className="size-4" /> Tasks</Link>
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="HR settings" description="Who holds which HR role, which parts are switched on, task categories and working calendars. Every change is recorded." actions={back} />
      {res.success ? <HrOpsSettings data={res.data} /> : <EmptyState tone="warning" title="Settings are for Management" description={res.error} />}
      {res.success && followup.success && <FollowupSettings data={followup.data} />}
    </div>
  );
}

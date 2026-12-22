import type { Metadata } from "next";
import { UserRound } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getIndividualView } from "@/actions/hr-ops-dashboard.actions";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { IndividualBody } from "../../_components/individual-body";

export const metadata: Metadata = { title: "HR view" };

// Spec 10.4: one person's view, for themselves, their manager, or an HR read role (checked on the server).
export default async function PersonHrViewPage({ params, searchParams }: { params: Promise<{ employeeId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="HR view" />
        <EmptyState icon={<UserRound className="size-6" />} title="Team numbers are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const { employeeId } = await params;
  const [res, session] = await Promise.all([getIndividualView(employeeId, await searchParams), auth()]);
  return (
    <div className="space-y-6">
      <PageHeader title={res.success ? (res.data.view.subject.label ?? "HR view") : "HR view"} description={res.success ? res.data.filter.range.label : undefined} />
      {res.success ? <IndividualBody view={res.data.view} filter={res.data.filter} crm={crmAccessFrom(session)} /> : <EmptyState tone="warning" title="Not available" description={res.error} />}
    </div>
  );
}

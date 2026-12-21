import type { Metadata } from "next";
import { UserRound } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getIndividualView } from "@/actions/hr-ops-dashboard.actions";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { DashboardLinks } from "../_components/dashboard-links";
import { IndividualBody } from "../_components/individual-body";

export const metadata: Metadata = { title: "My HR view" };

// Spec 10.4: a person's own HR figures, tasks, checklist and scorecard.
export default async function MyHrViewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="My HR view" />
        <EmptyState icon={<UserRound className="size-6" />} title="Dashboards are switched off" description="Management turns them on in HR-ops settings." />
      </div>
    );
  }
  const res = await getIndividualView(null, await searchParams);
  return (
    <div className="space-y-6">
      <PageHeader title="My HR view" description={res.success ? `${res.data.view.subject.label ?? ""} · ${res.data.filter.range.label}` : undefined} actions={<DashboardLinks current="/hr-ops/me" />} />
      {res.success ? <IndividualBody view={res.data.view} filter={res.data.filter} /> : <EmptyState tone="warning" title="Not available" description={res.error} />}
    </div>
  );
}

import type { Metadata } from "next";
import { UserRound } from "lucide-react";
import { auth } from "@/../auth";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getIndividualView } from "@/actions/hr-ops-dashboard.actions";
import { getMyHrOpsPrefs } from "@/actions/hr-ops-followup.actions";
import { crmAccessFrom } from "@/lib/hr-ops/scorecard-links";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { EmailSwitch } from "../approvals/_components/email-switch";
import { IndividualBody } from "../_components/individual-body";

export const metadata: Metadata = { title: "My HR view" };

/** The line under the title. */
const DESCRIPTION = "Your own HR tasks, daily checks and how much of it is done on time.";

// Spec 10.4: a person's own HR numbers, tasks, daily checks and monthly score.
// No buttons to other dashboards: those live in the menu, and only for the
// people who can open them (JOURNEY_AUDIT #14). Near the bottom, the person's
// own HR email switch (it used to sit only on the approvals page).
export default async function MyHrViewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const prefs = await getMyHrOpsPrefs();
  const messages = prefs.success ? (
    <Card>
      <CardHeader>
        <CardTitle>Your HR messages</CardTitle>
      </CardHeader>
      <CardContent><EmailSwitch initial={prefs.data.email} /></CardContent>
    </Card>
  ) : null;
  if (!(await isHrOpsFlagOn("dashboards"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="My HR view" description={DESCRIPTION} />
        <EmptyState icon={<UserRound className="size-6" />} title="Team numbers are switched off" description="Management turns them on in HR-ops settings." />
        {messages}
      </div>
    );
  }
  const [res, session] = await Promise.all([getIndividualView(null, await searchParams), auth()]);
  return (
    <div className="space-y-6">
      <PageHeader title="My HR view" eyebrow={res.success ? `${res.data.view.subject.label ?? ""} · ${res.data.filter.range.label}` : undefined} description={DESCRIPTION} />
      {res.success ? <IndividualBody view={res.data.view} filter={res.data.filter} crm={crmAccessFrom(session)} /> : <EmptyState tone="warning" title="Not available" description={res.error} />}
      {messages}
    </div>
  );
}

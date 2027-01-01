import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { getJourneys } from "@/actions/hr-journey.actions";
import { getHrLookups } from "@/actions/hr-employee.actions";
import { LifecycleActions, LifecycleHome } from "./_components/lifecycle-home";
import { StatTile } from "@/components/ui/stat-tile";
import { MetricStrip } from "@/components/ui/metric-strip";

export const metadata: Metadata = { title: "Joining & Exits" };

export default async function LifecyclePage() {
  if (!FEATURES.hr || !FEATURES.hrOnboarding) notFound();
  const session = await auth();
  if (!hasPermission(session?.user?.role ?? "", "hr:read")) redirect("/people");

  const [joining, exits, lookups] = await Promise.all([
    getJourneys("ONBOARDING"),
    getJourneys("OFFBOARDING"),
    getHrLookups(),
  ]);

  // The strip adds up the journeys listed below: nothing else is read.
  const all = [...joining, ...exits] as unknown as { status: string; total: number; done: number }[];
  const open = all.filter((j) => j.status === "IN_PROGRESS");
  const done = open.reduce((n, j) => n + j.done, 0);
  const total = open.reduce((n, j) => n + j.total, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Joining & Exits"
        description="Complete joining tasks or track offboarding and clearance."
      >
        <LifecycleActions employees={lookups.managers as never} />
      </PageHeader>
      <MetricStrip>
        <StatTile label="People" value={open.length} sub="Joining or leaving now" />
        <StatTile label="Done" value={done} sub="Tasks done or not needed" />
        <StatTile label="Remaining" value={total - done} sub="Tasks still open" />
        <StatTile label="Completed" value={all.filter((j) => j.status === "COMPLETED").length} sub="Journeys finished" />
      </MetricStrip>
      <LifecycleHome joining={joining as never} exits={exits as never} />
    </div>
  );
}

import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getScorecardSettings } from "@/actions/hr-ops-scorecard.actions";
import { KPI_REGISTRY } from "@/lib/hr-ops/scorecard";
import { ScorecardSettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "HR scorecard settings" };

// Points and targets are versioned (a change is a new version from a month on;
// earlier snapshots keep theirs). Shadow/live, indicators and integrity
// thresholds are audited setting rows.
export default async function ScorecardSettingsPage() {
  const r = await getScorecardSettings();
  if (!r.success) return <div className="space-y-6"><PageHeader title="HR scorecard settings" /><EmptyState tone="warning" title="Not available" description={r.error} /></div>;
  const titles = Object.fromEntries(KPI_REGISTRY.map((k) => [k.key, `${k.number}. ${k.title}`]));
  return (
    <div className="space-y-6">
      <PageHeader title="HR scorecard settings" description={r.data.usePolicy} />
      <ScorecardSettingsForm s={r.data} titles={titles} />
    </div>
  );
}

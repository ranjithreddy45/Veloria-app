import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getRecordsPage } from "@/actions/hr-ops-records.actions";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { RecordsView } from "./_components/records-view";

export const metadata: Metadata = { title: "HR registers" };

// The records the HR scorecard reads that HR keeps by hand (spec 13):
// statutory filings with proof, notices, payroll corrections, grievances,
// exit types and probation. Each kind has its own permission (spec 2.1).
export default async function RecordsPage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  if (!(await isHrOpsFlagOn("scorecard"))) {
    return <div className="space-y-6"><PageHeader title="HR registers" /><EmptyState title="Monthly scores are switched off" description="These registers are kept with the monthly score. Management can switch it on in HR settings." /></div>;
  }
  // ?ids=a,b: drill-down from a scorecard number shows exactly the records it counted (spec 10.5).
  const sp = await searchParams;
  const ids = (sp.ids ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const r = await getRecordsPage(ids.length ? { ids } : undefined);
  if (!r.success) return <div className="space-y-6"><PageHeader title="HR registers" /><EmptyState tone="warning" title="Couldn't load the registers" description={r.error} /></div>;
  return (
    <div className="space-y-6">
      <PageHeader title="HR registers" description="Filings, notices, payroll corrections, grievances, exits and probation, kept by hand. Nothing here is deleted; a mistake is corrected with a note." />
      <RecordsView p={r.data} />
    </div>
  );
}

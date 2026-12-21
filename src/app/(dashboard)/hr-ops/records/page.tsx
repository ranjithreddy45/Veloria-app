import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getRecordsPage } from "@/actions/hr-ops-records.actions";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { RecordsView } from "./_components/records-view";

export const metadata: Metadata = { title: "HR records" };

// The records the HR scorecard reads that HR keeps by hand (spec 13):
// statutory filings with proof, notices, payroll corrections, grievances,
// exit types and probation. Each kind has its own permission (spec 2.1).
export default async function RecordsPage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  if (!(await isHrOpsFlagOn("scorecard"))) {
    return <div className="space-y-6"><PageHeader title="HR records" /><EmptyState title="The HR scorecard is switched off" description="These records are kept with the scorecard." /></div>;
  }
  // ?ids=a,b: drill-down from a scorecard number shows exactly the records it counted (spec 10.5).
  const sp = await searchParams;
  const ids = (sp.ids ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const r = await getRecordsPage(ids.length ? { ids } : undefined);
  if (!r.success) return <div className="space-y-6"><PageHeader title="HR records" /><EmptyState tone="warning" title="Not available" description={r.error} /></div>;
  return (
    <div className="space-y-6">
      <PageHeader title="HR records" description="Filed once, closed once, decided once. Nothing here is deleted; a mistake is corrected with a note." />
      <RecordsView p={r.data} />
    </div>
  );
}

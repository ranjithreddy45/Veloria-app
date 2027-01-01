import type { Metadata } from "next";
import { FolderLock } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getRecordsPage } from "@/actions/hr-ops-records.actions";
import { isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { RecordsView } from "./_components/records-view";

export const metadata: Metadata = { title: "HR records" };

// The records the HR scorecard reads that HR keeps by hand (spec 13):
// statutory filings with proof, notices, payroll corrections, grievances,
// exit types and probation. Each kind has its own permission (spec 2.1).
const DESCRIPTION = "Log filings, notices, payroll corrections, grievances, exits and probation cases. Nothing here is deleted; a mistake is corrected with a note.";

export default async function RecordsPage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  if (!(await isHrOpsFlagOn("scorecard"))) {
    return <div className="space-y-6"><PageHeader title="HR records" description={DESCRIPTION} /><EmptyState icon={<FolderLock className="size-6" />} title="Monthly scores are switched off" description="These registers are kept with the monthly score. Management can switch it on in HR settings." /></div>;
  }
  // ?ids=a,b: drill-down from a scorecard number shows exactly the records it counted (spec 10.5).
  const sp = await searchParams;
  const ids = (sp.ids ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const r = await getRecordsPage(ids.length ? { ids } : undefined);
  if (!r.success) return <div className="space-y-6"><PageHeader title="HR records" description={DESCRIPTION} /><EmptyState tone="warning" title="Couldn't load the registers" description={r.error} /></div>;
  return (
    <div className="space-y-6">
      <PageHeader title="HR records" description={DESCRIPTION} />
      <RecordsView p={r.data} />
    </div>
  );
}

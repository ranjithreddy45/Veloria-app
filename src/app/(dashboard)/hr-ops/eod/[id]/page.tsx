import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getEodReport } from "@/actions/hr-ops-eod.actions";
import { EodReportCard } from "../_components/eod-report-card";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Daily report" };

export default async function EodReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await getEodReport(id);
  const back = (
    <Link href={res.success ? `/hr-ops/eod?day=${res.data.dayKey}` : "/hr-ops/eod"} className={LOOK_BUTTON}><ArrowLeft className="size-4" /> Daily reports</Link>
  );
  return (
    <div className="space-y-6">
      <PageHeader title={res.success ? `${res.data.name}: daily report, ${res.data.label}` : "Daily report"} actions={back} />
      {res.success ? <EodReportCard r={res.data} /> : <EmptyState tone="warning" title="This report isn't available" description={res.error} />}
    </div>
  );
}

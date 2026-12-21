import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getEodReport } from "@/actions/hr-ops-eod.actions";
import { EodReportCard } from "../_components/eod-report-card";

export const metadata: Metadata = { title: "End-of-day report" };

export default async function EodReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await getEodReport(id);
  const back = (
    <Button asChild variant="outline" size="sm" className="gap-1.5">
      <Link href={res.success ? `/hr-ops/eod?day=${res.data.dayKey}` : "/hr-ops/eod"}><ArrowLeft className="size-4" /> End-of-day reports</Link>
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader title={res.success ? `${res.data.name} — ${res.data.label}` : "End-of-day report"} actions={back} />
      {res.success ? <EodReportCard r={res.data} /> : <EmptyState tone="warning" title="Not available" description={res.error} />}
    </div>
  );
}

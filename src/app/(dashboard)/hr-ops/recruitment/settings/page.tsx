import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getRecruitmentSettings } from "@/actions/hr-ops-recruitment.actions";
import { RecruitSettings } from "../_components/recruit-settings";

export const metadata: Metadata = { title: "Hiring deadlines per band" };

export default async function RecruitmentSettingsPage() {
  const res = await getRecruitmentSettings();
  const back = <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment"><ArrowLeft className="size-4" /> Hiring requests</Link></Button>;
  return (
    <div className="space-y-6">
      <PageHeader title="Hiring settings: deadlines per band" eyebrow="HR" description="Hiring deadlines per band, optional stages, when a quiet request counts as inactive, and how long management has to decide. Management edits; every change is recorded." actions={back} />
      {res.success ? <RecruitSettings data={res.data} /> : <EmptyState tone="warning" title="Hiring settings are for Management" description={res.error} />}
    </div>
  );
}

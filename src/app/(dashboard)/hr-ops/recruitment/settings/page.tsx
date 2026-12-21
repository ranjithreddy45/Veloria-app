import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getRecruitmentSettings } from "@/actions/hr-ops-recruitment.actions";
import { RecruitSettings } from "../_components/recruit-settings";

export const metadata: Metadata = { title: "Recruitment band policy" };

export default async function RecruitmentSettingsPage() {
  const res = await getRecruitmentSettings();
  const back = <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment"><ArrowLeft className="size-4" /> Requisitions</Link></Button>;
  return (
    <div className="space-y-6">
      <PageHeader title="Band policy and recruitment settings" eyebrow="HR accountability" description="Hiring deadlines per band, optional stages, the inactivity threshold and management clocks. Management edits; every change is recorded." actions={back} />
      {res.success ? <RecruitSettings data={res.data} /> : <EmptyState tone="warning" title="Not available" description={res.error} />}
    </div>
  );
}

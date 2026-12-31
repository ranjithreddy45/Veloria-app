import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getRecruitmentSettings } from "@/actions/hr-ops-recruitment.actions";
import { RecruitSettings } from "../_components/recruit-settings";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Hiring deadlines per band" };

export default async function RecruitmentSettingsPage() {
  const res = await getRecruitmentSettings();
  const back = <Link href="/hr-ops/recruitment" className={LOOK_BUTTON}><ArrowLeft className="size-4" /> Hiring requests</Link>;
  return (
    <div className="space-y-6">
      <PageHeader title="Hiring settings: deadlines per band" description="Hiring deadlines per band, optional stages, when a quiet request counts as inactive, and how long management has to decide. Management edits; every change is recorded." actions={back} />
      {res.success ? <RecruitSettings data={res.data} /> : <EmptyState tone="warning" title="Hiring settings are for Management" description={res.error} />}
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getRecruitmentQueue } from "@/actions/hr-ops-recruitment.actions";
import { RecruitmentQueue } from "../_components/queue";
import { HiringWaitingNote } from "../_components/waiting";

export const metadata: Metadata = { title: "Recruitment approvals and conflicts" };

// Spec 6.3: requisition decisions, offer and skip approvals (each decided by an
// unconflicted approver, never the person who asked), possible undeclared links
// for management to review, and candidates who need an independent evaluator.
export default async function RecruitmentApprovalsPage() {
  const res = await getRecruitmentQueue();
  const back = <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment"><ArrowLeft className="size-4" /> Requisitions</Link></Button>;
  return (
    <div className="space-y-6">
      <PageHeader title="Recruitment approvals and conflicts" eyebrow="HR accountability" description="Decisions waiting on you. Anyone with a declared or possible relationship with a candidate is left out of that candidate's decisions — founders included." actions={back} />
      {res.success && <HiringWaitingNote waiting={res.data.waiting} here="approvals" />}
      {res.success ? <RecruitmentQueue data={res.data} /> : <EmptyState tone="warning" title="Not available" description={res.error} />}
    </div>
  );
}

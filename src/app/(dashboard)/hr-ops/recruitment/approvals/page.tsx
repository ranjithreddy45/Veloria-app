import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getRecruitmentQueue } from "@/actions/hr-ops-recruitment.actions";
import { RecruitmentQueue } from "../_components/queue";
import { HiringWaitingNote } from "../_components/waiting";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "Hiring decisions" };

// Spec 6.3: requisition decisions, offer and skip approvals (each decided by an
// unconflicted approver, never the person who asked), possible undeclared links
// for management to review, and candidates who need an independent evaluator.
export default async function RecruitmentApprovalsPage() {
  const res = await getRecruitmentQueue();
  const back = <Link href="/hr-ops/recruitment" className={LOOK_BUTTON}><ArrowLeft className="size-4" /> Hiring requests</Link>;
  return (
    <div className="space-y-6">
      <PageHeader title="Hiring decisions" description="Decisions waiting on you. Anyone with a declared or possible relationship with a candidate is left out of that candidate's decisions — founders included." actions={back} />
      {res.success && <HiringWaitingNote waiting={res.data.waiting} here="approvals" />}
      {res.success ? <RecruitmentQueue data={res.data} /> : <EmptyState tone="warning" title="Couldn't open hiring decisions" description={res.error} />}
    </div>
  );
}

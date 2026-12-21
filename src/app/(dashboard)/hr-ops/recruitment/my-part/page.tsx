import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getMyRecruitmentPart } from "@/actions/hr-ops-recruitment.actions";
import { MyPart } from "../_components/my-part";

export const metadata: Metadata = { title: "My part in hiring" };

// Spec 6.3 (M1): approvers, interviewers and independent evaluators — department
// heads and managers included — declare, write their blind scorecard and decide
// here, without needing access to the recruitment module itself.
export default async function MyHiringPartPage() {
  const res = await getMyRecruitmentPart();
  return (
    <div className="space-y-6">
      <PageHeader title="My part in hiring" eyebrow="HR accountability" description="Approvals, interview scorecards and evaluations waiting on you. Declare any relationship with the candidate first — it takes one click when there is none." />
      {!res.success ? (
        <EmptyState tone="warning" title="Not available" description={res.error} />
      ) : res.data.candidates.length === 0 ? (
        <EmptyState title="Nothing waiting on you" description="Approvals, scorecards and evaluations you're asked for appear here." />
      ) : (
        <MyPart data={res.data} />
      )}
    </div>
  );
}

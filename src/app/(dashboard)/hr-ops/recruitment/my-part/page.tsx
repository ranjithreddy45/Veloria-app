import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { getMyRecruitmentPart } from "@/actions/hr-ops-recruitment.actions";
import { MyPart } from "../_components/my-part";
import { HiringWaitingNote } from "../_components/waiting";

export const metadata: Metadata = { title: "My hiring tasks" };

// Spec 6.3 (M1): approvers, interviewers and independent evaluators — department
// heads and managers included — declare, write their blind scorecard and decide
// here, without needing access to the recruitment module itself. In every
// employee's "My HR" menu; it shows only what is waiting for the person.
export default async function MyHiringPartPage() {
  const res = await getMyRecruitmentPart();
  const requests = res.success && res.data.canSeeRequests && (
    <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/recruitment"><Briefcase className="size-4" /> Hiring requests</Link></Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="My hiring tasks" eyebrow="My HR" description="Approvals, interview scorecards and evaluations waiting on you. Declare any relationship with the candidate first — it takes one click when there is none." actions={requests || undefined} />
      {!res.success ? (
        <EmptyState tone="warning" title="Couldn't open your hiring tasks" description={res.error} />
      ) : (
        <>
          <HiringWaitingNote waiting={res.data.waiting} here="my-part" />
          {res.data.candidates.length === 0 ? (
            <EmptyState
              title="Nothing waiting on you"
              description={
                res.data.canSeeRequests
                  ? "When you're asked to approve, interview or evaluate a candidate, it appears here and you get a notification. Your department's hiring requests are under Hiring requests."
                  : "You have no part in any hiring right now. When you're asked to approve, interview or evaluate a candidate, it appears here and you get a notification. To raise a hiring request for your department, ask management for the Department Head role."
              }
            />
          ) : (
            <MyPart data={res.data} />
          )}
        </>
      )}
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase, UserCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { getMyRecruitmentPart } from "@/actions/hr-ops-recruitment.actions";
import { MyPart } from "../_components/my-part";
import { HiringWaitingNote } from "../_components/waiting";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "My part in hiring" };

// Spec 6.3 (M1): approvers, interviewers and independent evaluators — department
// heads and managers included — declare, write their blind scorecard and decide
// here, without needing access to the recruitment module itself. In every
// employee's "My HR" menu; it shows only what is waiting for the person.
export default async function MyHiringPartPage() {
  const res = await getMyRecruitmentPart();
  const requests = res.success && res.data.canSeeRequests && (
    <Link href="/hr-ops/recruitment" className={LOOK_BUTTON}><Briefcase className="size-4" /> Hiring requests</Link>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="My part in hiring" description="Declare any relationship with the candidate first, then send your interview scorecards, evaluations and approvals." actions={requests || undefined} />
      {!res.success ? (
        <EmptyState tone="warning" title="Couldn&apos;t open your part in hiring" description={res.error} />
      ) : (
        <>
          <HiringWaitingNote waiting={res.data.waiting} here="my-part" />
          {res.data.candidates.length === 0 ? (
            <EmptyState
              icon={<UserCheck className="size-6" />}
              tone="success"
              title="Nothing waiting on you"
              description={
                res.data.canSeeRequests
                  ? "When you're asked to approve, interview or evaluate a candidate, it appears here and you get a notification. Your department's hiring requests are under Hiring requests."
                  : "You have no part in any hiring right now. When you're asked to approve, interview or evaluate a candidate, it appears here and you get a notification. To raise a hiring request for your department, ask management for the Department Head role."
              }
            />
          ) : (
            <>
              <MetricStrip>
                <StatTile label="Candidates" value={res.data.candidates.length} sub="Waiting on you" />
                <StatTile label="Approvals" value={res.data.approvals.length} sub="To approve or reject" />
                <StatTile label="Scorecards" value={res.data.interviews.length} sub="Interviews to score" />
                <StatTile label="Evaluations" value={res.data.evaluations.length} sub="As independent evaluator" />
              </MetricStrip>
              <MyPart data={res.data} />
            </>
          )}
        </>
      )}
    </div>
  );
}

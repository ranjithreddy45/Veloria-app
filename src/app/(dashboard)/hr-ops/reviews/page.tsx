import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, ChevronDown, UserCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getHireReview, getReviewsHome, type ReviewRowView } from "@/actions/hr-ops-reviews.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { fmtIst } from "@/lib/hr-ops/labels";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { FeedbackForm, ReviewPanel } from "./_components/review-forms";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_CARD_TITLE, LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { Face, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";

export const metadata: Metadata = { title: "New-employee reviews" };

// ============================================================
// Quality of hire (spec 6.4): reviews on days 7, 15, 30, 60, 90 and 180,
// scheduled automatically when someone joins; the new employee's own view
// on days 30 and 90. The new employee never sees their manager's review.
// ============================================================

/** Each row reads as one sentence, then one tag, then one button (SIMPLE_HR_BRIEF rule 4). */
function Rows({ rows, action }: { rows: ReviewRowView[]; action: string }) {
  return (
    <ul className="border-t border-[color:var(--look-rule,var(--border))]">
      {rows.map((r) => (
        <li key={r.id} className={`${LOOK_LINE} flex-col !items-stretch gap-2.5 hover:bg-transparent sm:flex-row sm:!items-center sm:gap-3`}>
          <div className="flex min-w-0 flex-1 items-center gap-[11px]">
            <Face name={r.employeeName} />
            <div className="min-w-0">
              <span className={LOOK_ROW_NAME}>
                Day-{r.milestoneDay} review of {r.employeeName}
                <span className={r.overdue && !r.submittedAt ? "font-medium text-destructive" : "font-normal text-muted-foreground"}>, {r.submittedAt ? "sent" : `due ${fmtIst(r.dueAt)}`}</span>
              </span>
              {r.owner && <span className={LOOK_ROW_SUB}>Written by {r.owner}</span>}
            </div>
          </div>
          <div className="flex items-center gap-3 max-sm:justify-between">
            {r.submittedAt ? <StatusPill label="Sent" hue="emerald" size="xs" /> : r.overdue ? <StatusPill label="Overdue" hue="rose" size="xs" /> : <StatusPill label="Coming up" hue="slate" size="xs" />}
            <Link href={`/hr-ops/reviews?review=${r.id}`} className={action === "Write review" && !r.submittedAt ? LOOK_BUTTON_MAIN : LOOK_BUTTON}>{r.submittedAt ? "Read it" : action}</Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ review?: string; feedback?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  if (!(await isHrOpsFlagOn("hire_reviews"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="New-employee reviews" description="Short check-ins on each new person, set up automatically when they join." />
        <EmptyState icon={<UserCheck className="size-6" />} title="New-employee reviews are switched off" description={isAdmin ? "Switch them on in HR settings; reviews are then set up for everyone who joins from that day." : "Management hasn't switched this on yet."} action={isAdmin ? <Link href="/hr-ops/settings" className={LOOK_BUTTON_MAIN}>HR settings</Link> : undefined} />
      </div>
    );
  }
  const sp = await searchParams;
  const home = await getReviewsHome();
  if (!home.success) return <div className="space-y-6"><PageHeader title="New-employee reviews" description="Short check-ins on each new person, set up automatically when they join." /><EmptyState tone="warning" title="Couldn't load reviews" description={home.error} /></div>;
  const h = home.data;
  const detail = sp.review ? await getHireReview(sp.review) : null;
  const feedbackDay = sp.feedback ? Number(sp.feedback) : h.feedbackAsks[0] ?? null;
  const upcoming = h.others.filter((r) => !r.submittedAt);
  const done = h.others.filter((r) => r.submittedAt);
  const owed = h.mine.filter((r) => !r.submittedAt).length;
  const overdue = [...h.mine, ...h.others].filter((r) => r.overdue && !r.submittedAt).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="New-employee reviews"
        description="Complete the short check-ins set up automatically when someone joins. Attendance and whether they stayed fill in from the system."
        actions={h.canSeeQuality ? <Link href="/hr-ops/reviews/quality" className={LOOK_BUTTON}><BarChart3 className="size-4" /> Quality of hire</Link> : undefined}
      />

      {feedbackDay != null && h.feedbackAsks.includes(feedbackDay) && (
        <Card>
          <CardHeader><CardTitle>How have your first {feedbackDay} days gone?</CardTitle></CardHeader>
          <CardContent><FeedbackForm milestoneDay={feedbackDay} /></CardContent>
        </Card>
      )}

      {detail && (detail.success ? <ReviewPanel d={detail.data} /> : <EmptyState tone="warning" title="This review isn't available" description={detail.error} />)}

      <MetricStrip>
        <StatTile label="You owe" value={owed} sub={owed ? "Reviews for you to write" : "Nothing for you to write"} />
        <StatTile label="Overdue" value={overdue} sub={overdue ? "Past their due date" : "None past their due date"} />
        <StatTile label="Other open" value={upcoming.length} sub="Written by someone else" />
        <StatTile label="Sent" value={done.length + h.mine.length - owed} sub="Reviews already in" />
      </MetricStrip>

      <SectionCard title="Reviews you owe" action={owed ? <span className="text-[12.5px] text-muted-foreground">{owed} to write</span> : undefined} flush>
        {h.mine.length ? <Rows rows={h.mine} action="Write review" /> : <EmptyState className="py-10" icon={<UserCheck className="size-6" />} tone="success" title="No reviews owed right now 🎉" description="When someone joins your team, their day-7, 15, 30, 60, 90 and 180 reviews appear here." />}
      </SectionCard>
      {upcoming.length > 0 && (
        <SectionCard title="Other open reviews you can see" action={<span className="text-[12.5px] text-muted-foreground">{upcoming.length} review{upcoming.length === 1 ? "" : "s"}</span>} flush>
          <Rows rows={upcoming} action="Open" />
        </SectionCard>
      )}
      {done.length > 0 && (
        <details className={`group ${LOOK_CARD}`}>
          <summary className={`flex min-h-[54px] cursor-pointer list-none items-center gap-2 px-[15px] py-3 hover:text-primary sm:px-[22px] ${LOOK_CARD_TITLE} [&::-webkit-details-marker]:hidden`}><ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden /> Sent reviews ({done.length})</summary>
          <div className="overflow-hidden rounded-b-[12px] sm:rounded-b-[14px]"><Rows rows={done} action="Read it" /></div>
        </details>
      )}
    </div>
  );
}

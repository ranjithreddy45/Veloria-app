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
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";

export const metadata: Metadata = { title: "New-employee reviews" };

// ============================================================
// Quality of hire (spec 6.4): reviews on days 7, 15, 30, 60, 90 and 180,
// scheduled automatically when someone joins; the new employee's own view
// on days 30 and 90. The new employee never sees their manager's review.
// ============================================================

/** Each row reads as one sentence, then one tag, then one button (SIMPLE_HR_BRIEF rule 4). */
function Rows({ rows, action }: { rows: ReviewRowView[]; action: string }) {
  return (
    <div className={`divide-y divide-border ${LOOK_CARD}`}>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-body">
              <span className="font-medium">Day-{r.milestoneDay} review of {r.employeeName}</span>
              <span className={r.overdue && !r.submittedAt ? "font-medium text-destructive" : "text-muted-foreground"}> — {r.submittedAt ? "sent" : `due ${fmtIst(r.dueAt)}`}</span>
            </div>
            {r.owner && <div className="text-detail text-muted-foreground">Written by {r.owner}</div>}
          </div>
          {r.submittedAt ? <StatusPill label="Sent" hue="emerald" size="xs" /> : r.overdue ? <StatusPill label="Overdue" hue="rose" size="xs" /> : <StatusPill label="Coming up" hue="slate" size="xs" />}
          <Link href={`/hr-ops/reviews?review=${r.id}`} className={`${action === "Write review" && !r.submittedAt ? LOOK_BUTTON_MAIN : LOOK_BUTTON} w-full sm:w-auto`}>{r.submittedAt ? "Read it" : action}</Link>
        </div>
      ))}
    </div>
  );
}

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ review?: string; feedback?: string }> }) {
  const ctx = await getHrOpsContext();
  const isAdmin = !!ctx && canAdministerHrOps(ctx.viewer);
  if (!(await isHrOpsFlagOn("hire_reviews"))) {
    return (
      <div className="space-y-6">
        <PageHeader title="New-employee reviews" />
        <EmptyState icon={<UserCheck className="size-6" />} title="New-employee reviews are switched off" description={isAdmin ? "Switch them on in HR settings; reviews are then set up for everyone who joins from that day." : "Management hasn't switched this on yet."} action={isAdmin ? <Link href="/hr-ops/settings" className={LOOK_BUTTON_MAIN}>HR settings</Link> : undefined} />
      </div>
    );
  }
  const sp = await searchParams;
  const home = await getReviewsHome();
  if (!home.success) return <div className="space-y-6"><PageHeader title="New-employee reviews" /><EmptyState tone="warning" title="Couldn't load reviews" description={home.error} /></div>;
  const h = home.data;
  const detail = sp.review ? await getHireReview(sp.review) : null;
  const feedbackDay = sp.feedback ? Number(sp.feedback) : h.feedbackAsks[0] ?? null;
  const upcoming = h.others.filter((r) => !r.submittedAt);
  const done = h.others.filter((r) => r.submittedAt);

  return (
    <div className="space-y-6">
      <PageHeader
        title="New-employee reviews"
        description="Short check-ins on how each new person is doing, set up automatically when they join. Attendance and whether they stayed fill in from the system."
        actions={h.canSeeQuality ? <Link href="/hr-ops/reviews/quality" className={LOOK_BUTTON}><BarChart3 className="size-4" /> Quality of hire</Link> : undefined}
      />

      {feedbackDay != null && h.feedbackAsks.includes(feedbackDay) && (
        <Card>
          <CardHeader><CardTitle className="text-copy">How have your first {feedbackDay} days gone?</CardTitle></CardHeader>
          <CardContent><FeedbackForm milestoneDay={feedbackDay} /></CardContent>
        </Card>
      )}

      {detail && (detail.success ? <ReviewPanel d={detail.data} /> : <EmptyState tone="warning" title="This review isn't available" description={detail.error} />)}

      <section className="space-y-2.5">
        <h2 className={LOOK_CARD_TITLE}>Reviews you owe{h.mine.filter((r) => !r.submittedAt).length ? ` (${h.mine.filter((r) => !r.submittedAt).length})` : ""}</h2>
        {h.mine.length ? <Rows rows={h.mine} action="Write review" /> : <EmptyState icon={<UserCheck className="size-6" />} tone="success" title="No reviews owed right now 🎉" description="When someone joins your team, their day-7, 15, 30, 60, 90 and 180 reviews appear here." />}
      </section>
      {upcoming.length > 0 && <section className="space-y-2"><h2 className={LOOK_CARD_TITLE}>Other open reviews you can see ({upcoming.length})</h2><Rows rows={upcoming} action="Open" /></section>}
      {done.length > 0 && (
        <details className="group space-y-2">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-copy font-semibold text-muted-foreground hover:text-primary"><ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /> More: sent reviews ({done.length})</summary>
          <div className="mt-2"><Rows rows={done} action="Read it" /></div>
        </details>
      )}
    </div>
  );
}

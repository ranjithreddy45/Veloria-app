import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, UserCheck } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusPill } from "@/components/shared/status-pill";
import { getHireReview, getReviewsHome, type ReviewRowView } from "@/actions/hr-ops-reviews.actions";
import { canAdministerHrOps } from "@/lib/hr-ops/access";
import { fmtIst } from "@/lib/hr-ops/labels";
import { getHrOpsContext, isHrOpsFlagOn } from "@/lib/hr-ops/server/context";
import { FeedbackForm, ReviewPanel } from "./_components/review-forms";

export const metadata: Metadata = { title: "New-employee reviews" };

// ============================================================
// Quality of hire (spec 6.4): reviews on days 7, 15, 30, 60, 90 and 180,
// scheduled automatically when someone joins; the new employee's own view
// on days 30 and 90. The new employee never sees their manager's review.
// ============================================================

function Rows({ rows }: { rows: ReviewRowView[] }) {
  return (
    <div className="divide-y rounded-xl border">
      {rows.map((r) => (
        <Link key={r.id} href={`/hr-ops/reviews?review=${r.id}`} className="flex flex-wrap items-center gap-3 p-3 text-detail hover:bg-muted/40">
          <span className="font-medium">{r.employeeName}</span>
          <span className="text-muted-foreground">Day {r.milestoneDay}</span>
          <span className="text-muted-foreground">due {fmtIst(r.dueAt)}</span>
          {r.owner && <span className="text-muted-foreground">· {r.owner}</span>}
          <span className="ml-auto">
            {r.submittedAt ? <StatusPill label="Submitted" hue="emerald" size="xs" /> : r.overdue ? <StatusPill label="Overdue" hue="rose" size="xs" /> : <StatusPill label="Upcoming" hue="slate" size="xs" />}
          </span>
        </Link>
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
        <EmptyState icon={<UserCheck className="size-6" />} title="New-employee reviews are switched off" description={isAdmin ? "Switch them on in HR-ops settings; reviews are then scheduled for everyone who joins from that day." : "Management hasn't switched this on yet."} action={isAdmin ? <Button asChild size="sm"><Link href="/hr-ops/settings">HR-ops settings</Link></Button> : undefined} />
      </div>
    );
  }
  const sp = await searchParams;
  const home = await getReviewsHome();
  if (!home.success) return <div className="space-y-6"><PageHeader title="New-employee reviews" /><EmptyState tone="warning" title="Not available" description={home.error} /></div>;
  const h = home.data;
  const detail = sp.review ? await getHireReview(sp.review) : null;
  const feedbackDay = sp.feedback ? Number(sp.feedback) : h.feedbackAsks[0] ?? null;
  const upcoming = h.others.filter((r) => !r.submittedAt);
  const done = h.others.filter((r) => r.submittedAt);

  return (
    <div className="space-y-6">
      <PageHeader
        title="New-employee reviews"
        description="Scheduled automatically when someone joins. Attendance and retention fill in from the system."
        actions={h.canSeeQuality ? <Button asChild variant="outline" size="sm" className="gap-1.5"><Link href="/hr-ops/reviews/quality"><BarChart3 className="size-4" /> Quality of hire</Link></Button> : undefined}
      />

      {feedbackDay != null && h.feedbackAsks.includes(feedbackDay) && (
        <Card>
          <CardHeader><CardTitle className="text-copy">How have your first {feedbackDay} days gone?</CardTitle></CardHeader>
          <CardContent><FeedbackForm milestoneDay={feedbackDay} /></CardContent>
        </Card>
      )}

      {detail && (detail.success ? <ReviewPanel d={detail.data} /> : <EmptyState tone="warning" title="Not available" description={detail.error} />)}

      <section className="space-y-2">
        <h2 className="text-copy font-medium">Reviews you owe</h2>
        {h.mine.length ? <Rows rows={h.mine} /> : <p className="text-detail text-muted-foreground">None right now.</p>}
      </section>
      {upcoming.length > 0 && <section className="space-y-2"><h2 className="text-copy font-medium">Open reviews you can see</h2><Rows rows={upcoming} /></section>}
      {done.length > 0 && <section className="space-y-2"><h2 className="text-copy font-medium">Submitted</h2><Rows rows={done} /></section>}
    </div>
  );
}

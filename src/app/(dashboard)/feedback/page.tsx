import type { Metadata } from "next";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import {
  getReviewRequestStats,
  getReviewRequests,
} from "@/actions/review-request.actions";
import { FeedbackTable } from "./_components/feedback-table";

export const metadata: Metadata = {
  title: "Feedback",
};

// ============================================================
// INTERNAL feedback dashboard — /feedback (reviews:read)
// ------------------------------------------------------------
// Review-request funnel KPIs + unresolved private feedback with a Resolve
// action. Gated centrally via ROUTE_PERMISSIONS + INTERNAL_ROUTES (sharedEdits).
// ============================================================

export default async function FeedbackPage() {
  const [statsResult, listResult] = await Promise.all([
    getReviewRequestStats(),
    getReviewRequests({ page: 1, limit: 50 }),
  ]);

  const stats = statsResult.success
    ? statsResult.data
    : {
        total: 0,
        byStatus: {
          PENDING: 0,
          SENT: 0,
          RATED: 0,
          ROUTED_PUBLIC: 0,
          ROUTED_PRIVATE: 0,
          COMPLETED: 0,
          FAILED: 0,
          SKIPPED: 0,
        },
        unresolvedPrivate: 0,
      };

  const rows = listResult.success ? listResult.data?.data ?? [] : [];
  const s = stats.byStatus;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Feedback"
        description="Track review requests and resolve private comments before publication."
      />

      {/* The request funnel, as one joined strip of six */}
      <MetricStrip className="sm:grid-flow-row sm:grid-cols-3">
        <StatTile label="Pending" value={s.PENDING} sub="Waiting to be sent" />
        <StatTile label="Sent" value={s.SENT} sub="No rating yet" />
        <StatTile
          label="Rated"
          value={s.RATED + s.ROUTED_PUBLIC + s.ROUTED_PRIVATE + s.COMPLETED}
          sub={`Of ${stats.total.toLocaleString("en-IN")} review request${stats.total === 1 ? "" : "s"}`}
        />
        <StatTile label="To Google" value={s.ROUTED_PUBLIC + s.COMPLETED} sub="Happy, sent to the public page" />
        <StatTile label="Private" value={s.ROUTED_PRIVATE} sub="Unhappy, kept in the app" />
        <StatTile label="Failed" value={s.FAILED + s.SKIPPED} sub="Not sent or skipped" />
      </MetricStrip>

      {stats.unresolvedPrivate > 0 ? (
        <div className="flex items-center gap-2 rounded-[11px] border border-[#f0d9ad] bg-[#fff8ea] px-4 py-3 text-[13px] text-[#88510e] dark:border-[#d99225]/30 dark:bg-[#d99225]/10 dark:text-[#f0c987]">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            <strong>{stats.unresolvedPrivate}</strong> private{" "}
            {stats.unresolvedPrivate === 1 ? "complaint needs" : "complaints need"}{" "}
            attention.
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-[11px] border border-[#cfe8df] bg-[#f0f8f5] px-4 py-3 text-[13px] text-[#166650] dark:border-[#249a77]/30 dark:bg-[#249a77]/10 dark:text-[#8fdcc3]">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>No unresolved private feedback.</span>
        </div>
      )}

      <FeedbackTable rows={rows} />
    </div>
  );
}

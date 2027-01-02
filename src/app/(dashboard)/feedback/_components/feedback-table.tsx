"use client";

import { useState, useTransition } from "react";
import { Loader2, Check, RefreshCw, Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  RowTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  resolveFeedback,
  manualEnqueueReviewRequest,
} from "@/actions/review-request.actions";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard } from "@/components/ui/list-card";
import { INDIA_TZ } from "@/lib/india-time";

// ============================================================
// INTERNAL feedback table — review-request funnel + private feedback.
// ============================================================

interface FeedbackRow {
  id: string;
  status: string;
  gateRating: number | null;
  sentAt: string | null;
  ratedAt: string | null;
  createdAt: string;
  failReason: string | null;
  customerName: string;
  bookingId: string;
  bookingNumber: string;
  eventName: string;
  eventDate: string;
  venueName: string;
  feedback: {
    id: string;
    rating: number;
    comment: string | null;
    isResolved: boolean;
    resolvedAt: string | null;
    createdAt: string;
  } | null;
}

const STATUS_VARIANT: Record<string, "teal" | "purple" | "blue" | "gold" | "pink" | "red" | "grey"> = {
  PENDING: "grey",
  SENT: "blue",
  RATED: "purple",
  ROUTED_PUBLIC: "teal",
  ROUTED_PRIVATE: "gold",
  COMPLETED: "teal",
  FAILED: "red",
  SKIPPED: "red",
};

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  SENT: "Sent",
  RATED: "Rated",
  ROUTED_PUBLIC: "To Google",
  ROUTED_PRIVATE: "Private",
  COMPLETED: "Completed",
  FAILED: "Failed",
  SKIPPED: "Skipped",
};

function fmtDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: INDIA_TZ,
  });
}

export function FeedbackTable({ rows }: { rows: FeedbackRow[] }) {
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const onResolve = (reviewRequestId: string) => {
    setBusyId(reviewRequestId);
    setNotice(null);
    startTransition(async () => {
      const res = await resolveFeedback(reviewRequestId);
      setNotice(res.success ? "Feedback marked resolved." : res.error || "Failed to resolve.");
      setBusyId(null);
    });
  };

  const onResend = (reviewRequestId: string, bookingId: string) => {
    setBusyId(reviewRequestId);
    setNotice(null);
    startTransition(async () => {
      const res = await manualEnqueueReviewRequest(bookingId);
      setNotice(
        res.success ? res.data?.message ?? "Sent." : res.error || "Failed to send.",
      );
      setBusyId(null);
    });
  };

  if (rows.length === 0) {
    return (
      <SectionCard title="Review requests">
        <EmptyState
          icon={<Star />}
          title="No review requests yet"
          description="A request is lined up by itself when a booking is marked completed."
        />
      </SectionCard>
    );
  }

  return (
    <div className="space-y-3">
      {notice && (
        <div role="status" className="rounded-[10px] border border-border bg-card px-3 py-2 text-[13px]">
          {notice}
        </div>
      )}
      <SectionCard title="Review requests" flush>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Customer</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Rating</TableHead>
              <TableHead>Private feedback</TableHead>
              <TableHead>Sent</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const isPrivate = r.status === "ROUTED_PRIVATE";
              const fb = r.feedback;
              const rowBusy = busyId === r.id && pending;
              return (
                <TableRow key={r.id}>
                  <TableCell>
                    <RowTitle lead={<Face name={r.customerName} seed={r.id} />} sub={r.bookingNumber}>
                      {r.customerName}
                    </RowTitle>
                  </TableCell>
                  <TableCell>
                    <div className="text-foreground">{r.eventName}</div>
                    <div className="text-[12px] text-muted-foreground">
                      {r.venueName} · {fmtDate(r.eventDate)}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[r.status] ?? "grey"} dot>
                      {STATUS_LABEL[r.status] ?? r.status}
                    </Badge>
                    {r.status === "FAILED" && r.failReason && (
                      <div className="mt-1 max-w-[200px] truncate text-xs text-rose-500" title={r.failReason}>
                        {r.failReason}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.gateRating != null ? (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Star className="size-3.5 fill-amber-400 text-amber-400" />
                        {r.gateRating}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[260px] whitespace-normal">
                    {fb?.comment ? (
                      <span className="text-sm">{fb.comment}</span>
                    ) : isPrivate ? (
                      <span className="text-xs text-muted-foreground">
                        (rating only)
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                    {fb?.isResolved && (
                      <div className="mt-1">
                        <Badge variant="teal" dot>Resolved</Badge>
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {fmtDate(r.sentAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      {isPrivate && fb && !fb.isResolved && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={rowBusy}
                          onClick={() => onResolve(r.id)}
                        >
                          {rowBusy ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <>
                              <Check className="mr-1 size-3.5" /> Resolve
                            </>
                          )}
                        </Button>
                      )}
                      {(r.status === "FAILED" ||
                        r.status === "PENDING" ||
                        r.status === "SENT") && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={rowBusy}
                          onClick={() => onResend(r.id, r.bookingId)}
                          title="Re-send the review request"
                          aria-label={`Re-send the review request to ${r.customerName}`}
                        >
                          {rowBusy ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="size-3.5" />
                          )}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </SectionCard>
    </div>
  );
}

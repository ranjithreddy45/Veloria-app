"use client";

import * as React from "react";
import Link from "next/link";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import {
  CheckCircle2Icon,
  XCircleIcon,
  EyeIcon,
  Loader2Icon,
  InboxIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  approveRequest,
  rejectRequest,
  type ApprovalRequestData,
} from "@/actions/approval.actions";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, listToolClass } from "@/components/ui/list-card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { ApprovalStatusBadge } from "@/components/shared/approval-status-badge";

// ============================================================
// Entity Type Colors
// ============================================================

// The design's pastel badge families, one per kind of record.
const ENTITY_TYPE_TONE: Record<string, "purple" | "blue" | "teal"> = {
  QUOTE: "purple",
  DEAL: "blue",
  BOOKING: "teal",
};

// ============================================================
// Props
// ============================================================

interface ApprovalQueueProps {
  requests: ApprovalRequestData[];
  showActions?: boolean;
  onRefresh?: () => void;
  /** Draw nothing when the list is empty (the page shows something else above it). */
  hideEmpty?: boolean;
}

// ============================================================
// Component
// ============================================================

export function ApprovalQueue({
  requests: initialRequests,
  showActions = true,
  onRefresh,
  hideEmpty = false,
}: ApprovalQueueProps) {
  const [requests, setRequests] = React.useState(initialRequests);
  const [loadingId, setLoadingId] = React.useState<string | null>(null);
  const [rejectComment, setRejectComment] = React.useState("");

  React.useEffect(() => {
    setRequests(initialRequests);
  }, [initialRequests]);

  async function handleApprove(requestId: string) {
    setLoadingId(requestId);
    const result = await approveRequest(requestId);
    if (result.success) {
      toast.success("Request approved");
      setRequests((prev) => prev.filter((r) => r.id !== requestId));
      onRefresh?.();
    } else {
      toast.error(result.error);
    }
    setLoadingId(null);
  }

  async function handleReject(requestId: string) {
    if (!rejectComment.trim()) {
      toast.error("A comment is required when rejecting");
      return;
    }
    setLoadingId(requestId);
    const result = await rejectRequest(requestId, rejectComment.trim());
    if (result.success) {
      toast.success("Request rejected");
      setRequests((prev) => prev.filter((r) => r.id !== requestId));
      setRejectComment("");
      onRefresh?.();
    } else {
      toast.error(result.error);
    }
    setLoadingId(null);
  }

  function getEntityLabel(request: ApprovalRequestData): string {
    const meta = request.metadata;
    if (!meta) return request.entityId;
    return (
      (meta.name as string) ||
      (meta.eventName as string) ||
      (meta.title as string) ||
      (meta.reference as string) ||
      request.entityId
    );
  }

  if (requests.length === 0) {
    if (hideEmpty) return null;
    return (
      <EmptyState
        icon={<InboxIcon className="size-5" />}
        title="No approval requests"
        description="Nothing in this view right now. A request sent to you for a decision shows up here, and in your notifications."
      />
    );
  }

  // Rows of the page's one list card (the card itself is drawn by the page).
  return (
    <ul className="divide-y divide-[color:var(--look-rule,var(--border))]">
      {requests.map((request) => {
        const chain = request.rule.approverChain;
        const chainLength = chain.length;
        // `currentStep` stores the active step's `order` value, which may be
        // non-contiguous (e.g. [0, 5, 10]). Resolve the human-facing position
        // by matching `order`, not by treating `currentStep` as an array index.
        const stepIdx = chain.findIndex((s) => s.order === request.currentStep);
        const stepPosition = stepIdx >= 0 ? stepIdx + 1 : null;
        const isLoading = loadingId === request.id;

        return (
          <li key={request.id} className="px-[15px] py-3.5 transition-colors hover:bg-[color:var(--look-hover,transparent)] sm:px-[22px]">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
                <div className="flex min-w-0 flex-1 basis-64 items-start gap-[11px]">
                  <Face name={request.submittedBy?.name ?? request.submittedBy?.email ?? "?"} className="max-sm:hidden" />
                  <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant={ENTITY_TYPE_TONE[request.entityType] ?? "grey"} className="text-[11.75px] font-[610] leading-[1.4]">
                      {request.entityType}
                    </Badge>
                    <Link
                      href={`/approvals/${request.id}`}
                      className="truncate text-[13.7px] font-[620] tracking-[-0.012em] text-foreground hover:text-primary hover:underline"
                    >
                      {getEntityLabel(request)}
                    </Link>
                    <ApprovalStatusBadge status={request.status} />
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span>
                      Rule: <span className="font-medium">{request.rule.name}</span>
                    </span>
                    <span>
                      By:{" "}
                      <span className="font-medium">
                        {request.submittedBy?.name ?? request.submittedBy?.email ?? "Unknown"}
                      </span>
                    </span>
                    <span>
                      {format(istWallClock(request.submittedAt), "dd MMM yyyy, HH:mm")}
                    </span>
                    <span className="rounded-[5px] bg-muted px-1.5 py-0.5 font-medium tabular-nums">
                      Step {stepPosition ?? "—"} of {chainLength}
                    </span>
                  </div>
                  </div>
                </div>

                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">
                  {showActions && request.status === "PENDING_APPROVAL" && (
                    <>
                      {/* Quick Approve */}
                      <button
                        type="button"
                        onClick={() => handleApprove(request.id)}
                        disabled={isLoading}
                        className={listToolClass(false, "disabled:pointer-events-none disabled:opacity-50")}
                      >
                        {isLoading ? (
                          <Loader2Icon className="size-4 animate-spin" />
                        ) : (
                          <CheckCircle2Icon className="size-4 text-success" />
                        )}
                        Approve
                      </button>

                      {/* Quick Reject */}
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <button
                            type="button"
                            disabled={isLoading}
                            className={listToolClass(false, "disabled:pointer-events-none disabled:opacity-50")}
                          >
                            <XCircleIcon className="size-4 text-destructive" />
                            Reject
                          </button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Reject approval</AlertDialogTitle>
                            <AlertDialogDescription>
                              Please provide a reason for rejecting this request. This
                              action cannot be undone.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <Textarea
                            placeholder="Reason for rejection..."
                            value={rejectComment}
                            onChange={(e) => setRejectComment(e.target.value)}
                            rows={3}
                          />
                          <AlertDialogFooter>
                            <AlertDialogCancel onClick={() => setRejectComment("")}>
                              Cancel
                            </AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleReject(request.id)}
                              className="bg-destructive text-white hover:bg-destructive/90"
                              disabled={!rejectComment.trim()}
                            >
                              Reject
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </>
                  )}

                  {/* View Detail */}
                  <Link href={`/approvals/${request.id}`} className={listToolClass()}>
                    <EyeIcon className="size-4 text-muted-foreground" aria-hidden />
                    Open
                  </Link>
                </div>
              </div>
          </li>
        );
      })}
    </ul>
  );
}

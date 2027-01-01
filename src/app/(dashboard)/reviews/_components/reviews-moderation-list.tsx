"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CheckCircle2,
  XCircle,
  MessageSquare,
  Star,
  Send,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { LOOK_CARD } from "@/lib/ui/workspace-look";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { TabsContent } from "@/components/ui/tabs";
import { RememberedTabs } from "@/components/view-memory/remembered-tabs";
import { StarRating } from "@/components/shared/star-rating";
import { ReviewCard } from "@/components/shared/review-card";
import { approveReview, respondToReview } from "@/actions/review.actions";
import { formatDate } from "@/lib/utils";
import { useRememberedState } from "@/hooks/use-remembered-state";
import { ListCard, ListSearch, ListTabsList, ListTabsTrigger, ListToolbar } from "@/components/ui/list-card";

// ============================================================
// Types
// ============================================================

type ReviewRow = {
  id: string;
  rating: number;
  title: string | null;
  content: string;
  isPublic: boolean;
  isApproved: boolean;
  response: string | null;
  respondedAt: string | Date | null;
  createdAt: string | Date;
  contact: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
  };
  booking: {
    id: string;
    bookingNumber: string;
    eventName: string;
    date: string | Date | null;
  };
};

interface ReviewsModerationListProps {
  reviews: ReviewRow[];
  stats: {
    average: number;
    total: number;
    distribution: Record<number, number>;
  };
}

// ============================================================
// Reviews Moderation List
// ============================================================

export function ReviewsModerationList({
  reviews,
  stats,
}: ReviewsModerationListProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useRememberedState("reviews-moderation-list:search", "");
  const [respondDialogOpen, setRespondDialogOpen] = React.useState(false);
  const [selectedReview, setSelectedReview] = React.useState<ReviewRow | null>(
    null
  );
  const [responseText, setResponseText] = React.useState("");
  const [isPending, setIsPending] = React.useState(false);

  // Filter reviews by search
  const filterReviews = (list: ReviewRow[]) => {
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter(
      (r) =>
        (r.title && r.title.toLowerCase().includes(q)) ||
        r.content.toLowerCase().includes(q) ||
        r.contact.firstName.toLowerCase().includes(q) ||
        r.contact.lastName.toLowerCase().includes(q) ||
        r.booking.eventName.toLowerCase().includes(q)
    );
  };

  const pendingReviews = filterReviews(reviews.filter((r) => !r.isApproved));
  const approvedReviews = filterReviews(reviews.filter((r) => r.isApproved));

  // Approve / Reject handler
  const handleApprove = async (id: string, approved: boolean) => {
    setIsPending(true);
    try {
      const result = await approveReview(id, approved);
      if (result.success) {
        toast.success(approved ? "Review approved" : "Review rejected");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update review");
    } finally {
      setIsPending(false);
    }
  };

  // Respond handler
  const handleRespond = async () => {
    if (!selectedReview || !responseText.trim()) return;
    setIsPending(true);
    try {
      const result = await respondToReview(selectedReview.id, {
        response: responseText,
      });
      if (result.success) {
        toast.success("Response submitted");
        setRespondDialogOpen(false);
        setResponseText("");
        setSelectedReview(null);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to submit response");
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Rating Summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatTile
          label="Average rating"
          value={stats.average ? stats.average.toFixed(1) : "—"}
          sub="out of 5 stars"
        />
        <StatTile
          label="Total reviews"
          value={stats.total}
          sub="all time"
        />
        <StatTile
          label="Pending moderation"
          value={pendingReviews.length}
          sub="awaiting review"
        />
        <div className={`${LOOK_CARD} p-4 sm:p-5`}>
            <p className="mb-2 text-[13px] font-[560] text-[color:var(--look-label,var(--muted-foreground))]">
              Rating distribution
            </p>
            <div className="space-y-1">
              {[5, 4, 3, 2, 1].map((star) => {
                const count = stats.distribution[star] ?? 0;
                const pct = stats.total > 0 ? (count / stats.total) * 100 : 0;
                return (
                  <div key={star} className="flex items-center gap-2 text-xs">
                    <span
                      className="w-4 text-right font-medium tabular-nums text-foreground"
                    >
                      {star}
                    </span>
                    <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-[#f1ecee] dark:bg-white/10">
                      <div
                        className="h-full rounded-full bg-[#d99225] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-6 text-right tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>
        </div>
      </div>

      {/* Tabs */}
      <RememberedTabs
        name="reviews-moderation-list:status-tab"
        values={["pending", "approved"]}
        defaultValue="pending"
      >
        <ListCard>
        <ListTabsList aria-label="Reviews by status">
          <ListTabsTrigger value="pending" count={pendingReviews.length > 0 ? pendingReviews.length : null}>
            Pending
          </ListTabsTrigger>
          <ListTabsTrigger value="approved" count={approvedReviews.length > 0 ? approvedReviews.length : null}>
            Approved
          </ListTabsTrigger>
        </ListTabsList>
        <ListToolbar>
          <ListSearch
            placeholder="Search reviews by name, event or content"
            aria-label="Search reviews"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </ListToolbar>
        <div className="border-t border-border pt-4 md:p-[18px]">
        <TabsContent value="pending" className="space-y-4">
          {pendingReviews.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 />}
              tone="success"
              title="All caught up"
              description="No reviews are waiting for a decision. New ones show here before they go public."
            />
          ) : (
            pendingReviews.map((review) => (
              <div key={review.id} className="space-y-2">
                <ReviewCard review={review} showModeration />
                <div className="flex items-center gap-2 pl-5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 border-[#bfe3d6] text-[#166650] hover:bg-[#e2f3ed] hover:text-[#166650] dark:border-[#249a77]/40 dark:text-[#8fdcc3] dark:hover:bg-[#249a77]/20"
                    disabled={isPending}
                    onClick={() => handleApprove(review.id, true)}
                  >
                    <CheckCircle2 className="size-3.5" />
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 border-[#f3c9cf] text-[#a92c3d] hover:bg-[#ffeded] hover:text-[#a92c3d] dark:border-[#df596e]/40 dark:text-[#f5a9b4] dark:hover:bg-[#df596e]/20"
                    disabled={isPending}
                    onClick={() => handleApprove(review.id, false)}
                  >
                    <XCircle className="size-3.5" />
                    Reject
                  </Button>
                  <Dialog
                    open={respondDialogOpen && selectedReview?.id === review.id}
                    onOpenChange={(open) => {
                      setRespondDialogOpen(open);
                      if (!open) {
                        setSelectedReview(null);
                        setResponseText("");
                      }
                    }}
                  >
                    <DialogTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => {
                          setSelectedReview(review);
                          setResponseText(review.response ?? "");
                        }}
                      >
                        <MessageSquare className="size-3.5" />
                        Respond
                      </Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>Respond to review</DialogTitle>
                        <DialogDescription>
                          Write a management response to{" "}
                          {review.contact.firstName}&apos;s review.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-3 py-2">
                        <div className="rounded-lg bg-muted/50 p-3 text-sm text-foreground/80">
                          <div className="mb-1 flex items-center gap-2">
                            <StarRating rating={review.rating} size="sm" />
                            <span className="font-medium">
                              {review.contact.firstName}{" "}
                              {review.contact.lastName}
                            </span>
                          </div>
                          <p className="line-clamp-3">{review.content}</p>
                        </div>
                        <Textarea
                          placeholder="Write your response..."
                          value={responseText}
                          onChange={(e) => setResponseText(e.target.value)}
                          rows={4}
                        />
                      </div>
                      <DialogFooter>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setRespondDialogOpen(false)}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          className="gap-1.5"
                          disabled={isPending || !responseText.trim()}
                          onClick={handleRespond}
                        >
                          <Send className="size-3.5" />
                          Submit response
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
              </div>
            ))
          )}
        </TabsContent>

        <TabsContent value="approved" className="space-y-4">
          {approvedReviews.length === 0 ? (
            <EmptyState
              icon={<Star />}
              title="No approved reviews"
              description="Approve a review on the Pending tab and it shows here and in the customer app."
            />
          ) : (
            approvedReviews.map((review) => (
              <div key={review.id} className="space-y-2">
                <ReviewCard review={review} showModeration />
                <div className="flex items-center gap-2 pl-5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 border-[#f3c9cf] text-[#a92c3d] hover:bg-[#ffeded] hover:text-[#a92c3d] dark:border-[#df596e]/40 dark:text-[#f5a9b4] dark:hover:bg-[#df596e]/20"
                    disabled={isPending}
                    onClick={() => handleApprove(review.id, false)}
                  >
                    <XCircle className="size-3.5" />
                    Revoke approval
                  </Button>
                  {!review.response && (
                    <Dialog
                      open={
                        respondDialogOpen && selectedReview?.id === review.id
                      }
                      onOpenChange={(open) => {
                        setRespondDialogOpen(open);
                        if (!open) {
                          setSelectedReview(null);
                          setResponseText("");
                        }
                      }}
                    >
                      <DialogTrigger asChild>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          onClick={() => {
                            setSelectedReview(review);
                            setResponseText("");
                          }}
                        >
                          <MessageSquare className="size-3.5" />
                          Respond
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Respond to review</DialogTitle>
                          <DialogDescription>
                            Write a management response to{" "}
                            {review.contact.firstName}&apos;s review.
                          </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-3 py-2">
                          <div className="rounded-lg bg-muted/50 p-3 text-sm text-foreground/80">
                            <div className="mb-1 flex items-center gap-2">
                              <StarRating rating={review.rating} size="sm" />
                              <span className="font-medium">
                                {review.contact.firstName}{" "}
                                {review.contact.lastName}
                              </span>
                            </div>
                            <p className="line-clamp-3">{review.content}</p>
                          </div>
                          <Textarea
                            placeholder="Write your response..."
                            value={responseText}
                            onChange={(e) => setResponseText(e.target.value)}
                            rows={4}
                          />
                        </div>
                        <DialogFooter>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setRespondDialogOpen(false)}
                          >
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            className="gap-1.5"
                            disabled={isPending || !responseText.trim()}
                            onClick={handleRespond}
                          >
                            <Send className="size-3.5" />
                            Submit response
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                  )}
                </div>
              </div>
            ))
          )}
        </TabsContent>
        </div>
        </ListCard>
      </RememberedTabs>
    </div>
  );
}

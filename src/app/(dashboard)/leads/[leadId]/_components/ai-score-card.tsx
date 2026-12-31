"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { SparklesIcon, RefreshCwIcon, ChevronDownIcon } from "lucide-react";
import { toast } from "sonner";
import { formatIstDate, formatIstTime } from "@/lib/crm/follow-up-time";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { aiScoreLead } from "@/actions/ai.actions";

// ============================================================
// AI Score Card Props
// ============================================================

interface AIScoreCardProps {
  leadId: string;
  aiScore: number | null;
  aiScoreReason: string | null;
  aiScoredAt: string | null;
}

// ============================================================
// AI Score Card Component
// ============================================================

export function AIScoreCard({
  leadId,
  aiScore,
  aiScoreReason,
  aiScoredAt,
}: AIScoreCardProps) {
  const [loading, setLoading] = React.useState(false);
  const router = useRouter();
  // The analysis is often a long essay: show its first three lines, with a
  // toggle for the rest. Short ones show whole, with no toggle.
  const [showAnalysis, setShowAnalysis] = React.useState(false);
  const analysisId = React.useId();
  const analysisLong = !!aiScoreReason && (aiScoreReason.length > 220 || aiScoreReason.split("\n").length > 3);

  async function handleRescore() {
    setLoading(true);
    try {
      const result = await aiScoreLead(leadId);
      if (result.success) {
        toast.success("AI score updated successfully");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to score lead with AI");
    } finally {
      setLoading(false);
    }
  }

  const scoreColor =
    aiScore !== null && aiScore >= 70
      ? "text-success"
      : aiScore !== null && aiScore >= 40
        ? "text-warning"
        : "text-destructive";

  const badgeColor =
    aiScore !== null && aiScore >= 70
      ? "bg-success/10 text-success border-success/20"
      : aiScore !== null && aiScore >= 40
        ? "bg-warning/10 text-warning border-warning/20"
        : "bg-destructive/10 text-destructive border-destructive/20";

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2 text-base">
          <SparklesIcon className="size-4" />
          AI Insight
        </CardTitle>
        <Button
          size="sm"
          variant="outline"
          onClick={handleRescore}
          disabled={loading}
        >
          <RefreshCwIcon className={cn("mr-2 size-3.5", loading && "animate-spin")} />
          {loading ? "Scoring..." : aiScore !== null ? "Rescore" : "Score Now"}
        </Button>
      </CardHeader>
      <CardContent>
        {aiScore !== null ? (
          <>
            <div className="flex items-baseline gap-2">
              <span className={cn("numeric text-4xl font-bold tracking-[-0.03em]", scoreColor)}>
                {aiScore}
              </span>
              <span className="numeric text-sm text-muted-foreground">/ 100</span>
              <Badge
                variant="outline"
                className={cn("ml-auto border font-medium", badgeColor)}
              >
                {aiScore >= 70
                  ? "High Priority"
                  : aiScore >= 40
                    ? "Medium Priority"
                    : "Low Priority"}
              </Badge>
            </div>

            <p className="mt-2 text-body text-muted-foreground">
              Advisory assessment only — the rule-based{" "}
              <span className="font-medium">Lead Score</span> below is what drives
              prioritisation and sorting.
            </p>

            {aiScoredAt && (
              <p className="numeric mt-2 text-meta text-muted-foreground">
                {/* India time on the server and in the browser alike: the server
                    runs in UTC, and a time worked out on each side's own clock
                    made the two disagree when the page loaded. */}
                Last scored {formatIstDate(new Date(aiScoredAt))}, {formatIstTime(new Date(aiScoredAt))}
              </p>
            )}

            {aiScoreReason && (
              <>
                <Separator className="my-4" />
                <div>
                  <p className="mb-2 text-meta font-medium uppercase tracking-wide text-muted-foreground">
                    AI Analysis
                  </p>
                  <p
                    id={analysisId}
                    className={cn(
                      "whitespace-pre-wrap text-body leading-relaxed text-muted-foreground",
                      analysisLong && !showAnalysis && "line-clamp-3",
                    )}
                  >
                    {aiScoreReason}
                  </p>
                  {analysisLong && (
                    <Button
                      type="button"
                      size="sm"
                      variant="link"
                      className="mt-1 h-auto px-0 py-1"
                      aria-expanded={showAnalysis}
                      aria-controls={analysisId}
                      onClick={() => setShowAnalysis((v) => !v)}
                    >
                      {showAnalysis ? "Show less" : "Show full analysis"}
                      <ChevronDownIcon className={cn("size-3.5 transition-transform", showAnalysis && "rotate-180")} aria-hidden />
                    </Button>
                  )}
                </div>
              </>
            )}
          </>
        ) : (
          <EmptyState
            className="py-8"
            icon={<SparklesIcon />}
            title="No AI score yet"
            description="Run Score Now to generate an AI-powered read on how likely this enquiry is to close."
          />
        )}
      </CardContent>
    </Card>
  );
}

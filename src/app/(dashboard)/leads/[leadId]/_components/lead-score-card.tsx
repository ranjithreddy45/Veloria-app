"use client";

// ============================================================
// LeadScoreCard — the rule-based Lead Score (the authoritative one) on the
// lead page. Same figure, bar and factors as before; the factors that apply
// are listed, and the ones that don't (shown struck through, which made most
// of the card read as crossed-out noise) sit behind "Show all factors".
// The page computes the breakdown (calculateLeadScoreWithBreakdown) and
// passes it in, so nothing about the score itself changes here.
// ============================================================

import * as React from "react";
import { ChevronDownIcon, TrendingUpIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

export interface LeadScoreFactor {
  label: string;
  points: number;
  applied: boolean;
}

export function LeadScoreCard({ total, factors }: { total: number; factors: LeadScoreFactor[] }) {
  const [showAll, setShowAll] = React.useState(false);
  const listId = React.useId();

  const scoreColor = total >= 70 ? "text-success" : total >= 40 ? "text-warning" : "text-destructive";
  const progressColor =
    total >= 70 ? "[&>div]:bg-success" : total >= 40 ? "[&>div]:bg-warning" : "[&>div]:bg-destructive";

  const applied = factors.filter((f) => f.applied);
  const notApplied = factors.length - applied.length;
  const shown = showAll ? factors : applied;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-col gap-0.5 text-base">
          <span className="flex items-center gap-2">
            <TrendingUpIcon className="size-4" />
            Lead Score
          </span>
          <span className="text-muted-foreground text-xs font-normal">
            Authoritative — used for prioritisation &amp; sorting
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-baseline gap-2">
          <span className={cn("numeric text-4xl font-bold tracking-[-0.03em]", scoreColor)}>{total}</span>
          <span className="numeric text-sm text-muted-foreground">/ 100</span>
        </div>
        <Progress value={total} className={cn("mt-3 h-2", progressColor)} />

        <Separator className="my-4" />

        <div className="space-y-2">
          <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">Score Breakdown</p>
          <div id={listId} className="space-y-2">
            {shown.length === 0 && (
              <p className="text-sm text-muted-foreground">No scoring factor applies to this lead yet.</p>
            )}
            {shown.map((factor, i) => (
              <div key={`${factor.label}-${i}`} className="flex items-center justify-between gap-3 text-sm">
                <span className={cn(factor.applied ? "text-foreground" : "text-muted-foreground line-through")}>
                  {factor.label}
                </span>
                <span
                  className={cn(
                    "numeric shrink-0 font-medium",
                    factor.applied
                      ? factor.points > 0
                        ? "text-success"
                        : "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {factor.applied ? (factor.points > 0 ? `+${factor.points}` : factor.points) : "--"}
                </span>
              </div>
            ))}
          </div>
          {notApplied > 0 && (
            <Button
              type="button"
              size="sm"
              variant="link"
              className="h-auto px-0 py-1"
              aria-expanded={showAll}
              aria-controls={listId}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Show applied factors only" : `Show all factors (${notApplied} not applied)`}
              <ChevronDownIcon className={cn("size-3.5 transition-transform", showAll && "rotate-180")} aria-hidden />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

"use client";

import * as React from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  ArrowRightIcon,
  SparklesIcon,
  TrendingUpIcon,
  RefreshCwIcon,
  Loader2Icon,
  WandSparklesIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import { dayKeyToDate, istDayKey } from "@/lib/crm/ist-month";
import { formatINR } from "@/lib/utils";
import { INDIA_TZ } from "@/lib/india-time";
import {
  computeReallocationRun,
  getReallocationPreview,
} from "@/actions/channel-reallocation.actions";
import type {
  ReallocationRunView,
  ReallocationRangeParams,
} from "@/schemas/channel-reallocation.schema";

// ============================================================
// Reallocate Spend panel — prescriptive ad-spend recommendations.
// ------------------------------------------------------------
// Renders the last persisted ChannelReallocationRun instantly (initialRun
// from the server page; no fetch on first paint). A date range + "segment by
// event type" toggle drives a live, un-persisted preview (getReallocationPreview).
// canManage users can persist a fresh snapshot via "Recompute"
// (computeReallocationRun). Recommendations are ADVISORY — no spend moves.
// ============================================================

// A figure or a suggestion inside the card: a hairline box, flat.
const FIGURE_BOX = "min-w-0 rounded-[10px] border border-[color:var(--look-rule,var(--border))] px-3.5 py-3";
const FIGURE = "mt-1 text-[19px] font-[700] leading-tight tracking-[-0.03em] tabular-nums";

interface ReallocationPanelProps {
  initialRun: ReallocationRunView | null;
  canManage: boolean;
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: INDIA_TZ,
  });
}

function fmtDay(iso: string): string {
  return format(dayKeyToDate(istDayKey(iso)), "d MMM yyyy");
}

export function ReallocationPanel({
  initialRun,
  canManage,
}: ReallocationPanelProps) {
  const [run, setRun] = React.useState<ReallocationRunView | null>(initialRun);
  const [isPreview, setIsPreview] = React.useState(false);
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [segmentByEventType, setSegmentByEventType] = React.useState(false);
  const [isPending, startTransition] = React.useTransition();

  function params(): ReallocationRangeParams {
    return {
      from: from || undefined,
      to: to || undefined,
      segmentByEventType: segmentByEventType || undefined,
    };
  }

  function runPreview() {
    startTransition(async () => {
      const res = await getReallocationPreview(params());
      if (res.success) {
        setRun(res.data);
        setIsPreview(true);
      } else {
        toast.error(res.error ?? "Failed to preview reallocation plan");
      }
    });
  }

  function recompute() {
    startTransition(async () => {
      const res = await computeReallocationRun(params());
      if (res.success) {
        setRun(res.data);
        setIsPreview(false);
        toast.success("Reallocation plan saved.");
      } else {
        toast.error(res.error ?? "Failed to recompute reallocation plan");
      }
    });
  }

  const recs = run?.recommendations ?? [];
  const hasRecs = recs.length > 0;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <WandSparklesIcon className="size-[18px] text-primary" aria-hidden />
            Reallocate spend
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Prescriptive shifts from low-ROAS to high-ROAS channels.{" "}
            {run
              ? isPreview
                ? "Live preview — not saved."
                : `As of last nightly rollup · ${fmtDateTime(run.createdAt)}`
              : "No plan computed yet."}
          </p>
          {run && (
            <p className="text-xs text-muted-foreground">
              Based on leads that closed from {fmtDay(run.periodStart)} to {fmtDay(run.periodEnd)}, whenever they came
              in. Spend is for all time, not only these dates.
            </p>
          )}
        </div>
        <Badge variant="grey" className="shrink-0 self-start">
          Advisory · no spend is moved automatically
        </Badge>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Headline projections */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className={FIGURE_BOX}>
            <p className="text-[12px] font-medium text-muted-foreground">
              Projected booking lift
            </p>
            <p className={`${FIGURE} flex items-center gap-1 text-[#166650] dark:text-[#8fdcc3]`}>
              <SparklesIcon className="size-4" aria-hidden />+{run?.projectedBookingLift ?? 0}
            </p>
          </div>
          <div className={FIGURE_BOX}>
            <p className="text-[12px] font-medium text-muted-foreground">
              Projected ROAS lift
            </p>
            <p className={`${FIGURE} flex items-center gap-1 text-primary`}>
              <TrendingUpIcon className="size-4" aria-hidden />+
              {(run?.projectedRoasLift ?? 0).toFixed(2)}×
            </p>
          </div>
          <div className={`col-span-2 sm:col-span-1 ${FIGURE_BOX}`}>
            <p className="text-[12px] font-medium text-muted-foreground">
              Spend in scope
            </p>
            <p className={`${FIGURE} text-foreground`}>
              {formatINR(run?.totalSpend ?? 0)}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor="realloc-from" className="block text-[12px] font-medium text-muted-foreground">From</label>
            <Input
              id="realloc-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-[150px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="realloc-to" className="block text-[12px] font-medium text-muted-foreground">To</label>
            <Input
              id="realloc-to"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-[150px]"
            />
          </div>
          <div className="flex min-h-10 items-center gap-2">
            <Switch
              id="segment-by-event"
              checked={segmentByEventType}
              onCheckedChange={setSegmentByEventType}
            />
            <label
              htmlFor="segment-by-event"
              className="text-xs font-medium text-muted-foreground"
            >
              Segment by event type
            </label>
          </div>
          <Button
            variant="outline"
            onClick={runPreview}
            disabled={isPending}
            className="h-10"
          >
            {isPending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
            Preview
          </Button>
          {canManage && (
            <Button onClick={recompute} disabled={isPending} className="h-10">
              {isPending ? (
                <Loader2Icon className="mr-2 size-4 animate-spin" />
              ) : (
                <RefreshCwIcon className="mr-2 size-4" />
              )}
              Recompute
            </Button>
          )}
        </div>

        {/* Recommendation cards */}
        {!hasRecs ? (
          <p className="rounded-[10px] border border-dashed border-border px-4 py-8 text-center text-[13px] text-muted-foreground">
            No reallocation recommended right now. Either every funded channel is
            already efficient, or there isn&apos;t enough won-lead signal to act on.
          </p>
        ) : (
          <ul className="space-y-3">
            {recs.map((r) => (
              <li
                key={r.id}
                className={`${FIGURE_BOX} py-3.5`}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                  <span>Shift</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {formatINR(r.shiftAmount)}
                  </span>
                  <span className="text-muted-foreground">from</span>
                  <Badge variant="grey">{r.fromChannel}</Badge>
                  <ArrowRightIcon className="size-4 text-muted-foreground" />
                  <Badge variant="teal">{r.toChannel}</Badge>
                  {r.segment && (
                    <Badge variant="blue">{r.segment}</Badge>
                  )}
                  <span className="ml-auto font-semibold text-[#166650] dark:text-[#8fdcc3]">
                    +{r.expectedBookingDelta} booking
                    {r.expectedBookingDelta === 1 ? "" : "s"}
                  </span>
                </div>
                {r.rationale && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {r.rationale}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}

        {run?.notes && (
          <p className="text-xs text-muted-foreground">{run.notes}</p>
        )}
      </CardContent>
    </Card>
  );
}

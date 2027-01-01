"use client";

import React, { useMemo } from "react";
import { useDroppable } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LOOK_COUNT, LOOK_COUNT_OFF, LOOK_LANE_HEAD } from "@/lib/ui/workspace-look";
import { cn } from "@/lib/utils";
import { DealCard } from "./deal-card";
import { AddDealDialog } from "./add-deal-dialog";
import type { PipelineStageData, DealItem } from "./pipeline-board";

// ============================================================
// Indian Currency Formatting
// ============================================================

function formatIndianCurrency(value: number): string {
  if (value >= 10000000) {
    return `${(value / 10000000).toFixed(1)}Cr`;
  }
  if (value >= 100000) {
    return `${(value / 100000).toFixed(1)}L`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}K`;
  }
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
  }).format(value);
}

// ============================================================
// Props
// ============================================================

interface PipelineColumnProps {
  stage: PipelineStageData;
  deals: DealItem[];
  isActive?: boolean;
  onDealCreated: () => void;
  onDealUpdated: () => void;
  onDealDeleted: () => void;
}

// ============================================================
// Component
// ============================================================

export function PipelineColumn({
  stage,
  deals,
  isActive,
  onDealCreated,
  onDealUpdated,
  onDealDeleted,
}: PipelineColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: stage.id,
    data: {
      type: "stage",
      stageId: stage.id,
    },
  });

  const dealIds = useMemo(() => deals.map((d) => d.id), [deals]);

  const totalValue = useMemo(
    () => deals.reduce((sum, d) => sum + Number(d.value), 0),
    [deals]
  );

  // Probability-weighted forecast for this stage (open stages only).
  const weightedValue = useMemo(
    () =>
      stage.isWonStage || stage.isLostStage
        ? 0
        : deals.reduce((sum, d) => sum + Number(d.value) * ((d.probability ?? 0) / 100), 0),
    [deals, stage.isWonStage, stage.isLostStage]
  );

  const [addDialogOpen, setAddDialogOpen] = React.useState(false);

  return (
    <div
      className={cn(
        // The design's lane: a quiet grey column with a thin top edge in the stage's colour.
        "flex h-full w-[284px] min-w-[284px] flex-col rounded-[14px] border-t-[3px] bg-[#eeecec] transition-colors dark:bg-white/[0.045]",
        isOver && "bg-primary/[0.07] dark:bg-primary/15",
        isActive && "ring-1 ring-primary/20"
      )}
      style={{ borderTopColor: stage.color }}
    >
      {/* Lane heading: the name and the count, then the money in this stage. */}
      <div className="px-[14px] pb-1.5 pt-3">
        <div className={LOOK_LANE_HEAD}>
          <h3 className="truncate text-[13.5px] font-[650] leading-snug tracking-[-0.01em]">{stage.name}</h3>
          <span className={cn(LOOK_COUNT, LOOK_COUNT_OFF)}>{deals.length}</span>
        </div>
        <p className="mt-1.5 px-[3px] text-[13.5px] font-[650] tabular-nums tracking-[-0.01em] text-foreground">
          ₹{formatIndianCurrency(totalValue)}
        </p>
        <p className="mt-0.5 min-h-[17px] px-[3px] text-[11.5px] tabular-nums text-muted-foreground">
          {weightedValue > 0 ? (
            <span title="Each deal's value × its chance of closing">
              ₹{formatIndianCurrency(Math.round(weightedValue))} weighted
            </span>
          ) : null}
        </p>
      </div>

      {/* Deal Cards Container */}
      <div
        ref={setNodeRef}
        className="flex flex-1 flex-col gap-[10px] overflow-y-auto px-[11px] pb-[11px] pt-1"
      >
        <SortableContext items={dealIds} strategy={verticalListSortingStrategy}>
          {deals.map((deal) => (
            <DealCard
              key={deal.id}
              deal={deal}
              onDealUpdated={onDealUpdated}
              onDealDeleted={onDealDeleted}
            />
          ))}
        </SortableContext>

        {deals.length === 0 && (
          <div className="flex flex-1 items-start px-[3px] pt-1">
            <p className="text-[12.5px] leading-snug text-muted-foreground">
              No deals at this stage. Drag one here{stage.isWonStage || stage.isLostStage ? "." : ", or add a new deal."}
            </p>
          </div>
        )}
      </div>

      {/* The page's create action. It lives here, not in the header, because a
          deal is filed into THIS stage (AddDealDialog's stageId), the Pipeline
          exception to design rule R6 recorded above the header cluster in
          pipeline/page.tsx. Keep the label "New deal" in sentence case, and do
          not add a header pill that repeats it (R8). Won and lost stages are
          outcomes a deal is moved into, so they get no create. */}
      {!stage.isWonStage && !stage.isLostStage && (
        <div className="px-[11px] pb-[11px]">
          <Button
            variant="ghost"
            size="sm"
            className="h-10 w-full justify-start gap-2 rounded-[10px] text-[13px] font-semibold text-muted-foreground hover:bg-card hover:text-primary"
            onClick={() => setAddDialogOpen(true)}
          >
            <Plus className="size-4" />
            New deal
          </Button>
        </div>
      )}

      <AddDealDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        stageId={stage.id}
        stageName={stage.name}
        onDealCreated={onDealCreated}
      />
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import {
  ACQ_DEAL_STAGE,
  ACQ_DEAL_STAGE_LABEL,
  ACQ_DEAL_MODEL_LABEL,
  type AcqDealModel,
  type AcqDealStage,
} from "@/lib/acq/constants";
import { Face } from "@/components/ui/list-card";
import { cn } from "@/lib/utils";
import { LOOK_BOARD, LOOK_COUNT, LOOK_COUNT_OFF, LOOK_LANE, LOOK_LANE_EDGES, LOOK_LANE_HEAD, LOOK_TICKET } from "@/lib/ui/workspace-look";

export interface AcqDealCard {
  id: string;
  name: string;
  stage: AcqDealStage;
  propertyName: string;
  locality: string;
  city?: string | null;
  model: string | null;
  evalScore: number | string | null;
  ownerName: string;
  projectedFeeValue?: number | string | null;
  updatedAt?: string | null;
  seatingTheatre?: number | null;
  seatingFloating?: number | null;
  banquetSizeSft?: number | null;
  bdExecutive?: { id: string; name: string | null } | null;
}

// Columns: every stage except LOST (WON and ON_HOLD are shown).
const BOARD_STAGES = ACQ_DEAL_STAGE.filter(
  (s): s is AcqDealStage => s !== "LOST"
);

export function DealBoard({ deals }: { deals: AcqDealCard[] }) {
  const router = useRouter();

  const byStage = new Map<AcqDealStage, AcqDealCard[]>();
  for (const stage of BOARD_STAGES) byStage.set(stage, []);
  for (const deal of deals) {
    const bucket = byStage.get(deal.stage);
    if (bucket) bucket.push(deal);
  }

  return (
    <div className={LOOK_BOARD}>
      {BOARD_STAGES.map((stage, i) => {
        const items = byStage.get(stage) ?? [];
        return (
          <section key={stage} aria-label={ACQ_DEAL_STAGE_LABEL[stage]} className={cn(LOOK_LANE, LOOK_LANE_EDGES[i % LOOK_LANE_EDGES.length])}>
            <h3 className={LOOK_LANE_HEAD}>
              {ACQ_DEAL_STAGE_LABEL[stage]}
              <span className={cn(LOOK_COUNT, LOOK_COUNT_OFF)}>{items.length}</span>
            </h3>

            {items.length === 0 && <p className="px-[3px] text-[13px] text-muted-foreground">No deals</p>}
            {items.map((deal) => {
              const score = deal.evalScore == null || deal.evalScore === "" ? null : Number(deal.evalScore);
              const owner = deal.ownerName ?? "—";
              const bdExec = deal.bdExecutive?.name ?? "Unassigned";
              const facts = [
                // Label map, so REVENUE_MARGIN reads "Revenue Margin".
                (deal.model && ACQ_DEAL_MODEL_LABEL[deal.model as AcqDealModel]) ?? deal.model ?? null,
                score != null ? `Score ${score}` : null,
                deal.seatingTheatre || deal.seatingFloating ? `${Math.max(deal.seatingTheatre ?? 0, deal.seatingFloating ?? 0)} seats` : null,
                deal.banquetSizeSft ? `${deal.banquetSizeSft.toLocaleString("en-IN")} sqft` : null,
              ].filter(Boolean);
              return (
                <button key={deal.id} type="button" onClick={() => router.push(`/bd/deals/${deal.id}`)} className={LOOK_TICKET}>
                  <span className="text-[12px] font-[480] text-[#8a5368] dark:text-primary">{deal.locality}</span>
                  <strong className="text-[15px] font-[650] leading-snug tracking-[-0.02em] text-foreground">{deal.propertyName}</strong>
                  {facts.length > 0 && <span className="text-[12px] text-muted-foreground">{facts.join(" · ")}</span>}
                  <span className="mt-1.5 flex w-full items-center gap-[7px] border-t border-[color:var(--look-rule,var(--border))] pt-2.5 text-[12px] font-[480] text-muted-foreground">
                    <Face name={bdExec === "Unassigned" ? null : bdExec} seed={deal.bdExecutive?.id} className="size-6 text-[10px]" />
                    <span className="min-w-0 truncate">{bdExec}</span>
                    <span className="ml-auto min-w-0 truncate pl-2">Owner: {owner}</span>
                  </span>
                </button>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

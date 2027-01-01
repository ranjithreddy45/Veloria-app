"use client";

import { ChefHat } from "lucide-react";

import { StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { formatINR } from "@/lib/utils";
import type { KitchenPlanRowDTO } from "@/actions/kitchen.actions";
import { STATUS_LABEL, statusHue, fmtEventDate } from "./kitchen-format";
import { ListBody, ListCard, ListTab, ListTabs } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowChevron } from "@/components/ui/table";

// The "New plan" create action lives in the page header's action cluster
// (kitchen/page.tsx, NewKitchenPlanDialog); this component is the list.
export function KitchenList({
  plans,
  canWrite,
}: {
  plans: KitchenPlanRowDTO[];
  /** kitchen:write. Only changes the empty-state copy here. */
  canWrite: boolean;
}) {
  const active = plans.filter((p) => p.status !== "COMPLETED").length;
  const totalEst = plans.reduce((a, p) => a + p.estFoodCost, 0);
  const coversTotal = plans.reduce((a, p) => a + p.covers, 0);
  const avgPerCover = coversTotal > 0 ? totalEst / coversTotal : 0;

  return (
    <div className="flex flex-col gap-5">
      <MetricStrip>
        <StatTile label="Active plans" value={active} sub="Not completed yet" />
        <StatTile label="Total plans" value={plans.length} sub={`${coversTotal.toLocaleString("en-IN")} covers in all`} />
        <StatTile label="Total est. food cost" value={formatINR(totalEst)} sub="All plans" />
        <StatTile label="Avg cost / cover" value={formatINR(avgPerCover)} sub="Estimate" />
      </MetricStrip>

      <ListCard>
        <ListTabs label="Production plans">
          <ListTab active count={plans.length}>
            Production plans
          </ListTab>
        </ListTabs>
        <ListBody>

          {plans.length === 0 ? (
            <EmptyState
              icon={<ChefHat className="size-6" />}
              title="No kitchen plans yet"
              description={
                canWrite
                  ? "A kitchen plan lists what to cook for an event and what it costs. Use New plan above and pick a confirmed event to start."
                  : "No kitchen plans have been made yet. They show here once the kitchen team adds one."
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Covers</TableHead>
                  <TableHead className="text-right">Est. food cost</TableHead>
                  <TableHead className="text-right">Cost / cover</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-[34px]"><span className="sr-only">Open</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {plans.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <RowTitle
                        href={`/kitchen/${p.id}`}
                        sub={`${p.itemCount} item${p.itemCount === 1 ? "" : "s"}`}
                      >
                        {p.eventName ?? "Untitled event"}
                      </RowTitle>
                    </TableCell>
                    <TableCell>{fmtEventDate(p.eventDate)}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.covers}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <b>{formatINR(p.estFoodCost)}</b>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatINR(p.perCoverCost)}</TableCell>
                    <TableCell>
                      <StatusPill label={STATUS_LABEL[p.status] ?? p.status} hue={statusHue(p.status)} size="xs" />
                    </TableCell>
                    <TableRowChevron href={`/kitchen/${p.id}`} label={`Open ${p.eventName ?? "the plan"}`} />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ListBody>
      </ListCard>
    </div>
  );
}

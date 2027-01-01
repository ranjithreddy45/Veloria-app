"use client";

import * as React from "react";
import {
  Boxes, Building2, CalendarRange,
} from "lucide-react";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ListBody, ListCard, ListTabsList, ListTabsTrigger } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { LOOK_CARD_TITLE } from "@/lib/ui/workspace-look";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, RowTitle } from "@/components/ui/table";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/ui/stat-tile";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { formatINR } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { AddAssetDialog } from "./add-asset-dialog";
import { RunDepreciationButton } from "./run-depreciation-button";
import { HEAD_BUTTONS } from "@/app/(dashboard)/finance/_lib/look";

export interface AssetRow {
  id: string;
  name: string;
  category: string | null;
  cost: number;
  salvageValue: number;
  purchaseDate: string;
  usefulLifeMonths: number;
  method: string;
  accumulatedDep: number;
  netBookValue: number;
  status: string;
  venueId: string | null;
}

export interface VenuePnl { venueId: string; income: number; expense: number; net: number }
export interface EventPnl { eventId: string; income: number; expense: number; net: number }

function statusHue(status: string): "emerald" | "amber" | "slate" {
  if (status === "ACTIVE") return "emerald";
  if (status === "FULLY_DEPRECIATED") return "amber";
  return "slate";
}

function statusLabel(status: string): string {
  if (status === "FULLY_DEPRECIATED") return "Fully depreciated";
  return status.charAt(0) + status.slice(1).toLowerCase();
}

export function AssetsWorkspace({
  assets, pnl, canWrite,
}: {
  assets: AssetRow[];
  pnl: { byVenue: VenuePnl[]; byEvent: EventPnl[] };
  canWrite: boolean;
}) {
  const count = assets.length;
  const grossBookValue = assets.reduce((s, a) => s + a.cost, 0);
  const accumulatedDep = assets.reduce((s, a) => s + a.accumulatedDep, 0);
  const netBookValue = grossBookValue - accumulatedDep;

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        title="Fixed Assets"
        description="Calculate straight-line depreciation and inspect venue profitability."
        actions={canWrite ? <AddAssetDialog /> : undefined}
      />

      {/* The register in one line (the owner's design). */}
      <MetricStrip>
        <StatTile label="Assets" value={count} sub="On the register" />
        <StatTile label="Gross book value" value={formatINR(grossBookValue)} sub="Total cost" />
        <StatTile label="Accumulated dep." value={formatINR(accumulatedDep)} sub="Charged to date" />
        <StatTile label="Net book value" value={formatINR(netBookValue)} sub="Cost − accumulated" />
      </MetricStrip>

      {/* One list card: the register and the two P&L tables are its tabs. */}
      <Tabs defaultValue="register" className="gap-0">
        <ListCard>
        <ListTabsList aria-label="Sections">
          <ListTabsTrigger value="register" icon={<Boxes className="size-4" />} count={count}>Assets register</ListTabsTrigger>
          <ListTabsTrigger value="pnl" icon={<Building2 className="size-4" />}>Venue &amp; event P&amp;L</ListTabsTrigger>
        </ListTabsList>

        {/* ---------- Assets register ---------- */}
        <TabsContent value="register">
          <ListBody>
            {assets.length === 0 ? (
              <EmptyState
                icon={<Boxes className="size-5" />}
                title="No assets yet"
                description={canWrite ? "Use Add asset above to start tracking depreciation and net book value." : "Assets show here once Finance adds them to the register."}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Asset</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                    <TableHead className="text-right">Accumulated dep.</TableHead>
                    <TableHead className="text-right">Net book value</TableHead>
                    <TableHead>Status</TableHead>
                    {canWrite && <TableHead className="text-right">Action</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {assets.map((a) => (
                    <TableRow key={a.id}>
                      {/* The category sits under the name (it was its own column). */}
                      <TableCell><RowTitle sub={a.category ?? "No category"}>{a.name}</RowTitle></TableCell>
                      <TableCell className="text-right numeric">{formatINR(a.cost)}</TableCell>
                      <TableCell className="text-right numeric text-destructive">{formatINR(a.accumulatedDep)}</TableCell>
                      <TableCell className="text-right numeric"><b>{formatINR(a.netBookValue)}</b></TableCell>
                      <TableCell><StatusPill label={statusLabel(a.status)} hue={statusHue(a.status)} size="xs" /></TableCell>
                      {canWrite && (
                        <TableCell className="text-right">
                          <RunDepreciationButton assetId={a.id} disabled={a.status !== "ACTIVE"} />
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </ListBody>
        </TabsContent>

        {/* ---------- Venue & Event P&L ---------- */}
        <TabsContent value="pnl" className="divide-y divide-[color:var(--look-rule,var(--border))]">
          <PnlTable
            title="By venue"
            icon={<Building2 className="size-4" />}
            keyLabel="Venue"
            rows={pnl.byVenue.map((r) => ({ key: r.venueId, income: r.income, expense: r.expense, net: r.net }))}
          />
          <PnlTable
            title="By event"
            icon={<CalendarRange className="size-4" />}
            keyLabel="Event"
            rows={pnl.byEvent.map((r) => ({ key: r.eventId, income: r.income, expense: r.expense, net: r.net }))}
          />
        </TabsContent>
        </ListCard>
      </Tabs>

      {/* How the figures are made: it was part of the line under the title. */}
      <p className="text-[12.5px] leading-relaxed text-muted-foreground">
        Depreciation is straight-line and posts to the General Ledger. Venue and event profitability is read live from the ledger.
      </p>
    </div>
  );
}

function PnlTable({
  title, icon, keyLabel, rows,
}: {
  title: string;
  icon: React.ReactNode;
  keyLabel: string;
  rows: { key: string; income: number; expense: number; net: number }[];
}) {
  return (
    <section className="min-w-0 overflow-hidden last:rounded-b-[12px] sm:last:rounded-b-[14px]">
      <h3 className={`px-[15px] py-3.5 sm:px-[22px] ${LOOK_CARD_TITLE}`}>{title}</h3>
      {rows.length === 0 ? (
        <EmptyState
          icon={icon}
          title={`No ${keyLabel.toLowerCase()} P&L yet`}
          description="Profitability appears once posted journal lines are tagged with this dimension."
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{keyLabel}</TableHead>
              <TableHead className="text-right">Income</TableHead>
              <TableHead className="text-right">Expense</TableHead>
              <TableHead className="text-right">Net</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="numeric text-detail text-muted-foreground">{r.key}</TableCell>
                <TableCell className="text-right numeric text-success">{formatINR(r.income)}</TableCell>
                <TableCell className="text-right numeric text-destructive">{formatINR(r.expense)}</TableCell>
                <TableCell className={cn("text-right font-medium numeric", r.net >= 0 ? "text-success" : "text-destructive")}>{formatINR(r.net)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

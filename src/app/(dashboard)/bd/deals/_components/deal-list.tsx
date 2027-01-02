"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { Building2, Handshake } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile } from "@/components/ui/list-card";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { StatusPill } from "@/components/shared/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  RowTitle,
  TableRowChevron,
} from "@/components/ui/table";
import { ACQ_DEAL_STAGE_LABEL, type AcqDealStage } from "@/lib/acq/constants";
import { INDIA_TZ } from "@/lib/india-time";
import type { AcqDealCard } from "./deal-board";

// Stage → hue (kept in sync with the board card colours).
const STAGE_HUE: Record<AcqDealStage, Parameters<typeof StatusPill>[0]["hue"]> = {
  QUALIFIED: "cyan",
  EVALUATION: "blue",
  EVALUATION_COMPLETED: "indigo",
  PROPOSAL_SENT: "violet",
  NEGOTIATION: "amber",
  CONTRACT_SENT: "orange",
  SIGNED: "teal",
  WON: "emerald",
  LOST: "red",
  ON_HOLD: "slate",
};

const INR = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

function fmtValue(v: number | string | null | undefined): string {
  if (v == null || v === "") return "—";
  const n = Number(v);
  return Number.isFinite(n) ? INR.format(n) : "—";
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: INDIA_TZ });
}

export function DealList({ deals, searching = false }: { deals: AcqDealCard[]; searching?: boolean }) {
  const router = useRouter();

  if (deals.length === 0) {
    return (
      <EmptyState
        icon={<Handshake />}
        title={searching ? "No deal matches this search" : "No deals yet"}
        description={searching ? "Try the owner's name, the property or the city, or clear the search." : "Qualify a lead to start a new acquisition deal."}
        action={
          searching ? undefined : (
            <Link href="/bd/leads" className={LOOK_BUTTON}>
              Open BD leads
            </Link>
          )
        }
        className="py-12"
      />
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          {["Deal", "Owner", "Stage", "Value", "BD exec", "Updated"].map((h, i) => (
            <TableHead key={h} className={i === 3 ? "text-right" : undefined}>
              {h}
            </TableHead>
          ))}
          <TableHead className="w-[34px]">
            <span className="sr-only">Open</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {deals.map((d) => {
          const stage = d.stage;
          const place = [d.city, d.locality].filter(Boolean).join(" · ");
          // The property under the deal's name, unless they are the same words.
          const sub = [d.propertyName !== d.name ? d.propertyName : null, place].filter(Boolean).join(" · ");
          return (
            <TableRow key={d.id} onClick={() => router.push(`/bd/deals/${d.id}`)} className="cursor-pointer">
              <TableCell>
                <RowTitle lead={<IconTile tone="purple"><Building2 /></IconTile>} sub={sub || undefined} href={`/bd/deals/${d.id}`}>
                  {d.name}
                </RowTitle>
              </TableCell>
              <TableCell>{d.ownerName || "—"}</TableCell>
              <TableCell>
                <StatusPill label={ACQ_DEAL_STAGE_LABEL[stage]} hue={STAGE_HUE[stage]} size="xs" />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                <b>{fmtValue(d.projectedFeeValue)}</b>
              </TableCell>
              <TableCell>{d.bdExecutive?.name ?? "Unassigned"}</TableCell>
              <TableCell>{fmtDate(d.updatedAt)}</TableCell>
              <TableRowChevron />
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

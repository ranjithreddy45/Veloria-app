"use client";

import * as React from "react";
import { Check, X, MessageCircleQuestion, History, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  RowTitle, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, ListBody, ListCard, ListFooter, ListTab, ListTabs } from "@/components/ui/list-card";
import { ClaimDecisionDialog, type ClaimDecisionMode, type ClaimDecisionTarget } from "@/components/hr/claim-decision-dialog";
import { ClaimTrailDialog } from "@/components/hr/claim-trail-dialog";
import { CLAIM_STATUS_HUE, CLAIM_STATUS_LABEL } from "@/lib/hr/claim-labels";
import { INDIA_TZ } from "@/lib/india-time";
import { useRememberedState } from "@/hooks/use-remembered-state";
import type { listReimbursements } from "@/actions/hr-reimbursement.actions";

/** Row shape returned by listReimbursements(). */
export type ReimbursementRow = Awaited<ReturnType<typeof listReimbursements>>[number];

const MONTH_LABEL = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const FILTERS = [
  { v: "ALL", label: "All" },
  { v: "PENDING", label: "Awaiting 1st approval" },
  { v: "PENDING_L2", label: "Awaiting 2nd approval" },
  { v: "PENDING_L3", label: "Awaiting 3rd approval" },
  { v: "PENDING_L4", label: "Awaiting 4th approval" },
  { v: "NEEDS_INFO", label: "Sent back" },
  { v: "APPROVED", label: "With Finance" },
  { v: "REJECTED", label: "Rejected" },
  { v: "PAID", label: "Paid" },
];

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

const payRunLabel = (r: ReimbursementRow) =>
  r.payFy && r.payMonth ? `${MONTH_LABEL[r.payMonth] ?? r.payMonth} · FY ${r.payFy}` : "—";

export function ReimbursementsTable({ rows }: { rows: ReimbursementRow[] }) {
  const [filter, setFilter] = useRememberedState("reimbursements-table:status", "ALL", {
    accept: (v) => FILTERS.some((f) => f.v === v),
  });
  const [target, setTarget] = React.useState<ClaimDecisionTarget | null>(null);
  const [mode, setMode] = React.useState<ClaimDecisionMode | null>(null);
  const [trailId, setTrailId] = React.useState<string | null>(null);

  const visible = React.useMemo(
    () => (filter === "ALL" ? rows : rows.filter((r) => r.status === filter)),
    [rows, filter],
  );

  // How many claims sit at each status, for the number beside each tab.
  const counts = React.useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1;
    return out;
  }, [rows]);

  function decide(r: ReimbursementRow, m: ClaimDecisionMode) {
    setTarget({ id: r.id, title: r.title, amount: r.amount, name: r.name, empCode: r.empCode, category: r.category, stage: r.stage, nextStep: r.nextStep, expectedStage: r.stageIndex, version: r.version });
    setMode(m);
  }
  function close() {
    setTarget(null);
    setMode(null);
  }

  return (
    <ListCard>
      {/* The status filter as tabs. A stage nobody is waiting at has no tab,
          except the one that is open. */}
      <ListTabs label="Claims by status">
        {FILTERS.filter((f) => f.v === "ALL" || f.v === filter || (counts[f.v] ?? 0) > 0).map((f) => (
          <ListTab
            key={f.v}
            active={filter === f.v}
            count={f.v === "ALL" ? rows.length : counts[f.v] ?? 0}
            onClick={() => setFilter(f.v)}
          >
            {f.label}
          </ListTab>
        ))}
      </ListTabs>

      {visible.length === 0 ? (
        <ListBody>
          <EmptyState
            icon={<Receipt />}
            title={rows.length === 0 ? "No reimbursement claims yet" : "No claims match this filter"}
            description={rows.length === 0
              ? "Employees raise a claim from My reimbursements. It shows here as soon as it is submitted."
              : "Pick another status tab to see the other claims."}
          />
        </ListBody>
      ) : (
        <ListBody>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Claim</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Claim date</TableHead>
                <TableHead>Waiting on</TableHead>
                <TableHead>Pay run</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => {
                const awaiting = !!r.stage;
                return (
                  <TableRow key={r.id}>
                    <TableCell>
                      <RowTitle lead={<Face name={r.name} seed={r.empCode} />} sub={<span className="numeric">{r.empCode}</span>}>{r.name}</RowTitle>
                    </TableCell>
                    <TableCell className="min-w-[190px] max-w-[240px] whitespace-normal">
                      <div className="text-body">{r.title}</div>
                      <div className="text-detail text-muted-foreground">{r.category}</div>
                      {r.taxable && <div className="text-meta font-medium text-warning">Taxable</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums"><b>{inr(r.amount)}</b></TableCell>
                    <TableCell className="text-detail text-muted-foreground">
                      {new Date(r.claimDate).toLocaleDateString("en-IN", { timeZone: INDIA_TZ })}
                    </TableCell>
                    <TableCell className="text-detail">
                      {awaiting ? (
                        <>
                          <div>{r.awaitingName ?? "—"}</div>
                          <div className="text-meta text-muted-foreground">{r.stage}</div>
                        </>
                      ) : r.status === "NEEDS_INFO" ? (
                        <span className="text-muted-foreground">Employee</span>
                      ) : r.status === "APPROVED" ? (
                        <span className="text-muted-foreground">Finance</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-detail text-muted-foreground">{payRunLabel(r)}</TableCell>
                    <TableCell>
                      <StatusPill label={r.statusLabel ?? CLAIM_STATUS_LABEL[r.status] ?? r.status} hue={CLAIM_STATUS_HUE[r.status] ?? "slate"} size="xs" />
                    </TableCell>
                    <TableCell className="text-right">
                      {/* Phone: one line (the table scrolls sideways in its card), so a row is not four buttons tall. */}
                      <div className="flex justify-end gap-1.5 md:flex-wrap">
                        {awaiting && (
                          <>
                            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => decide(r, "APPROVED")}>
                              <Check className="size-4" /> Approve
                            </Button>
                            <Button size="sm" variant="ghost" className="h-8 gap-1" onClick={() => decide(r, "NEEDS_INFO")}>
                              <MessageCircleQuestion className="size-4" /> Send back
                            </Button>
                            <Button size="sm" variant="ghost" className="h-8 gap-1 text-destructive hover:text-destructive" onClick={() => decide(r, "REJECTED")}>
                              <X className="size-4" /> Reject
                            </Button>
                          </>
                        )}
                        <Button size="sm" variant="ghost" className="h-8 gap-1 text-muted-foreground" onClick={() => setTrailId(r.id)}>
                          <History className="size-4" /> History
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </ListBody>
      )}

      <ListFooter>
        <span>
          Only the approver set for a step (and Super Admins) can approve here. Finance pays once every step is
          approved: on a pay run, or as a direct payment under Accounting, Reimbursements.
        </span>
      </ListFooter>

      <ClaimDecisionDialog claim={target} mode={mode} onClose={close} />
      <ClaimTrailDialog claimId={trailId} open={trailId !== null} onOpenChange={(o) => { if (!o) setTrailId(null); }} />
    </ListCard>
  );
}

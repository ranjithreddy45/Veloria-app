"use client";

import * as React from "react";
import { Check, X, MessageCircleQuestion, History, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Face, SectionCard, listToolClass } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { ClaimDecisionDialog, type ClaimDecisionMode, type ClaimDecisionTarget } from "@/components/hr/claim-decision-dialog";
import { ClaimTrailDialog } from "@/components/hr/claim-trail-dialog";
import { CLAIM_STATUS_HUE } from "@/lib/hr/claim-labels";
import { cn, formatDate } from "@/lib/utils";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import type { listMyApprovals } from "@/actions/hr-reimbursement.actions";

type Row = Awaited<ReturnType<typeof listMyApprovals>>[number];

// The claim's category in words ("TRAVEL" is the stored code).
const CATEGORY_LABELS: Record<string, string> = {
  TRAVEL: "Travel",
  MEDICAL: "Medical",
  TELEPHONE: "Telephone",
  FUEL: "Fuel",
  BOOKS: "Books & periodicals",
  OTHER: "Other",
};
const categoryOf = (code: string) => CATEGORY_LABELS[code] ?? code;

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

export function ApprovalsList({ rows }: { rows: Row[] }) {
  const [target, setTarget] = React.useState<ClaimDecisionTarget | null>(null);
  const [mode, setMode] = React.useState<ClaimDecisionMode | null>(null);
  const [trailId, setTrailId] = React.useState<string | null>(null);
  // The claim shown in "Bill & approvals". Falls back to the oldest claim, so
  // the panel never points at a claim that has left the queue.
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const selected = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;
  const panelRef = React.useRef<HTMLElement>(null);

  function decide(r: Row, m: ClaimDecisionMode) {
    setTarget({ id: r.id, title: r.title, amount: r.amount, name: r.name, empCode: r.empCode, category: r.category, stage: r.stage, nextStep: r.nextStep, expectedStage: r.stageIndex, version: r.version });
    setMode(m);
  }
  function select(id: string) {
    setSelectedId(id);
    // Below lg the panel sits under the list: bring it into view.
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  if (rows.length === 0) {
    return (
      <SectionCard>
        <EmptyState
          tone="success"
          icon={<Check className="size-5" />}
          title="Nothing waiting for you"
          description="Claims appear here the moment they're routed to you for approval. You'll also get a notification and an email."
        />
      </SectionCard>
    );
  }

  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  const bills = rows.reduce((sum, r) => sum + r.attachmentCount, 0);
  const stages = Array.from(new Set(rows.map((r) => r.stage ?? "Approval")));
  const people = new Set(rows.map((r) => r.name)).size;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* One line of one story: how many wait, how much, at which step. */}
      <MetricStrip>
        <StatTile label="Waiting for you" value={rows.length} sub={`From ${people} ${people === 1 ? "person" : "people"}`} />
        <StatTile label="Total amount" value={inr(total)} sub={`${bills} ${bills === 1 ? "bill" : "bills"} attached`} />
        <StatTile label="Waiting at" value={stages.length === 1 ? stages[0] : `${stages.length} steps`} sub="Your decision" />
      </MetricStrip>

      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.68fr)_minmax(0,1fr)]">
        <SectionCard flush title="Expense requests" bodyClassName="border-t border-[color:var(--look-rule,var(--border))]">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="sr-only">
                <TableRow>
                  <TableHead>Claim</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Stage</TableHead>
                  <TableHead>Decision</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="[&_td]:py-3.5 [&_tr:last-child]:border-b-0">
                {rows.map((r) => {
                  const on = selected?.id === r.id;
                  return (
                    <TableRow
                      key={r.id}
                      data-state={on ? "selected" : undefined}
                      className={cn("cursor-pointer", on && "bg-accent/70 hover:bg-accent/70 data-[state=selected]:bg-accent/70")}
                      onClick={() => select(r.id)}
                    >
                      <TableCell className="w-full max-w-[320px] whitespace-normal">
                        <div className="flex min-w-0 items-center gap-[11px]">
                          <Face name={r.name} />
                          <div className="min-w-0">
                            {/* A real button, so the keyboard can pick the claim too. */}
                            <button
                              type="button"
                              aria-pressed={on}
                              onClick={(e) => { e.stopPropagation(); select(r.id); }}
                              className={cn(LOOK_ROW_NAME, "tap-exempt max-w-full break-words text-left outline-none focus-visible:underline", on && "text-primary dark:text-primary")}
                            >
                              {r.title}
                            </button>
                            <div className={cn(LOOK_ROW_SUB, "break-words")}>
                              {r.name} · {r.empCode}{r.department ? ` · ${r.department}` : ""}
                            </div>
                            <div className={cn(LOOK_ROW_SUB, "break-words")}>
                              {categoryOf(r.category)} · <span className="numeric whitespace-nowrap">{formatDate(r.claimDate)}</span>
                              {" · "}{r.attachmentCount} {r.attachmentCount === 1 ? "bill" : "bills"}
                              {r.note ? ` · ${r.note}` : ""}
                            </div>
                            {/* Phone: the stage sits under the claim, so the words keep the row's width. */}
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 md:hidden">
                              <StatusPill label={r.stage ?? "Approval"} hue={CLAIM_STATUS_HUE[r.status] ?? "amber"} size="xs" />
                              <span className="text-[11.5px] text-muted-foreground">Stage {r.stageNumber} of {r.stageCount}</span>
                            </div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums"><b>{inr(r.amount)}</b></TableCell>
                      <TableCell className="max-md:hidden">
                        <StatusPill label={r.stage ?? "Approval"} hue={CLAIM_STATUS_HUE[r.status] ?? "amber"} size="xs" />
                        <div className="mt-1 text-[11.5px] text-muted-foreground">
                          Stage {r.stageNumber} of {r.stageCount}
                        </div>
                      </TableCell>
                      {/* Send back, Reject and History sit in "Bill & approvals"
                        * beside the claim; on a phone the row keeps to the claim,
                        * its amount and its stage, and the panel holds every decision. */}
                      <TableCell className="text-right max-md:hidden" onClick={(e) => e.stopPropagation()}>
                        {/* Outlined: the page's one wine button is "Approve claim" in the panel. */}
                        <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => decide(r, "APPROVED")}>
                          <Check className="size-4" /> Approve
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </SectionCard>

        {selected && (
          <SectionCard ref={panelRef} title="Bill & approvals" className="scroll-mt-24" aria-live="polite">
            <div className="rounded-[11px] border border-[#efe4d3] border-b-[#d9c7aa] bg-[#fbf6ee] px-[17px] pt-[15px] pb-[17px] [border-bottom-style:dashed] dark:border-white/10 dark:border-b-white/25 dark:bg-white/[0.04]">
              <div className="text-[12.5px] text-muted-foreground">
                {selected.name} · <span className="numeric">{formatDate(selected.claimDate)}</span>
              </div>
              <div className="numeric mt-1 font-serif text-[34px] font-[560] leading-[1.15] tracking-[-0.03em] text-primary">
                {inr(selected.amount)}
              </div>
              <div className="mt-2 text-[14px] font-[640] leading-snug break-words text-foreground">{selected.title}</div>
              <p className="mt-0.5 text-[12.5px] leading-snug break-words text-muted-foreground">
                {categoryOf(selected.category)}{selected.note ? ` · ${selected.note}` : ""}
              </p>
              <button type="button" className={listToolClass(false, "mt-3")} onClick={() => setTrailId(selected.id)}>
                <Paperclip className="size-3.5 text-muted-foreground" aria-hidden /> {selected.attachmentCount} {selected.attachmentCount === 1 ? "bill" : "bills"}
              </button>
            </div>

            <dl className="mt-4 space-y-2.5 text-[13px]">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">Your step</dt>
                <dd className="text-right font-[600] text-foreground">
                  {selected.stage ?? "Approval"} · stage {selected.stageNumber} of {selected.stageCount}
                </dd>
              </div>
              {selected.previousApproval && (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-muted-foreground">{selected.previousApproval.label}</dt>
                  <dd className="text-right text-foreground">
                    {selected.previousApproval.by ?? "—"} · <span className="numeric">{formatDate(selected.previousApproval.at)}</span>
                  </dd>
                </div>
              )}
              <div className="flex items-start justify-between gap-3">
                <dt className="text-muted-foreground">After you approve</dt>
                <dd className="text-right text-foreground">{selected.nextStep ? `Goes to ${selected.nextStep}` : "Goes to Finance for payment"}</dd>
              </div>
            </dl>

            <div className="mt-[18px] flex flex-wrap items-center gap-2">
              <button type="button" className={LOOK_BUTTON_MAIN} onClick={() => decide(selected, "APPROVED")}>
                <Check className="size-4" aria-hidden /> Approve claim
              </button>
              <button type="button" className={LOOK_BUTTON} onClick={() => decide(selected, "NEEDS_INFO")}>
                <MessageCircleQuestion className="size-4" aria-hidden /> Send back
              </button>
              <button type="button" className={`${LOOK_BUTTON} text-destructive hover:text-destructive`} onClick={() => decide(selected, "REJECTED")}>
                <X className="size-4" aria-hidden /> Reject
              </button>
              <button type="button" className={LOOK_BUTTON} onClick={() => setTrailId(selected.id)}>
                <History className="size-4" aria-hidden /> History
              </button>
            </div>
          </SectionCard>
        )}
      </div>

      <ClaimDecisionDialog claim={target} mode={mode} onClose={() => { setTarget(null); setMode(null); }} />
      <ClaimTrailDialog claimId={trailId} open={trailId !== null} onOpenChange={(o) => { if (!o) setTrailId(null); }} />
    </div>
  );
}

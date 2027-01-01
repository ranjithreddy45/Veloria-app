"use client";

import * as React from "react";
import { FixClaimDialog } from "./fix-claim-dialog";
import { useRouter } from "next/navigation";
import { Check, Loader2, X, ReceiptText, Paperclip, History } from "lucide-react";
import { ClaimTrailDialog } from "@/components/hr/claim-trail-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { formatDate, cn } from "@/lib/utils";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { cancelMyReimbursement } from "@/actions/hr-reimbursement.actions";

// When a claim was sent, as India's day. It is a real moment, so a server on UTC and a browser in India named
// different days for a claim sent between midnight and 5:30 am.
const SENT_DAY = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
function sentDay(value: Date | string | null | undefined): string {
  return value ? SENT_DAY.format(new Date(value)) : "--";
}

export interface ReimbursementClaim {
  id: string;
  category: string;
  title: string;
  amount: number;
  taxable: boolean;
  claimDate: Date | string;
  hasBill: boolean;
  note: string | null;
  status: string;
  decisionNote: string | null;
  payFy: string | null;
  payMonth: number | null;
  paidAt: Date | string | null;
  /** "Paid 14 Nov 2026 · UPI · ₹1,200 · Ref …", once Finance has paid it. */
  payment?: string | null;
  createdAt: Date | string;
  /** The stage the claim is waiting at ("2nd approval"), or null once decided. */
  stage?: string | null;
  /** Who holds it at that stage. */
  awaitingName?: string | null;
  /** "Pending Approval" — the stage in words, from the claim's own route. */
  statusLabel?: string | null;
}

const CATEGORY_LABELS: Record<string, string> = {
  TRAVEL: "Travel",
  MEDICAL: "Medical",
  TELEPHONE: "Telephone",
  FUEL: "Fuel",
  BOOKS: "Books & periodicals",
  OTHER: "Other",
};

// Whole rupees read as "₹850"; paise show only when a claim has them.
const INR = {
  format(n: number): string {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(n);
  },
};

// Status → the design's pastel badge + label. PENDING awaits the first
// approver, APPROVED is queued for payment, PAID has been disbursed, REJECTED
// (incl. employee-withdrawn) is closed.
type Tone = "gold" | "purple" | "blue" | "pink" | "teal" | "red" | "grey";
const STATUS: Record<string, { tone: Tone; label: string }> = {
  PENDING: { tone: "gold", label: "Pending Approval" },
  PENDING_L2: { tone: "purple", label: "Pending Approval" },
  // Without this entry the badge printed the raw code "PENDING_L3".
  PENDING_L3: { tone: "purple", label: "Pending Approval" },
  PENDING_L4: { tone: "blue", label: "Pending Approval" },
  // The ball is with the EMPLOYEE here, not HR — labelled so it reads as an
  // action to take rather than another queue to wait in.
  NEEDS_INFO: { tone: "pink", label: "Needs your input" },
  APPROVED: { tone: "blue", label: "Approved – Pending Payment" },
  PAID: { tone: "teal", label: "Paid" },
  REJECTED: { tone: "red", label: "Rejected" },
};

function StatusBadge({ status, label }: { status: string; label?: string | null }) {
  const s = STATUS[status] ?? { tone: "grey" as const, label: status };
  return <Badge variant={s.tone} dot>{label ?? s.label}</Badge>;
}

const AWAITING = ["PENDING", "PENDING_L2", "PENDING_L3", "PENDING_L4"];

// ---- Where a claim stands, from what the list already holds ------------------
// Three steps every claim walks: sent, approval, payment. The full route (each
// approver, each note, the bills) is the History dialog.
type StepState = "done" | "current" | "waiting" | "stopped";
interface Step { label: string; sub: string | null; state: StepState }

function stepsFor(c: ReimbursementClaim): Step[] {
  const awaiting = AWAITING.includes(c.status);
  const approved = c.status === "APPROVED" || c.status === "PAID";
  const approval: Step = awaiting
    ? { label: c.stage ?? "Approval", sub: c.awaitingName ? `With ${c.awaitingName}` : "Waiting for approval", state: "current" }
    : c.status === "NEEDS_INFO"
      ? { label: "Needs your input", sub: c.decisionNote ? `Asked for: ${c.decisionNote}` : "Add the missing details and send it again.", state: "current" }
      : c.status === "REJECTED"
        ? { label: "Rejected", sub: c.decisionNote, state: "stopped" }
        : { label: "Approved", sub: null, state: approved ? "done" : "waiting" };
  const payment: Step =
    c.status === "PAID"
      ? { label: "Paid", sub: c.payment ?? (c.paidAt ? `Paid ${formatDate(c.paidAt)}` : null), state: "done" }
      : c.status === "APPROVED"
        ? { label: "Payment", sub: c.payFy && c.payMonth ? `Scheduled in ${c.payFy} pay run (month ${c.payMonth})` : "Waiting for Finance to pay", state: "current" }
        : { label: "Payment", sub: null, state: "waiting" };
  return [{ label: "Claim sent", sub: sentDay(c.createdAt), state: "done" }, approval, payment];
}

const STEP_MARK: Record<StepState, string> = {
  done: "bg-[#e2f3ed] text-[#166650] dark:bg-[#249a77]/20 dark:text-[#8fdcc3]",
  current: "bg-primary text-primary-foreground",
  waiting: "bg-muted text-muted-foreground",
  stopped: "bg-[#ffeded] text-[#a92c3d] dark:bg-[#df596e]/20 dark:text-[#f5a9b4]",
};

export function MyReimbursementsList({ claims }: { claims: ReimbursementClaim[] }) {
  // The claim currently being fixed, or null. Held here rather than per-row so
  // only one dialog can ever be open.
  const [fixing, setFixing] = React.useState<
    { id: string; title: string; amount: number; decisionNote: string | null } | null
  >(null);
  const [trailId, setTrailId] = React.useState<string | null>(null);
  // The claim shown in "Bill & approvals". Falls back to the newest claim, so
  // the panel never points at a claim that has left the list.
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const selected = claims.find((c) => c.id === selectedId) ?? claims[0] ?? null;
  const panelRef = React.useRef<HTMLElement>(null);

  function select(id: string) {
    setSelectedId(id);
    // Below lg the panel sits under the list: bring it into view.
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }
  const fix = (c: ReimbursementClaim) =>
    setFixing({ id: c.id, title: c.title, amount: c.amount, decisionNote: c.decisionNote ?? null });

  if (claims.length === 0) {
    return (
      <SectionCard>
        <EmptyState
          icon={<ReceiptText className="size-5" />}
          title="No claims yet"
          description="Use “New claim” to submit your first expense. If your account isn’t linked to an employee record yet, ask HR to connect your profile."
        />
      </SectionCard>
    );
  }

  const total = claims.reduce((sum, c) => sum + c.amount, 0);
  const paid = claims.filter((c) => c.status === "PAID");
  const inReview = claims.filter((c) => AWAITING.includes(c.status)).length;
  const needsInput = claims.filter((c) => c.status === "NEEDS_INFO").length;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* One line of one story: how many, how much, how many still with an approver. */}
      <MetricStrip>
        <StatTile label="My claims" value={claims.length} sub={`${paid.length} paid`} />
        <StatTile label="Total amount" value={INR.format(total)} sub={`${INR.format(paid.reduce((sum, c) => sum + c.amount, 0))} paid so far`} />
        <StatTile
          label="In review"
          value={inReview}
          sub={needsInput > 0 ? `${needsInput} ${needsInput === 1 ? "needs" : "need"} your input` : "With an approver"}
        />
      </MetricStrip>

      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1.68fr)_minmax(0,1fr)]">
        <SectionCard flush title="Claims & receipts" bodyClassName="border-t border-[color:var(--look-rule,var(--border))]">
          <Table>
            <TableHeader className="sr-only">
              <TableRow>
                <TableHead>Claim</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_td]:py-3.5 [&_tr:last-child]:border-b-0">
              {claims.map((c) => {
                const on = selected?.id === c.id;
                return (
                  <TableRow
                    key={c.id}
                    data-state={on ? "selected" : undefined}
                    className={cn("cursor-pointer", on && "bg-accent/70 hover:bg-accent/70 data-[state=selected]:bg-accent/70")}
                    onClick={() => select(c.id)}
                  >
                    {/* TableCell is whitespace-nowrap by default, so a long note or
                      * rejection reason used to stretch the row to its full text
                      * width and drag the whole table sideways. Cap the column and
                      * let the free-text lines wrap instead. */}
                    <TableCell className="w-full max-w-[300px] whitespace-normal">
                      <div className="flex min-w-0 items-center gap-[11px]">
                        <IconTile tone="teal"><ReceiptText /></IconTile>
                        <div className="min-w-0">
                          {/* A real button, so the keyboard can pick the claim too. */}
                          <button
                            type="button"
                            aria-pressed={on}
                            onClick={(e) => { e.stopPropagation(); select(c.id); }}
                            className={cn(LOOK_ROW_NAME, "tap-exempt flex max-w-full items-center gap-1.5 break-words text-left outline-none focus-visible:underline", on && "text-primary dark:text-primary")}
                          >
                            {c.title}
                            {c.hasBill && (
                              <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-label="Bill attached" />
                            )}
                          </button>
                          <div className={cn(LOOK_ROW_SUB, "break-words")}>
                            {CATEGORY_LABELS[c.category] ?? c.category} · <span className="numeric whitespace-nowrap">{formatDate(c.claimDate)}</span>
                            {c.taxable && <span className="text-warning"> · taxable</span>}
                          </div>
                          {c.note && <div className={cn(LOOK_ROW_SUB, "break-words")}>{c.note}</div>}
                          {c.status === "NEEDS_INFO" && c.decisionNote && (
                            <div className="mt-0.5 text-[12px] break-words text-warning">
                              Asked for: {c.decisionNote}
                            </div>
                          )}
                          {c.status === "REJECTED" && c.decisionNote && (
                            <div className="mt-0.5 text-[12px] break-words text-destructive">{c.decisionNote}</div>
                          )}
                          {c.status === "PAID" && c.paidAt && (
                            <div className="mt-0.5 text-[12px] break-words text-success">
                              {c.payment ?? `Paid ${formatDate(c.paidAt)}`}
                            </div>
                          )}
                          {c.status === "APPROVED" && c.payFy && c.payMonth && (
                            <div className={LOOK_ROW_SUB}>
                              Scheduled in {c.payFy} pay run (month {c.payMonth})
                            </div>
                          )}
                          {/* Phone: the status sits under the claim, so the words keep the row's width. */}
                          <div className="mt-1.5 md:hidden"><StatusBadge status={c.status} label={c.statusLabel} /></div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="numeric text-right"><b>{INR.format(c.amount)}</b></TableCell>
                    <TableCell className="max-md:hidden">
                      <StatusBadge status={c.status} label={c.statusLabel} />
                      {c.stage && c.awaitingName && (
                        <div className="mt-1 text-[11.5px] text-muted-foreground">With {c.awaitingName}</div>
                      )}
                    </TableCell>
                    {/* Withdraw sits in "Bill & approvals" beside the claim's
                      * steps; on a phone the row keeps to the claim, its amount
                      * and its status, and the panel holds every action. */}
                    <TableCell className="max-md:hidden" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 text-muted-foreground"
                          onClick={() => setTrailId(c.id)}
                        >
                          <History className="size-3.5" /> History
                        </Button>
                        {c.status === "NEEDS_INFO" && (
                          <Button size="sm" className="h-8" onClick={() => fix(c)}>
                            Add details
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </SectionCard>

        {selected && (
          <SectionCard ref={panelRef} title="Bill & approvals" className="scroll-mt-24" aria-live="polite">
            <div className="rounded-[11px] border border-[#efe4d3] border-b-[#d9c7aa] bg-[#fbf6ee] px-[17px] pt-[15px] pb-[17px] [border-bottom-style:dashed] dark:border-white/10 dark:border-b-white/25 dark:bg-white/[0.04]">
              <div className="text-[12.5px] text-muted-foreground">
                {CATEGORY_LABELS[selected.category] ?? selected.category} · <span className="numeric">{formatDate(selected.claimDate)}</span>
              </div>
              <div className="numeric mt-1 font-serif text-[34px] font-[560] leading-[1.15] tracking-[-0.03em] text-primary">
                {INR.format(selected.amount)}
              </div>
              <div className="mt-2 text-[14px] font-[640] leading-snug break-words text-foreground">{selected.title}</div>
              {selected.note && <p className="mt-0.5 text-[12.5px] leading-snug break-words text-muted-foreground">{selected.note}</p>}
              <div className="mt-2 flex items-center gap-1.5 text-[13px] text-foreground">
                <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                {selected.hasBill ? "Bill attached" : <span className="text-muted-foreground">No bill attached</span>}
                {selected.taxable && <span className="text-warning">· taxable</span>}
              </div>
            </div>

            <ol className="mt-4">
              {stepsFor(selected).map((st, i, all) => (
                <li key={st.label} className="relative flex gap-3 pb-[15px] last:pb-0">
                  {i < all.length - 1 && (
                    <span aria-hidden className="absolute top-[26px] bottom-[2px] left-[12px] w-px bg-[color:var(--look-rule,var(--border))]" />
                  )}
                  <span className={cn("grid size-[25px] shrink-0 place-items-center rounded-full text-[11.5px] font-[680]", STEP_MARK[st.state])}>
                    {st.state === "done" ? <Check className="size-3.5" aria-hidden /> : st.state === "stopped" ? <X className="size-3.5" aria-hidden /> : i + 1}
                  </span>
                  <div className="min-w-0 pt-[3px]">
                    <div className={cn("text-[13.5px] leading-[1.4]", st.state === "current" ? "font-[650] text-primary" : st.state === "waiting" ? "text-muted-foreground" : "font-[560] text-foreground")}>
                      {st.label}
                    </div>
                    {st.sub && <div className="mt-0.5 text-[12px] leading-snug break-words text-muted-foreground">{st.sub}</div>}
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-[18px] flex flex-wrap items-center gap-2">
              {selected.status === "NEEDS_INFO" && (
                <button type="button" className={LOOK_BUTTON_MAIN} onClick={() => fix(selected)}>Add details</button>
              )}
              <button type="button" className={LOOK_BUTTON} onClick={() => setTrailId(selected.id)}>
                <History className="size-4" aria-hidden /> Bills and history
              </button>
              {AWAITING.includes(selected.status) && (
                <WithdrawButton key={selected.id} id={selected.id} label={selected.statusLabel ?? STATUS[selected.status]?.label ?? selected.status} />
              )}
            </div>
          </SectionCard>
        )}
      </div>

      <FixClaimDialog claim={fixing} onClose={() => setFixing(null)} />
      <ClaimTrailDialog claimId={trailId} open={trailId !== null} onOpenChange={(o) => { if (!o) setTrailId(null); }} />
    </div>
  );
}

function WithdrawButton({ id }: { id: string; label: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  function withdraw() {
    setError(null);
    startTransition(async () => {
      const res = await cancelMyReimbursement(id);
      if (!res.success) { setError(res.error); return; }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-start">
      <Button
        variant="ghost"
        size="sm"
        className="gap-1 text-muted-foreground hover:text-destructive md:h-7"
        disabled={pending}
        onClick={withdraw}
      >
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />} Withdraw
      </Button>
      {error && <span className="text-meta text-destructive">{error}</span>}
    </div>
  );
}

"use client";

// ============================================================
// Step 6 (Approval): submit / approve / return the live quotation from the
// lead page, with the existing sales-quotation actions (the server still
// enforces every rule: status, scope, permission, segregation of duties).
// ------------------------------------------------------------
//   Submit  : DRAFT            + quotes:create
//   Approve : PENDING_APPROVAL + quotes:approve, not your own submission
//             (SUPER_ADMIN excepted: access.selfApprovalBlocked is false)
//   Return  : PENDING_APPROVAL + quotes:approve, reason required
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, ExternalLink, Loader2, Send, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  approveSalesQuotation,
  rejectSalesQuotation,
  submitSalesQuotation,
} from "@/actions/sales-quotation.actions";
import { formatINR } from "@/lib/utils";
import type { JourneyLiveQuote } from "@/lib/sales/lead-journey.types";
import { StepNotice } from "./lead-step-section";

export interface ApprovalStepProps {
  /** loadLeadJourney().liveQuote. */
  liveQuote: JourneyLiveQuote | null;
  /** access.canReadQuotes. */
  canRead: boolean;
  /** access.canCreateQuote (quotes:create): may submit a draft. */
  canSubmit: boolean;
  /** access.canApproveQuote (quotes:approve): may approve / return. */
  canApprove: boolean;
  /** access.selfApprovalBlocked: the viewer submitted it (and is not SUPER_ADMIN). */
  selfApprovalBlocked: boolean;
  /** flags.quoteOutOfScope: the quotation is at a venue outside a CRM's scope. */
  outOfScope: boolean;
  /** liveQuote.grandTotal, shown next to the number. null / omitted = hidden (e.g. out of the viewer's scope). */
  amount?: number | null;
}

const IST = "Asia/Kolkata";
function when(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: IST });
}

const FROZEN = new Set(["APPROVED", "SENT", "CONVERTED"]);

export function ApprovalStep({ liveQuote: q, canRead, canSubmit, canApprove, selfApprovalBlocked, outOfScope, amount }: ApprovalStepProps) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<null | "submit" | "approve" | "return">(null);
  const [returnOpen, setReturnOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");

  if (!canRead) {
    return (
      <StepNotice title="No access">
        Quotation approval is visible to roles that can read quotations.
      </StepNotice>
    );
  }
  if (!q) {
    return (
      <StepNotice title="Not yet possible">
        Create a quotation first (Step 5). It comes here once it is submitted for approval.
      </StepNotice>
    );
  }
  if (outOfScope) {
    return (
      <StepNotice title="Handled at another venue">
        Quotation {q.quoteNumber} belongs to a venue outside your scope.
      </StepNotice>
    );
  }

  const quote = q;
  async function run(kind: "submit" | "approve" | "return", fn: () => Promise<{ success: boolean; error?: string }>, ok: string) {
    setBusy(kind);
    try {
      const res = await fn();
      if (!res.success) {
        toast.error(res.error || "Something went wrong");
        return false;
      }
      toast.success(ok);
      router.refresh();
      return true;
    } finally {
      setBusy(null);
    }
  }

  const link = (
    <Button size="sm" variant="outline" asChild className="w-full sm:w-auto">
      <Link href={`/quotations/${quote.id}`}>
        <ExternalLink className="mr-2 size-4" />
        Open {quote.quoteNumber}
      </Link>
    </Button>
  );

  const approved = !!quote.approvedAt && FROZEN.has(quote.status);
  const pending = quote.status === "PENDING_APPROVAL";
  const draft = quote.status === "DRAFT";
  const returned = draft && !!quote.rejectedReason?.trim();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="numeric text-sm font-medium">
          {quote.quoteNumber}
          {quote.version > 1 && <span className="font-normal text-muted-foreground"> · v{quote.version}</span>}
        </span>
        {amount != null && <span className="numeric text-sm font-semibold">{formatINR(amount)}</span>}
        {approved ? (
          <Badge variant="outline" className="gap-1 border-success/20 bg-success/10 font-medium text-success">
            <CheckCircle2 /> Approved
          </Badge>
        ) : pending ? (
          <Badge variant="outline" className="border-amber-200 bg-amber-100 font-medium text-amber-800">
            Waiting for approval
          </Badge>
        ) : returned ? (
          <Badge variant="outline" className="border-destructive/20 bg-destructive/10 font-medium text-destructive">
            Returned for changes
          </Badge>
        ) : draft ? (
          <Badge variant="outline" className="font-medium text-muted-foreground">
            Not submitted
          </Badge>
        ) : (
          <Badge variant="outline" className="font-medium text-muted-foreground">
            {quote.status.replace(/_/g, " ").toLowerCase()}
          </Badge>
        )}
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {when(quote.submittedAt) && (
          <div>
            <dt className="text-meta uppercase tracking-wide text-muted-foreground">Submitted</dt>
            <dd className="numeric text-sm">{when(quote.submittedAt)}</dd>
          </div>
        )}
        {approved && when(quote.approvedAt) && (
          <div>
            <dt className="text-meta uppercase tracking-wide text-muted-foreground">Approved</dt>
            <dd className="numeric text-sm">{when(quote.approvedAt)}</dd>
          </div>
        )}
      </dl>

      {returned && (
        <StepNotice tone="warning" title="Returned by the approver">
          {quote.rejectedReason}
        </StepNotice>
      )}

      {pending && selfApprovalBlocked && canApprove && (
        <p className="text-meta text-muted-foreground">You submitted this quotation, so a different approver must approve it.</p>
      )}
      {pending && !canApprove && (
        <p className="text-body text-muted-foreground">A sales head or manager will approve or return it.</p>
      )}
      {draft && !canSubmit && (
        <p className="text-body text-muted-foreground">The rep who owns the quotation submits it for approval.</p>
      )}

      <div id="approval-actions" className="flex scroll-mt-24 flex-col gap-2 sm:flex-row sm:flex-wrap">
        {draft && canSubmit && (
          <Button
            onClick={() => run("submit", () => submitSalesQuotation(quote.id), "Submitted for approval.")}
            disabled={!!busy}
            className="w-full sm:w-auto"
          >
            {busy === "submit" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}
            {returned ? "Resubmit for approval" : "Submit for approval"}
          </Button>
        )}
        {pending && canApprove && (
          <>
            <Button
              onClick={() => run("approve", () => approveSalesQuotation(quote.id), "Approved.")}
              disabled={!!busy || selfApprovalBlocked}
              title={selfApprovalBlocked ? "You submitted this quotation; a different approver must approve it." : undefined}
              className="w-full sm:w-auto"
            >
              {busy === "approve" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <CheckCircle2 className="mr-2 size-4" />}
              Approve
            </Button>
            <Button variant="outline" onClick={() => setReturnOpen(true)} disabled={!!busy} className="w-full sm:w-auto">
              <XCircle className="mr-2 size-4" />
              Return for changes
            </Button>
          </>
        )}
        {link}
      </div>

      {draft && canSubmit && (
        <p className="text-meta text-muted-foreground">
          To change the figures first, open the quotation and edit it; submitting checks the inputs again.
        </p>
      )}

      <Dialog
        open={returnOpen}
        onOpenChange={(o) => {
          setReturnOpen(o);
          if (!o) setReason("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Return for changes</DialogTitle>
            <DialogDescription>Tell the rep what needs to change. This returns the quotation to draft.</DialogDescription>
          </DialogHeader>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason…"
            rows={3}
            aria-label="Reason for returning"
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReturnOpen(false)} disabled={!!busy}>
              Cancel
            </Button>
            <Button
              disabled={!!busy || !reason.trim()}
              onClick={async () => {
                const ok = await run("return", () => rejectSalesQuotation(quote.id, reason), "Returned for changes.");
                if (ok) {
                  setReturnOpen(false);
                  setReason("");
                }
              }}
            >
              {busy === "return" && <Loader2 className="mr-2 size-4 animate-spin" />}
              Return
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

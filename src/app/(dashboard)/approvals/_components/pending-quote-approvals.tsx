"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { istWallClock } from "@/lib/india-time";
import {
  CheckCircle2Icon,
  XCircleIcon,
  EyeIcon,
  Loader2Icon,
  FileTextIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  approveSalesQuotation,
  rejectSalesQuotation,
  type PendingQuoteApproval,
} from "@/actions/sales-quotation.actions";
import { Badge } from "@/components/ui/badge";
import { Face, ListCount, listToolClass } from "@/components/ui/list-card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatINR } from "@/lib/utils";

interface Props {
  quotes: PendingQuoteApproval[];
}

// Pending quote approvals — quote approvals are tracked as a SalesQuotation
// status, not as generic ApprovalRequest rows, so they need their own section
// here that calls the quote-specific approve/reject actions.
export function PendingQuoteApprovals({ quotes: initial }: Props) {
  const router = useRouter();
  const [quotes, setQuotes] = React.useState(initial);
  const [loadingId, setLoadingId] = React.useState<string | null>(null);
  const [rejectReason, setRejectReason] = React.useState("");

  React.useEffect(() => {
    setQuotes(initial);
  }, [initial]);

  if (quotes.length === 0) return null;

  async function handleApprove(id: string) {
    setLoadingId(id);
    const res = await approveSalesQuotation(id);
    if (res.success) {
      toast.success("Quotation approved");
      setQuotes((prev) => prev.filter((q) => q.id !== id));
      router.refresh();
    } else {
      toast.error(res.error);
    }
    setLoadingId(null);
  }

  async function handleReject(id: string) {
    if (!rejectReason.trim()) {
      toast.error("A comment is required when returning a quote");
      return;
    }
    setLoadingId(id);
    const res = await rejectSalesQuotation(id, rejectReason.trim());
    if (res.success) {
      toast.success("Quotation returned for changes");
      setQuotes((prev) => prev.filter((q) => q.id !== id));
      setRejectReason("");
      router.refresh();
    } else {
      toast.error(res.error);
    }
    setLoadingId(null);
  }

  return (
    // A group of rows in the page's one list card: a faint heading band, then the rows.
    <section aria-label="Pending quote approvals" className="border-b border-[color:var(--look-rule,var(--border))]">
      <h2 className="flex items-center gap-2 border-b border-[color:var(--look-rule,var(--border))] bg-[color:var(--look-band,transparent)] px-[15px] py-2.5 text-[11.25px] font-[650] uppercase tracking-[0.038em] text-muted-foreground sm:px-[22px]">
        <FileTextIcon className="size-4 text-primary" aria-hidden />
        Pending quote approvals
        <ListCount value={quotes.length} />
      </h2>
      <ul className="divide-y divide-[color:var(--look-rule,var(--border))]">
        {quotes.map((q) => {
          const isLoading = loadingId === q.id;
          return (
            <li
              key={q.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-[15px] py-3.5 transition-colors hover:bg-[color:var(--look-hover,transparent)] sm:px-[22px]"
            >
              {/* Who asked, as the design's initials circle, then what they asked for. */}
              <div className="flex min-w-0 flex-1 basis-64 items-start gap-[11px]">
                <Face name={q.submittedByName ?? "?"} className="max-sm:hidden" />
                <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="purple" className="text-[11.75px] font-[610] leading-[1.4]">QUOTE</Badge>
                  <Link
                    href={`/quotations/${q.id}`}
                    className="truncate text-[13.7px] font-[620] tracking-[-0.012em] text-foreground hover:text-primary hover:underline"
                  >
                    {q.quoteNumber} · v{q.version}
                    {q.clientName ? ` — ${q.clientName}` : ""}
                  </Link>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  {q.occasion && <span>{q.occasion}</span>}
                  <span className="font-medium text-foreground">{formatINR(q.grandTotal)}</span>
                  <span>
                    By:{" "}
                    <span className="font-medium">{q.submittedByName ?? "Unknown"}</span>
                  </span>
                  {q.submittedAt && (
                    <span>{format(istWallClock(q.submittedAt), "dd MMM yyyy, HH:mm")}</span>
                  )}
                </div>
                </div>
              </div>

              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">
                <button
                  type="button"
                  onClick={() => handleApprove(q.id)}
                  disabled={isLoading}
                  className={listToolClass(false, "disabled:pointer-events-none disabled:opacity-50")}
                >
                  {isLoading ? (
                    <Loader2Icon className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2Icon className="size-4 text-success" />
                  )}
                  Approve
                </button>

                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <button
                      type="button"
                      disabled={isLoading}
                      className={listToolClass(false, "disabled:pointer-events-none disabled:opacity-50")}
                    >
                      <XCircleIcon className="size-4 text-destructive" />
                      Return for changes
                    </button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Return quote for changes</AlertDialogTitle>
                      <AlertDialogDescription>
                        Tell the rep what needs to change. This returns the quote to
                        draft.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <Textarea
                      placeholder="Reason..."
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      rows={3}
                    />
                    <AlertDialogFooter>
                      <AlertDialogCancel onClick={() => setRejectReason("")}>
                        Cancel
                      </AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => handleReject(q.id)}
                        className="bg-destructive text-white hover:bg-destructive/90"
                        disabled={!rejectReason.trim()}
                      >
                        Return
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>

                <Link href={`/quotations/${q.id}`} className={listToolClass()}>
                  <EyeIcon className="size-4 text-muted-foreground" aria-hidden />
                  Open
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

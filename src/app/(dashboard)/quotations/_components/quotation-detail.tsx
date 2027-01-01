"use client";

import { formatContactAddress } from "@/lib/sales/client-address";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  History,
  Mail,
  MessageCircle,
  PencilLine,
  Send,
  XCircle,
} from "lucide-react";

import { quotationResultFor, type QuotationInput, type QuotationResult } from "@/lib/sales/quotation-calc";
import { formatDate, formatDateTime } from "@/lib/utils";
import {
  approveSalesQuotation,
  reopenSalesQuotation,
  rejectSalesQuotation,
  sendSalesQuotation,
  submitSalesQuotation,
  newSalesQuotationVersion,
} from "@/actions/sales-quotation.actions";

import { RemoveQuotationButton } from "@/components/sales/remove-quotation-button";
import { StatusPill } from "@/components/shared/status-pill";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { QUOTE_STATUS_META } from "./quotations-table";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import { LOOK_CARDS_INSIDE } from "./look-cards";
import { QuotationCalculator } from "./quotation-calculator";
import { SlotBlockCard } from "./slot-block-card";
import { RevisionHistoryCard } from "./revision-history-card";
import { requestQuoteRevision, type QuotationRevisionRow } from "@/actions/quote-revision.actions";
import { REVISABLE_QUOTE_STATUSES } from "@/lib/sales/quote-revision";

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const statusMeta = (s: string) => QUOTE_STATUS_META[s] ?? { label: s, hue: "slate" as const };

interface LeadOpt {
  id: string;
  title: string;
  contactId?: string | null;
  clientName?: string | null;
  clientPhone?: string | null;
  clientEmail?: string | null;
}
interface VenueOpt {
  id: string;
  name: string;
  inHouseCateringRequired?: boolean;
  inHouseCateringNote?: string | null;
  taxSlabs?: {
    id: string;
    name: string;
    cgstRate: unknown;
    sgstRate: unknown;
    igstRate: unknown;
    isDefault: boolean;
  }[];
}

interface QuoteRow {
  id: string;
  quoteNumber: string;
  version: number;
  status: string;
  inputsJson: QuotationInput;
  outputsJson: QuotationResult | null;
  clientName: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  clientAddress?: string | null;
  occasion: string | null;
  eventDate: string | null;
  timeSlot: string | null;
  guestCount: number;
  notes: string | null;
  rejectedReason: string | null;
  pdfUrl: string | null;
  bookingId: string | null;
  slotBlockedAt: string | null;
  invoiceId: string | null;
  /** Which of the property's GST rates this quote was built on. */
  taxSlabId?: string | null;
  /** Set when "New version" replaced this quote with a newer one. */
  supersededById?: string | null;
  supersededAt?: string | null;
  /** In-place edits since approval (quotes:revise). */
  revisionCount?: number;
  lastRevisedAt?: string | null;
  sentChannel: string | null;
  sentTo: string | null;
  sentAt: string | null;
  createdBy?: { name: string | null } | null;
  submittedBy?: { name: string | null } | null;
  approvedBy?: { name: string | null } | null;
  sentBy?: { name: string | null } | null;
  lead?: { id: string; title: string } | null;
  contact?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    pincode?: string | null;
  } | null;
  venue?: { id: string; name: string } | null;
  /** An outside venue typed by hand (only when there is no venue). */
  customVenueName?: string | null;
  transitions?: { id: string; fromStatus: string | null; toStatus: string; note: string | null; createdAt: string; actor?: { name: string | null } | null }[];
}

interface QuoteRef {
  id: string;
  quoteNumber: string;
}

interface Props {
  quote: QuoteRow;
  perms: {
    canApprove: boolean;
    canSend: boolean;
    canCreate: boolean;
    canEdit: boolean;
    canBlockSlot: boolean;
    canDelete?: boolean;
    /** quotes:revise — edit an approved / sent / booked quote in place. */
    canRevise?: boolean;
  };
  leads: LeadOpt[];
  venues: VenueOpt[];
  advancePaid?: boolean;
  reducedAdvancePaid?: boolean;
  mayUseReducedAdvance?: boolean;
  /** In-place edit history, newest first. */
  revisions?: QuotationRevisionRow[];
  /** The newer version that replaced this quote, if any. */
  supersededBy?: QuoteRef | null;
  /** Older versions this quote replaced. */
  replaces?: QuoteRef[];
  /** Server-rendered vendor payments section (renders nothing without payouts:read). */
  vendorPayments?: ReactNode;
  /** False for venue-scoped CRMs: no "Other venue" choice in the editor. */
  canUseOutsideVenue?: boolean;
}

export function QuotationDetail({
  quote,
  perms,
  leads,
  venues,
  advancePaid,
  reducedAdvancePaid,
  mayUseReducedAdvance,
  revisions = [],
  supersededBy,
  replaces = [],
  vendorPayments,
  canUseOutsideVenue = true,
}: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestText, setRequestText] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [sendOpen, setSendOpen] = useState(false);
  const [sendMethod, setSendMethod] = useState<"EMAIL" | "WHATSAPP" | "MANUAL_DOWNLOAD">("EMAIL");
  const [sendTo, setSendTo] = useState(quote.clientEmail ?? quote.contact?.email ?? "");

  const isDraft = quote.status === "DRAFT";
  const isSuperseded = !!quote.supersededById;
  const hasInvoice = !!quote.invoiceId && quote.invoiceId !== "__pending__";
  // Heads / Admin / Finance edit an approved, sent or booked quote in place.
  const canReviseNow = !!perms.canRevise && REVISABLE_QUOTE_STATUSES.has(quote.status) && !isSuperseded;
  // Everyone else asks a Sales Head to make the change (owner decision, 17 Dec
  // 2026) rather than raising a second quotation for the same event.
  const canRequestRevision = !perms.canRevise && REVISABLE_QUOTE_STATUSES.has(quote.status) && !isSuperseded;
  // Frozen snapshot only while approved; otherwise what is being edited.
  const result: QuotationResult = quotationResultFor(quote);

  async function run(fn: () => Promise<{ success: boolean; error?: string }>, ok: string) {
    setBusy(true);
    try {
      const res = await fn();
      if (!res.success) return toast.error(res.error);
      toast.success(ok);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  // ---- DRAFT (or an approved quote being edited in place): the calculator ----
  if ((isDraft && perms.canEdit) || (editing && canReviseNow)) {
    const revising = editing && canReviseNow;
    const initial = {
      id: quote.id,
      // Editing in place starts from the rate the customer was quoted. A quote
      // approved before property rates existed has none in its input; its
      // frozen output carries it (reviseSalesQuotation keeps the same rate).
      input:
        revising && quote.inputsJson && quote.inputsJson.taxRate == null && Number.isFinite(result.taxRate)
          ? { ...quote.inputsJson, taxRate: result.taxRate }
          : quote.inputsJson,
      meta: {
        leadId: quote.lead?.id ?? null,
        venueId: quote.venue?.id ?? null,
        // Without this the editor starts empty and the next save clears the name.
        customVenueName: quote.venue?.id ? null : quote.customVenueName ?? null,
        contactId: quote.contact?.id ?? null,
        clientName: quote.clientName ?? undefined,
        clientPhone: quote.clientPhone ?? undefined,
        clientEmail: quote.clientEmail ?? undefined,
        // A draft saved before this field existed starts from the enquiry's address.
        // (Not when editing an issued quote: that would record an address
        // change nobody made.)
        clientAddress: revising
          ? quote.clientAddress ?? undefined
          : quote.clientAddress ?? formatContactAddress(quote.contact) ?? undefined,
        occasion: quote.occasion ?? undefined,
        eventDate: quote.eventDate ?? null,
        timeSlot: quote.timeSlot ?? undefined,
        notes: quote.notes ?? undefined,
        // Keep the GST rate this draft was built with, so reopening it does not
        // silently re-resolve to the property's current default.
        taxSlabId: quote.taxSlabId ?? null,
      },
    };
    if (editing && canReviseNow) {
      return (
        <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
          <Header quote={quote} />
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-body text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-300">
            <PencilLine className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-medium">Editing {quote.quoteNumber} in place</p>
              <p>
                The quote keeps its number and approval — no second quote is made. Every change is recorded with your
                reason.
                {hasInvoice ? " Linked invoice will be updated." : ""}
                {quote.bookingId ? " The slot is booked, so the hall, date and time slot stay as they are." : ""}
              </p>
            </div>
          </div>
          <QuotationCalculator
            leads={leads}
            venues={venues}
            initial={initial}
            revise={{ hasBooking: !!quote.bookingId, hasInvoice, onCancel: () => setEditing(false) }}
            canUseOutsideVenue={canUseOutsideVenue}
          />
        </div>
      );
    }
    return (
      <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
        <Header quote={quote} />
        {quote.rejectedReason && (
          <div className="border-destructive/20 bg-destructive/10 text-destructive rounded-xl border p-4 text-body">
            <strong>Returned for changes:</strong> {quote.rejectedReason}
          </div>
        )}
        <QuotationCalculator leads={leads} venues={venues} initial={initial} canUseOutsideVenue={canUseOutsideVenue} />
      </div>
    );
  }

  // Saved on the quotation; a quotation from before the field existed shows the
  // enquiry's address instead.
  const clientAddress = quote.clientAddress || formatContactAddress(quote.contact);

  const client =
    quote.clientName ||
    [quote.contact?.firstName, quote.contact?.lastName].filter(Boolean).join(" ") ||
    "—";

  // One plum button at a time: Send to customer when it is offered, else Edit quote.
  const mainIsSend =
    (quote.status === "APPROVED" || quote.status === "SENT") && perms.canSend && !isSuperseded;

  return (
    <div className={`space-y-6 ${LOOK_CARDS_INSIDE}`}>
      {/* The record's actions sit in the heading row: the ONE main action for
          the quotation's state in plum, the rest bordered. */}
      <Header
        quote={quote}
        actions={
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {isDraft && perms.canCreate && (
          <button type="button" className={BTN_MAIN} onClick={() => run(() => submitSalesQuotation(quote.id), "Submitted for approval.")} disabled={busy}>
            <Send className="h-4 w-4" /> Submit for approval
          </button>
        )}
        {quote.status === "PENDING_APPROVAL" && perms.canApprove && (
          <>
            <button type="button" className={BTN_MAIN} onClick={() => run(() => approveSalesQuotation(quote.id), "Approved.")} disabled={busy}>
              <CheckCircle2 className="h-4 w-4" /> Approve
            </button>
            <button type="button" className={BTN} onClick={() => setRejectOpen(true)} disabled={busy}>
              <XCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" /> Return for changes
            </button>
          </>
        )}
        {canReviseNow && (
          <button type="button" className={mainIsSend ? BTN : BTN_MAIN} onClick={() => setEditing(true)} disabled={busy}>
            <PencilLine className={mainIsSend ? "h-4 w-4 text-primary" : "h-4 w-4"} /> Edit quote
          </button>
        )}
        {canRequestRevision && (
          <button type="button" className={BTN} onClick={() => setRequestOpen(true)} disabled={busy}>
            <PencilLine className="h-4 w-4 text-primary" /> Request revision
          </button>
        )}
        {(quote.status === "APPROVED" || quote.status === "SENT") && (
          <>
            {mainIsSend && (
              <button type="button" className={BTN_MAIN} onClick={() => setSendOpen(true)} disabled={busy}>
                <Mail className="h-4 w-4" /> Send to customer
              </button>
            )}
            <a className={BTN} href={quote.pdfUrl ?? `/api/quotations/${quote.id}/pdf`} target="_blank" rel="noopener noreferrer">
              <Download className="h-4 w-4 text-sky-600 dark:text-sky-400" /> View / download PDF
            </a>
            {/* A quote with an invoice or a booked slot is changed with Edit
                quote (the invoice follows it); a copy would leave the invoice
                behind on the old one. */}
            {perms.canCreate && !isSuperseded && !hasInvoice && !quote.bookingId && (
              <button type="button" className={BTN} onClick={() => run(async () => {
                const res = await newSalesQuotationVersion(quote.id);
                if (res.success) router.push(`/quotations/${res.data.id}`);
                return res;
              }, "New version created.")} disabled={busy}>
                <Copy className="h-4 w-4 text-violet-600 dark:text-violet-400" /> New version
              </button>
            )}
          </>
        )}
        {(quote.status === "APPROVED" || quote.status === "SENT" || quote.status === "CONVERTED") &&
          perms.canApprove &&
          !quote.bookingId &&
          !hasInvoice &&
          !isSuperseded && (
            <button
              type="button"
              className={BTN}
              disabled={busy}
              onClick={() => {
                if (
                  !confirm(
                    "Reopen this quotation for editing? It returns to Draft and must be re-approved. The customer's quote link stops working until you share it again after re-approval (a link they already paid on stays). An invoice or blocked slot already raised from it is NOT changed — adjust those on the invoice/booking."
                  )
                )
                  return;
                run(() => reopenSalesQuotation(quote.id), "Reopened — the quotation is editable again.");
              }}
            >
              <PencilLine className="h-4 w-4 text-amber-600 dark:text-amber-400" /> Reopen for editing
            </button>
          )}
        {perms.canDelete && (
          <span className={`contents ${BTN_INSIDE}`}>
            <RemoveQuotationButton id={quote.id} quoteNumber={quote.quoteNumber} goTo={quote.lead ? `/leads/${quote.lead.id}` : "/quotations"} />
          </span>
        )}
        <BackToList />
      </div>
        }
      />

      {supersededBy && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-body text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-300">
          <span>
            <strong>Superseded by {supersededBy.quoteNumber}.</strong> This older copy is left out of quoted-value
            totals and can&apos;t be sent or paid.
          </span>
          <Button asChild size="sm" variant="outline">
            <Link href={`/quotations/${supersededBy.id}`}>Open {supersededBy.quoteNumber}</Link>
          </Button>
        </div>
      )}
      {!supersededBy && isSuperseded && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-body text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-300">
          <strong>Superseded.</strong> A newer version replaced this quote; it is left out of quoted-value totals.
        </div>
      )}
      {replaces.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-detail text-muted-foreground">
          <History className="h-3.5 w-3.5" />
          <span>Replaces</span>
          {replaces.map((r, i) => (
            <span key={r.id}>
              <Link href={`/quotations/${r.id}`} className="numeric font-medium text-foreground/80 hover:underline">
                {r.quoteNumber}
              </Link>
              {i < replaces.length - 1 ? "," : ""}
            </span>
          ))}
        </div>
      )}

      {quote.sentAt && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-body text-blue-700 dark:border-blue-800/50 dark:bg-blue-950/40 dark:text-blue-300">
          Sent via {quote.sentChannel} {quote.sentTo ? `to ${quote.sentTo}` : ""} on{" "}
          {formatDateTime(quote.sentAt)}.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-5">
        {/* Quote summary */}
        <Card>
          <CardHeader><CardTitle className="text-base">Quotation</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
              <Detail label="Client" value={client} />
              <Detail label="Phone" value={quote.clientPhone || "—"} numeric />
              <div className="col-span-2 sm:col-span-3">
                <Detail label="Address" value={clientAddress || "—"} />
              </div>
              <Detail label="Occasion" value={quote.occasion || "—"} />
              <Detail label="Event date" value={quote.eventDate ? formatDate(quote.eventDate) : "—"} numeric />
              <Detail label="Time slot" value={quote.timeSlot || "—"} />
              <Detail
                label="Hall"
                value={
                  quote.venue?.name ||
                  (quote.customVenueName ? `${quote.customVenueName} (outside venue)` : "—")
                }
              />
              <Detail label="Guests" value={String(quote.guestCount || "—")} numeric />
            </div>

            {/* Particulars / Plan / Amount at px-4 needs ~330px, but the card
                interior is ~295px at 375px — and the wrapper's overflow-hidden
                CLIPPED the rightmost column, i.e. the money. Stacked rows below
                `sm`; the table (now scrollable rather than clipped) from `sm`. */}
            <ul className="divide-y rounded-xl border sm:hidden">
              {result.lines.map((l) => (
                <li key={l.sl} className="space-y-1 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 text-body font-medium">
                      {l.particulars}
                    </span>
                    <span className="numeric shrink-0 text-body font-semibold">
                      {inr(l.amount)}
                    </span>
                  </div>
                  {l.plan && (
                    <p className="text-detail text-muted-foreground">{l.plan}</p>
                  )}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto rounded-xl border sm:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-muted/30">
                    <th className="px-4 py-2.5 text-left text-[12px] font-semibold text-muted-foreground">Particulars</th>
                    <th className="px-4 py-2.5 text-left text-[12px] font-semibold text-muted-foreground">Plan</th>
                    <th className="px-4 py-2.5 text-right text-[12px] font-semibold text-muted-foreground">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {result.lines.map((l) => (
                    <tr key={l.sl} className="border-t transition-colors hover:bg-muted/40">
                      <td className="px-4 py-2.5">{l.particulars}</td>
                      <td className="px-4 py-2.5 text-body text-muted-foreground">{l.plan}</td>
                      <td className="numeric px-4 py-2.5 text-right font-medium">{inr(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {quote.notes && (
              <div className="rounded-xl border bg-muted/30 p-4">
                <p className="mb-1 text-[12px] font-semibold text-muted-foreground">Remarks</p>
                <p className="text-body leading-relaxed text-muted-foreground">{quote.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>
        {/* Vendor payments (Finance / Admin only — the section renders nothing otherwise). */}
        {vendorPayments}
        </div>

        {/* Totals + schedule + timeline */}
        <div className="space-y-4">
          {(quote.status === "APPROVED" || quote.status === "SENT" || quote.status === "CONVERTED") && perms.canBlockSlot && !isSuperseded && (
            <SlotBlockCard
              quotationId={quote.id}
              venues={venues}
              defaultVenueId={quote.venue?.id ?? null}
              defaultDateISO={quote.eventDate}
              defaultPlannerSlot={quote.timeSlot}
              blocked={quote.bookingId ? { bookingId: quote.bookingId, at: quote.slotBlockedAt } : null}
              invoiceId={quote.invoiceId}
              advancePaid={advancePaid}
              reducedAdvancePaid={reducedAdvancePaid}
              mayUseReducedAdvance={mayUseReducedAdvance}
              outsideVenueName={!quote.venue?.id ? quote.customVenueName ?? null : null}
            />
          )}
          <Card>
            <CardHeader><CardTitle className="text-base">Totals</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              <Row label="Subtotal" value={inr(result.subtotal)} />
              {result.discountAmount > 0 && (
                <Row label={`Discount (${result.discountPct}%)`} value={`− ${inr(result.discountAmount)}`} muted />
              )}
              <Row
                label={`Tax (${
                  result.subtotal - result.discountAmount > 0
                    ? Math.round((result.tax / (result.subtotal - result.discountAmount)) * 100)
                    : 5
                }%)`}
                value={inr(result.tax)}
              />
              <div className="mt-2 flex items-baseline justify-between gap-4 border-t pt-3">
                <span className="text-[12px] font-semibold text-muted-foreground">Grand Total</span>
                <span className="numeric text-lg font-bold tracking-[-0.02em]">{inr(result.grandTotal)}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Payment schedule</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {result.paymentSchedule.map((p, i) => (
                <div key={i} className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium">
                      {p.label} <span className="numeric text-muted-foreground">({p.pct}%)</span>
                    </div>
                    <div className="text-body text-muted-foreground">{p.dueHint}</div>
                  </div>
                  <span className="numeric shrink-0 font-semibold">{inr(p.amount)}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          <RevisionHistoryCard revisions={revisions} />

          {quote.transitions && quote.transitions.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-base">History</CardTitle></CardHeader>
              <CardContent className="space-y-2.5 text-body">
                {quote.transitions.map((t) => (
                  <div key={t.id} className="flex justify-between gap-3">
                    <span className="min-w-0">
                      <span className="font-medium">{statusMeta(t.toStatus).label}</span>
                      {t.note ? <span className="text-muted-foreground"> — {t.note}</span> : null}
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                      {t.actor?.name ?? "—"} · <span className="numeric">{formatDate(t.createdAt)}</span>
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Reject dialog */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Return for changes</DialogTitle>
            <DialogDescription>Tell the rep what needs to change. This returns the quote to draft.</DialogDescription>
          </DialogHeader>
          <Textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason..." rows={3} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
            <Button
              disabled={busy || !rejectReason.trim()}
              onClick={() =>
                run(async () => {
                  const res = await rejectSalesQuotation(quote.id, rejectReason);
                  if (res.success) { setRejectOpen(false); setRejectReason(""); }
                  return res;
                }, "Returned for changes.")
              }
            >
              Return
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={requestOpen} onOpenChange={setRequestOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request a revision of {quote.quoteNumber}</DialogTitle>
            <DialogDescription>
              Say what should change (guests, date, menu, price…). The Sales Head is notified and edits this
              quotation, so the customer keeps one quote and any invoice follows it.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={requestText}
            onChange={(e) => setRequestText(e.target.value)}
            placeholder="e.g. Guests 250 → 300, add the live chaat counter"
            rows={3}
            maxLength={500}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRequestOpen(false)}>Cancel</Button>
            <Button
              disabled={busy || requestText.trim().length < 10}
              onClick={() =>
                run(async () => {
                  const res = await requestQuoteRevision(quote.id, requestText);
                  if (res.success) { setRequestOpen(false); setRequestText(""); }
                  return res;
                }, "Revision requested. The Sales Head has been notified.")
              }
            >
              Send request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Send dialog */}
      <Dialog open={sendOpen} onOpenChange={setSendOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send quotation to customer</DialogTitle>
            <DialogDescription>Share the approved quotation PDF.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* Email + WhatsApp + Mark Downloaded is ~360px — wider than the
                dialog interior on a 375px phone. */}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant={sendMethod === "EMAIL" ? "default" : "outline"} onClick={() => setSendMethod("EMAIL")}>
                <Mail className="h-4 w-4" /> Email
              </Button>
              <Button type="button" size="sm" variant={sendMethod === "WHATSAPP" ? "default" : "outline"} onClick={() => setSendMethod("WHATSAPP")}>
                <MessageCircle className="h-4 w-4" /> WhatsApp
              </Button>
              <Button type="button" size="sm" variant={sendMethod === "MANUAL_DOWNLOAD" ? "default" : "outline"} onClick={() => setSendMethod("MANUAL_DOWNLOAD")}>
                <Download className="h-4 w-4" /> Mark Downloaded
              </Button>
            </div>
            {sendMethod === "WHATSAPP" && (
              <p className="text-detail text-muted-foreground">
                Opens WhatsApp on the customer&apos;s chat with their quotation link ready to send. Press send in WhatsApp.
              </p>
            )}
            {sendMethod === "EMAIL" && (
              <div className="space-y-1.5">
                <Label>Recipient email</Label>
                <Input value={sendTo} onChange={(e) => setSendTo(e.target.value)} placeholder="customer@email.com" />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSendOpen(false)}>Cancel</Button>
            <Button
              disabled={busy}
              onClick={() => {
                // Open the WhatsApp tab inside the click (popup blockers allow
                // only that), then point it at the chat once the link is ready.
                const waTab = sendMethod === "WHATSAPP" ? window.open("", "_blank") : null;
                run(async () => {
                  const res = await sendSalesQuotation(quote.id, { method: sendMethod, to: sendTo });
                  if (res.success) {
                    setSendOpen(false);
                    const url = res.data?.whatsappUrl;
                    if (url) {
                      if (waTab) waTab.location.href = url;
                      else window.location.href = url;
                    }
                  } else waTab?.close();
                  return res;
                }, sendMethod === "WHATSAPP" ? "WhatsApp opened with the quote link." : "Quotation sent.");
              }}
            >
              <Send className="h-4 w-4" /> Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// The look's buttons (src/lib/ui/workspace-look.ts), 44px on a touch screen.
const BTN = `${LOOK_BUTTON} pointer-coarse:min-h-11`;
const BTN_MAIN = `${LOOK_BUTTON_MAIN} pointer-coarse:min-h-11`;
// "Remove" draws its own button (a shared component): sized here to match.
const BTN_INSIDE =
  "[&>button]:h-10 [&>button]:rounded-[10px] [&>button]:bg-card [&>button]:px-[15px] [&>button]:text-[13px] [&>button]:font-semibold";

function BackToList() {
  return (
    <Link href="/quotations" className={BTN}>
      <ArrowLeft className="h-4 w-4" /> All quotations
    </Link>
  );
}

function Header({ quote, actions }: { quote: QuoteRow; actions?: ReactNode }) {
  const edited = (quote.revisionCount ?? 0) > 0;
  return (
    <PageHeader
      eyebrow={
        <span>
          Quotation · version <span className="numeric">{quote.version}</span>
          {edited && (
            <>
              {" "}
              · edited <span className="numeric">{quote.revisionCount}</span>×
              {quote.lastRevisedAt ? <> · last <span className="numeric">{formatDate(quote.lastRevisedAt)}</span></> : null}
            </>
          )}
        </span>
      }
      title={quote.quoteNumber}
      help={
        <span className="inline-flex items-center gap-1.5">
          <StatusPill {...statusMeta(quote.status)} size="sm" />
          {quote.supersededById && <StatusPill label="Superseded" hue="amber" size="sm" />}
        </span>
      }
      actions={actions ?? <BackToList />}
    />
  );
}

/** A quiet sentence-case label over a confident value: the module's field anatomy. */
function Detail({ label, value, numeric }: { label: string; value: string; numeric?: boolean }) {
  return (
    <div className="space-y-1">
      <div className="text-[12px] font-semibold text-muted-foreground">{label}</div>
      <div className={numeric ? "numeric font-medium" : "font-medium"}>{value}</div>
    </div>
  );
}

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${muted ? "text-success" : ""}`}>
      <span className={muted ? "" : "text-muted-foreground"}>{label}</span>
      <span className="numeric">{value}</span>
    </div>
  );
}

// ============================================================
// Step 7 (Payment): paid vs total, the billed invoices with their
// installments and awaiting-verification proofs, and the existing money
// controls, reused exactly as the quotation and invoice pages use them:
//   SlotBlockCard        quotations/[id]/page.tsx props (computed by the loader)
//   PaymentLinkDialog    collectible invoice + payments:create | payments:link
//   RecordPaymentDialog  collectible invoice + payments:create (Finance/Admin)
//   PendingProofs        canDecide = payments:update
// ------------------------------------------------------------
// No hooks: renders on the server and hands the client controls their
// props. Step 7 is done when the booking is CONFIRMED / IN_PROGRESS /
// COMPLETED (the advance is met and the slot is locked).
// ============================================================

import type { ReactNode } from "react";
import Link from "next/link";
import { CalendarCheck, ExternalLink, Receipt, Wallet, CircleDollarSign, Scale } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { StatTile } from "@/components/ui/stat-tile";
import { StatusBadge } from "@/components/shared/status-badge";
import { BOOKING_STATUS_COLORS, INVOICE_STATUS_COLORS } from "@/lib/constants";
import { formatINR } from "@/lib/utils";
import { SlotBlockCard } from "@/app/(dashboard)/quotations/_components/slot-block-card";
import { PaymentLinkDialog } from "@/app/(dashboard)/invoices/[invoiceId]/_components/payment-link-dialog";
import { RecordPaymentDialog } from "@/app/(dashboard)/invoices/[invoiceId]/_components/record-payment-dialog";
import { PendingProofs } from "@/app/(dashboard)/invoices/[invoiceId]/_components/pending-proofs";
import type { LeadJourneyData } from "@/lib/sales/lead-journey.types";
import { StepNotice } from "./lead-step-section";

export interface PaymentStepProps {
  payment: LeadJourneyData["payment"];
  invoiceSummary: LeadJourneyData["invoiceSummary"];
  liveQuote: LeadJourneyData["liveQuote"];
  booking: LeadJourneyData["booking"];
  access: Pick<LeadJourneyData["access"], "canReadQuotes" | "canReadBookings" | "canReadInvoices">;
  flags: Pick<LeadJourneyData["flags"], "quoteOutOfScope" | "bookingOutOfScope">;
}

const CONFIRMED = new Set(["CONFIRMED", "IN_PROGRESS", "COMPLETED"]);
const IST = "Asia/Kolkata";
function day(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: IST });
}

export function PaymentStep({ payment, invoiceSummary, liveQuote, booking, access, flags }: PaymentStepProps) {
  if (!access.canReadQuotes && !access.canReadBookings) {
    return (
      <StepNotice title="No access">
        Payments are visible to roles that can read quotations or bookings.
      </StepNotice>
    );
  }
  if (flags.quoteOutOfScope || flags.bookingOutOfScope) {
    return (
      <StepNotice title="Handled at another venue">
        The quotation or booking for this lead belongs to a venue outside your scope, so its payments are not shown here.
      </StepNotice>
    );
  }

  const confirmed = !!booking && CONFIRMED.has(booking.status);

  // ---- Booking line ----
  const bookingLine = booking ? (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-3">
      <CalendarCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="numeric text-sm font-medium">Booking {booking.bookingNumber}</span>
      <StatusBadge status={booking.status} colorMap={BOOKING_STATUS_COLORS} />
      {booking.confirmedAt && <span className="text-meta text-muted-foreground">confirmed {day(booking.confirmedAt)}</span>}
      <Button size="sm" variant="ghost" asChild className="ml-auto">
        <Link href={`/bookings/${booking.id}`}>
          View <ExternalLink className="ml-1 size-3.5" />
        </Link>
      </Button>
    </div>
  ) : liveQuote?.bookingId && !access.canReadBookings ? (
    <p className="text-body text-muted-foreground">A slot is held for this quotation (bookings are not visible to your role).</p>
  ) : null;

  if (!liveQuote && !booking) {
    return (
      <StepNotice title="Not yet possible">
        Payment starts once a quotation is approved (Step 6): raise the advance invoice, collect the advance, and the slot locks.
      </StepNotice>
    );
  }

  // ---- Money summary ----
  let summary: ReactNode = null;
  if (invoiceSummary) {
    const total = invoiceSummary.invoiced > 0 ? invoiceSummary.invoiced : invoiceSummary.quoteTotal ?? 0;
    const pct = total > 0 ? Math.min(100, Math.round((invoiceSummary.paid / total) * 100)) : 0;
    const totalLabel = invoiceSummary.invoiced > 0 ? "Invoiced" : "Quotation total";
    summary = (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatTile label="Paid" value={<span className="numeric">{formatINR(invoiceSummary.paid)}</span>} accent="emerald" icon={<Wallet className="size-4" />} />
          <StatTile label={totalLabel} value={<span className="numeric">{formatINR(total)}</span>} accent="indigo" icon={<Receipt className="size-4" />} />
          <StatTile
            label="Balance due"
            value={<span className="numeric">{formatINR(invoiceSummary.invoiced > 0 ? invoiceSummary.balanceDue : Math.max(0, total - invoiceSummary.paid))}</span>}
            accent="amber"
            icon={<Scale className="size-4" />}
            className="col-span-2 sm:col-span-1"
          />
        </div>
        {total > 0 && (
          <div className="space-y-1">
            <Progress value={pct} className="h-2 [&>div]:bg-success" aria-label={`${pct}% paid`} />
            <p className="numeric text-meta text-muted-foreground">
              {pct}% paid{invoiceSummary.invoiceCount === 0 ? " · nothing invoiced yet" : ` · ${invoiceSummary.invoiceCount} invoice${invoiceSummary.invoiceCount === 1 ? "" : "s"}`}
            </p>
          </div>
        )}
      </div>
    );
  } else if (!access.canReadInvoices) {
    summary = (
      <p className="flex items-center gap-2 text-body text-muted-foreground">
        <CircleDollarSign className="size-4 shrink-0" aria-hidden />
        Invoice amounts are visible to roles that can read invoices.
      </p>
    );
  }

  // ---- Status line ----
  let statusNote: string | null = null;
  if (confirmed) statusNote = "The advance is in and the booking is confirmed.";
  else if (booking && (booking.status === "HOLD" || booking.status === "TENTATIVE"))
    statusNote = "The slot is held. It locks automatically once the advance is paid.";
  else if (liveQuote && !liveQuote.approvedAt) statusNote = "Payment opens once the quotation is approved (Step 6).";
  else if (liveQuote && !liveQuote.invoiceId)
    statusNote = payment?.slotBlock
      ? "No advance invoice yet. Raise it from the slot card below."
      : "No advance invoice yet.";
  else if (liveQuote?.invoiceId) statusNote = "Advance invoice raised; waiting for the advance.";

  const invoices = payment?.invoices ?? [];
  const showSlotCard = !!payment?.slotBlock && !confirmed;

  return (
    <div className="space-y-4">
      {statusNote && <p className="text-body text-muted-foreground">{statusNote}</p>}
      {bookingLine}
      {summary}

      {(invoices.length > 0 || showSlotCard) && (
        // Stable target for the lead page's next-step bar: the money controls.
        <div id="payment-actions" className="scroll-mt-24 space-y-4">
          {invoices.length > 0 && (
            <div className="space-y-3">
              <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">Invoices</p>
              {invoices.map((inv) => (
                <div key={inv.id} className="space-y-3 rounded-xl border px-3 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/invoices/${inv.id}`} className="numeric text-sm font-medium hover:underline">
                      {inv.invoiceNumber}
                    </Link>
                    <StatusBadge status={inv.status} colorMap={INVOICE_STATUS_COLORS} />
                    <span className="numeric ml-auto text-meta text-muted-foreground">
                      {formatINR(inv.paidAmount)} of {formatINR(inv.totalAmount)} · {formatINR(inv.balanceDue)} due
                    </span>
                  </div>

                  {inv.installments.length > 0 && (
                    <ul className="divide-y rounded-lg bg-muted/30">
                      {inv.installments.map((i) => (
                        <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                          <span className="min-w-0 break-words text-sm">{i.label}</span>
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="numeric text-sm font-medium">{formatINR(i.amount)}</span>
                            <span className="numeric text-meta text-muted-foreground">
                              {i.paidAt ? `paid ${day(i.paidAt)}` : `due ${day(i.dueDate)}`}
                            </span>
                            <StatusBadge
                              status={i.status}
                              label={i.status === "COMPLETED" ? "Paid" : undefined}
                              colorMap={{
                                COMPLETED: "bg-green-100 text-green-800 border-green-200",
                                PENDING: "bg-amber-100 text-amber-800 border-amber-200",
                                PROCESSING: "bg-blue-100 text-blue-800 border-blue-200",
                                FAILED: "bg-red-100 text-red-800 border-red-200",
                              }}
                            />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {inv.collectible && payment && (payment.canCreatePaymentLink || payment.canRecordPayment) && (
                    <div className="flex flex-wrap gap-2">
                      {payment.canCreatePaymentLink && (
                        <PaymentLinkDialog
                          invoiceId={inv.id}
                          invoiceNumber={inv.invoiceNumber}
                          balanceDue={inv.balanceDue}
                          totalAmount={inv.totalAmount}
                        />
                      )}
                      {payment.canRecordPayment && <RecordPaymentDialog invoiceId={inv.id} balanceDue={inv.balanceDue} />}
                    </div>
                  )}

                  {inv.pendingProofs.length > 0 && payment && (
                    <PendingProofs payments={inv.pendingProofs} canDecide={payment.canDecideProofs} collectible={inv.collectible} />
                  )}
                </div>
              ))}
            </div>
          )}

          {showSlotCard && payment?.slotBlock && (
            <div className="space-y-2">
              <SlotBlockCard {...payment.slotBlock} />
              {!payment.slotBlock.invoiceId && !payment.slotBlock.blocked && (
                <p className="text-meta text-muted-foreground">Raising the advance invoice opens the invoice page.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

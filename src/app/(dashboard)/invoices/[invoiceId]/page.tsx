import { notFound } from "next/navigation";
import Link from "next/link";
import { PencilIcon } from "lucide-react";
import { getInvoice } from "@/actions/invoice.actions";
import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { PageHeader } from "@/components/layout/page-header";
import { HEAD_BUTTONS } from "../../finance/_lib/look";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { INVOICE_STATUS_COLORS } from "@/lib/constants";
import { formatINR } from "@/lib/utils";
import { isCollectibleInvoice, isIssuedInvoice } from "@/lib/finance/issued-invoices";
import { invoicePresentation } from "@/lib/finance/invoice-presentation";
import { InvoicePreview } from "./_components/invoice-preview";
import { RecordPaymentDialog } from "./_components/record-payment-dialog";
import { AdjustAmountsDialog } from "./_components/adjust-amounts-dialog";
import { PendingProofs } from "./_components/pending-proofs";
import { InstallmentPlanDialog } from "./_components/installment-plan-dialog";
import { PaymentLinkDialog } from "./_components/payment-link-dialog";
import { DownloadPdfButton } from "./_components/download-pdf-button";
import { SendInvoiceButton } from "./_components/send-invoice-button";
import { draftInvoiceRights, mayEditDraft } from "@/lib/payments/draft-invoice-access";
import {
  CancelInvoiceDialog,
  InvoiceCancellationBanner,
} from "./_components/cancel-invoice-dialog";

export const metadata = {
  title: "Invoice details",
};

interface InvoiceDetailPageProps {
  params: Promise<{ invoiceId: string }>;
}

export default async function InvoiceDetailPage({
  params,
}: InvoiceDetailPageProps) {
  const { invoiceId } = await params;
  const result = await getInvoice(invoiceId);

  if (!result.success || !result.data) {
    notFound();
  }

  const invoice = result.data;
  const statusColors = INVOICE_STATUS_COLORS[invoice.status] || "";
  // "PARTIALLY_PAID" reads "Partially paid".
  const statusWords = invoice.status.replace(/_/g, " ").toLowerCase();
  const statusLabel = statusWords.charAt(0).toUpperCase() + statusWords.slice(1);

  const session = await auth();
  const role = (session?.user?.role as string) ?? "";
  const canRequestCancel = hasPermission(role, "invoices:update");
  // Show each control only to roles whose action will accept it: Finance holds
  // invoices:update (Adjust amounts) and payments:update (verify/reject proofs);
  // Sales may edit their own drafts (src/lib/payments/draft-invoice-access.ts).
  const canAdjust = hasPermission(role, "invoices:update");
  const canDecideProofs = hasPermission(role, "payments:update");
  const canSend = hasPermission(role, "invoices:send");
  const canEdit = mayEditDraft(draftInvoiceRights(role, session?.user?.id), invoice);
  // createInstallmentPlan needs invoices:create and refuses once any money is
  // on the invoice (a plan would ignore what's already been collected).
  const canPlanInstallments = hasPermission(role, "invoices:create") && Number(invoice.paidAmount) === 0;
  const isCancelManager = hasPermission(role, "invoices:cancel");
  // Cancellation is blocked server-side once any money is collected — the
  // payments must be cancelled first. Reflect that in the UI instead of
  // offering a button the server will always reject.
  const hasCollectedMoney = Number(invoice.paidAmount) > 0;
  // Only a billed invoice is cancelled (finance's billed rule: a draft is
  // deleted instead, and a cancelled one is already void).
  const cancellableStatus = isIssuedInvoice(invoice.status) && !invoice.cancelPending;
  const isCancellable = cancellableStatus && !hasCollectedMoney;
  // What is still owed on it, or why nothing is, as the PDF, the portal and the
  // customer app show it: a full refund puts balanceDue back to the total.
  const balance = invoicePresentation({ status: invoice.status, balanceDue: Number(invoice.balanceDue) });

  // Resolve the requester's name for the pending-cancellation banner.
  let requestedByName: string | null = null;
  if (invoice.cancelPending && invoice.cancelRequestedById) {
    const requester = await prisma.user.findUnique({
      where: { id: invoice.cancelRequestedById },
      select: { name: true, email: true },
    });
    requestedByName = requester?.name || requester?.email || null;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className={HEAD_BUTTONS}
        eyebrow={
          <span>
            <span className="numeric">{formatINR(invoice.totalAmount)}</span>{" "}
            total ·{" "}
            {balance.kind === "owed" ? (
              <>
                <span className="numeric">{balance.balanceLabel}</span> due
              </>
            ) : (
              balance.balanceLabel
            )}
          </span>
        }
        title={`Invoice ${invoice.invoiceNumber}`}
        description={`${invoice.contact.firstName} ${invoice.contact.lastName}${invoice.contact.company ? ` — ${invoice.contact.company}` : ""}`}
        actions={
        /* Up to seven actions live here (PDF, Edit, Send, Adjust, Payment
            link, Record payment, Installments, Cancel). They wrap, so the row
            never drags the page sideways on a phone. HEAD_BUTTONS gives each
            one the heading's 40px shape; Record payment is the main action. */
        <div className={`flex flex-wrap items-center gap-2 ${HEAD_BUTTONS}`}>
          <DownloadPdfButton invoiceId={invoiceId} />
          {canEdit && (
            <Button variant="outline" size="sm" asChild>
              <Link href={`/invoices/${invoiceId}/edit`}>
                <PencilIcon className="mr-2 size-4" />
                Edit
              </Link>
            </Button>
          )}
          {invoice.status === "DRAFT" && canSend && <SendInvoiceButton invoiceId={invoiceId} />}
          {canAdjust && isIssuedInvoice(invoice.status) && (
            <AdjustAmountsDialog
              invoiceId={invoice.id}
              totalAmount={Number(invoice.totalAmount)}
              paidAmount={Number(invoice.paidAmount)}
            />
          )}
          {/* Money is only collected on an owed invoice (finance's owed rule,
              the one recordPayment enforces): never a paid, cancelled, draft
              or fully refunded one. */}
          {isCollectibleInvoice(invoice.status) && (
              <>
                <PaymentLinkDialog
                  invoiceId={invoice.id}
                  invoiceNumber={invoice.invoiceNumber}
                  balanceDue={Number(invoice.balanceDue)}
                  totalAmount={Number(invoice.totalAmount)}
                />
                {/* Recording money received is Finance's job (payments:create);
                    Sales saw the button and got "Insufficient permissions". */}
                {hasPermission(role, "payments:create") && (
                  <RecordPaymentDialog
                    invoiceId={invoice.id}
                    balanceDue={Number(invoice.balanceDue)}
                  />
                )}
              </>
            )}
          {invoice.status !== "PAID" &&
            invoice.status !== "CANCELLED" &&
            invoice.installments.length === 0 &&
            canPlanInstallments && (
              <InstallmentPlanDialog
                invoiceId={invoice.id}
                totalAmount={Number(invoice.totalAmount)}
                eventDate={invoice.booking?.date ?? null}
              />
            )}
          {canRequestCancel && isCancellable && (
            <CancelInvoiceDialog invoiceId={invoice.id} isManager={isCancelManager} />
          )}
          {canRequestCancel && cancellableStatus && hasCollectedMoney && (
            <Button
              variant="outline"
              size="sm"
              disabled
              title="Cancel the payments on this invoice first."
            >
              Cancel
            </Button>
          )}
        </div>
        }
      >
        <Badge variant="outline" className={`${statusColors} border text-[12px]`}>
          {statusLabel}
        </Badge>
      </PageHeader>

      {invoice.cancelPending && (
        <InvoiceCancellationBanner
          invoiceId={invoice.id}
          isManager={isCancelManager}
          reason={invoice.cancelReason ?? null}
          requestedByName={requestedByName}
        />
      )}

      <PendingProofs
        payments={invoice.payments as never}
        canDecide={canDecideProofs}
        collectible={isCollectibleInvoice(invoice.status)}
      />

      <InvoicePreview invoice={invoice} />
    </div>
  );
}

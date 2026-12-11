import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import {
  IndianRupeeIcon,
  CalendarIcon,
  FileTextIcon,
  UserIcon,
  TagIcon,
  ArrowLeftIcon,
  WalletIcon,
} from "lucide-react";

import { getPayoutById } from "@/actions/payout.actions";
import { PageHeader } from "@/components/layout/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { PAYOUT_STATUS_COLORS, PAYOUT_TYPE_LABELS } from "@/lib/constants";
import { formatINR } from "@/lib/utils";
import { PayoutActions } from "./_components/payout-actions";
import { ViewProofButton } from "../_components/payment-details-fields";
import { VENDOR_PAYMENT_MODE_LABEL as PAYMENT_MODE_LABEL } from "@/lib/finance/vendor-payables-plan";

export const metadata: Metadata = { title: "Payout Details" };

// ============================================================
// Payout Detail Page
// ============================================================

interface PayoutDetailPageProps {
  params: Promise<{ payoutId: string }>;
}

export default async function PayoutDetailPage({
  params,
}: PayoutDetailPageProps) {
  const { payoutId } = await params;
  const result = await getPayoutById(payoutId);

  if (!result.success || !result.data) {
    notFound();
  }

  const payout = result.data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-3">
        <Button
          variant="ghost"
          size="sm"
          asChild
          className="-ml-2 h-7 text-body text-muted-foreground"
        >
          <Link href="/payouts">
            <ArrowLeftIcon className="mr-1.5 size-3.5" />
            All payouts
          </Link>
        </Button>
        <PageHeader
          icon={WalletIcon}
          accent="teal"
          eyebrow={
            <span>
              {PAYOUT_TYPE_LABELS[payout.type] || payout.type} ·{" "}
              <span className="numeric">{formatINR(payout.amount)}</span>
            </span>
          }
          title={payout.referenceNumber || "Payout Details"}
        >
          <StatusBadge status={payout.status} colorMap={PAYOUT_STATUS_COLORS} />
          <PayoutActions payoutId={payout.id} status={payout.status} />
        </PageHeader>
      </div>

      {/* Detail Cards */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Payout Information */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Payout Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              <IndianRupeeIcon className="text-muted-foreground size-4 shrink-0" />
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Amount</p>
                <p className="numeric text-title font-bold text-success">
                  {formatINR(payout.amount)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <TagIcon className="text-muted-foreground size-4 shrink-0" />
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Type</p>
                <Badge variant="outline" className="mt-0.5">
                  {PAYOUT_TYPE_LABELS[payout.type] || payout.type}
                </Badge>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <FileTextIcon className="text-muted-foreground size-4 shrink-0" />
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Reference Number</p>
                <p className="numeric text-body font-medium">
                  {payout.referenceNumber || "--"}
                </p>
              </div>
            </div>
            {payout.description && (
              <>
                <Separator />
                <div>
                  <p className="mb-1 text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">
                    Description
                  </p>
                  <p className="text-sm">{payout.description}</p>
                </div>
              </>
            )}
            {payout.notes && (
              <div>
                <p className="mb-1 text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Notes</p>
                <p className="text-sm whitespace-pre-wrap text-muted-foreground">
                  {payout.notes}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Status & Dates */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Status & Timeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="size-4 shrink-0" />
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Status</p>
                <StatusBadge
                  status={payout.status}
                  colorMap={PAYOUT_STATUS_COLORS}
                  className="mt-0.5"
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <CalendarIcon className="text-muted-foreground size-4 shrink-0" />
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Created At</p>
                <p className="numeric text-body">
                  {format(new Date(payout.createdAt), "dd MMM yyyy, hh:mm a")}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <CalendarIcon className="text-muted-foreground size-4 shrink-0" />
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Last Updated</p>
                <p className="numeric text-body">
                  {format(new Date(payout.updatedAt), "dd MMM yyyy, hh:mm a")}
                </p>
              </div>
            </div>
            {payout.paidAt && (
              <div className="flex items-center gap-3">
                <CalendarIcon className="text-muted-foreground size-4 shrink-0" />
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Paid At</p>
                  <p className="numeric text-body font-medium text-success">
                    {format(new Date(payout.paidAt), "dd MMM yyyy, hh:mm a")}
                  </p>
                </div>
              </div>
            )}
            {payout.approvedById && (
              <div className="flex items-center gap-3">
                <UserIcon className="text-muted-foreground size-4 shrink-0" />
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Approved By</p>
                  <p className="text-sm">{payout.approvedByName ?? payout.approvedById}</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Vendor Card */}
        {payout.vendor && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center justify-between">
                <span>Vendor</span>
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`/vendors/${payout.vendor.id}`}>
                    View Vendor
                  </Link>
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Name</p>
                <p className="text-sm font-medium">{payout.vendor.name}</p>
              </div>
              {payout.vendor.email && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Email</p>
                  <p className="text-sm">{payout.vendor.email}</p>
                </div>
              )}
              {payout.vendor.phone && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Phone</p>
                  <p className="text-sm">{payout.vendor.phone}</p>
                </div>
              )}
              {payout.vendor.category && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Category</p>
                  <p className="text-sm">{payout.vendor.category}</p>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Booking Card */}
        {payout.booking && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center justify-between">
                <span>Booking</span>
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`/bookings/${payout.booking.id}`}>
                    View Booking
                  </Link>
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Booking Number</p>
                <p className="numeric text-body font-medium">
                  {payout.booking.bookingNumber}
                </p>
              </div>
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Event Name</p>
                <p className="text-sm font-medium">{payout.booking.eventName}</p>
              </div>
              {payout.booking.date && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Event Date</p>
                  <p className="numeric text-body">
                    {format(new Date(payout.booking.date), "dd MMM yyyy")}
                  </p>
                </div>
              )}
              {payout.booking.totalAmount != null && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Booking Total</p>
                  <p className="numeric text-body font-semibold">
                    {formatINR(payout.booking.totalAmount)}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Payment details — the real transfer Finance recorded */}
        {(payout.paidOn || payout.paymentMode || payout.transactionRef || payout.hasProof) && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center justify-between">
                <span>Payment details</span>
                {payout.hasProof && <ViewProofButton payoutId={payout.id} />}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {payout.paidOn && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Paid on</p>
                  <p className="numeric text-body font-medium">
                    {new Date(payout.paidOn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
                  </p>
                </div>
              )}
              {payout.paymentMode && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Mode</p>
                  <Badge variant="outline" className="mt-0.5">
                    {PAYMENT_MODE_LABEL[payout.paymentMode] ?? payout.paymentMode}
                  </Badge>
                </div>
              )}
              {payout.transactionRef && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">
                    {payout.paymentMode === "CHEQUE" ? "Cheque number" : "UTR / reference"}
                  </p>
                  <p className="numeric text-body font-medium break-all">{payout.transactionRef}</p>
                </div>
              )}
              {payout.recordedByName && (
                <div>
                  <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Recorded by</p>
                  <p className="text-sm">{payout.recordedByName}</p>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Linked Bill Card */}
        {payout.bill && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center justify-between">
                <span>Linked Bill</span>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/payouts/vendor-payments">Vendor Payments</Link>
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Bill Number</p>
                <p className="numeric text-body font-medium">
                  {payout.bill.billNumber}
                </p>
              </div>
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Bill Amount</p>
                <p className="numeric text-body font-semibold">
                  {formatINR(payout.bill.amount)}
                </p>
              </div>
              <div>
                <p className="text-meta font-medium uppercase tracking-[0.06em] text-muted-foreground">Status</p>
                <Badge variant="outline" className="mt-0.5">
                  {payout.bill.status}
                </Badge>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

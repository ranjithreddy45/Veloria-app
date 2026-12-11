// ============================================================
// The quotation's vendor payment section (INTERNAL — Finance/Admin only).
//   Before booking: "Vendor cost preview" — vendor, service, qty × vendor
//     price = amount, the total, and the margin against the quote.
//   After the slot is blocked (CONVERTED): the live vendor payment entries
//     with paid / outstanding / status, linking to Vendor Payments.
// Renders nothing for anyone without payouts:read, and never reaches the
// customer (the share link / PDF don't use this component).
// ============================================================

import Link from "next/link";
import { HandCoinsIcon, ArrowUpRightIcon, LockIcon } from "lucide-react";

import { auth } from "@/../auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusPill } from "@/components/shared/status-pill";
import { cn } from "@/lib/utils";
import { quotationResultFor, type QuotationInput, type QuotationResult } from "@/lib/sales/quotation-calc";
import { VENDOR_MODULE_CATEGORY_LABELS } from "@/lib/constants";
import { loadResolvedVendorLines } from "@/lib/finance/vendor-payables";
import { round2, type PlanQuoteLine } from "@/lib/finance/vendor-payables-plan";
import {
  VENDOR_PAYMENT_STATUS_HUE,
  VENDOR_PAYMENT_STATUS_LABEL,
  vendorPaymentSummary,
} from "@/lib/finance/vendor-payment-status";
import { RefreshQuoteVendorBillsButton } from "@/app/(dashboard)/payouts/vendor-payments/_components/refresh-quote-vendor-bills-button";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const money = (n: number) => inr.format(n).replace(/\.00$/, "");
const catLabel = (c: string | null | undefined) => (c ? VENDOR_MODULE_CATEGORY_LABELS[c] ?? c : null);

const HEAD_ROW =
  "bg-muted/30 hover:bg-muted/30 [&>th]:h-9 [&>th]:text-meta [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-[0.05em] [&>th]:text-muted-foreground";

export async function QuoteVendorPayments({ quotationId }: { quotationId: string }) {
  const session = await auth();
  const role = (session?.user?.role as string | undefined) ?? "";
  if (!session?.user?.id || !hasPermission(role, "payouts:read")) return null;
  const canRecord = hasPermission(role, "payouts:approve");

  const q = await prisma.salesQuotation.findUnique({
    where: { id: quotationId },
    select: { id: true, quoteNumber: true, status: true, bookingId: true, inputsJson: true, outputsJson: true, grandTotal: true },
  });
  if (!q) return null;

  const inputs = (q.inputsJson ?? {}) as unknown as QuotationInput;
  const packageLines = (Array.isArray(inputs.packageLines) ? inputs.packageLines : []) as PlanQuoteLine[];
  const hasVendorLines = packageLines.some((l) => typeof l?.vendorPackageId === "string" && l.vendorPackageId);
  const booked = q.status === "CONVERTED" && !!q.bookingId;

  let result: QuotationResult | null = null;
  try {
    result = quotationResultFor({ status: q.status, outputsJson: q.outputsJson as unknown as QuotationResult | null, inputsJson: inputs });
  } catch {
    result = null;
  }
  const quoteBeforeGst = result ? result.taxableAmount : Number(q.grandTotal);
  const quoteTotal = result ? result.grandTotal : Number(q.grandTotal);

  // ---------------- Live entries (after the slot is blocked) ----------------
  const bills = booked
    ? await prisma.vendorBill.findMany({
        where: { quotationId: q.id, status: { not: "CANCELLED" } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true, billNumber: true, status: true, vendorId: true, vendorPackageId: true, description: true, category: true,
          quotedQty: true, unitCost: true, amount: true, nettedAdvanceAmount: true,
          payouts: { where: { status: "PAID" }, select: { amount: true } },
        },
      })
    : [];

  if (!hasVendorLines && bills.length === 0) return null;

  if (booked && bills.length > 0) {
    const [vendors, packages] = await Promise.all([
      prisma.vendor.findMany({ where: { id: { in: Array.from(new Set(bills.map((b) => b.vendorId))) } }, select: { id: true, name: true } }),
      prisma.vendorPackage.findMany({
        where: { id: { in: bills.map((b) => b.vendorPackageId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      }),
    ]);
    const vName = new Map(vendors.map((v) => [v.id, v.name]));
    const pName = new Map(packages.map((p) => [p.id, p.name]));
    const rows = bills.map((b) => {
      const s = vendorPaymentSummary({
        amount: Number(b.amount),
        paidPayouts: b.payouts.reduce((t, p) => t + Number(p.amount), 0),
        nettedAdvance: Number(b.nettedAdvanceAmount ?? 0),
      });
      return {
        id: b.id,
        billNumber: b.billNumber,
        draft: b.status === "DRAFT",
        vendor: vName.get(b.vendorId) ?? "Unknown vendor",
        service: (b.vendorPackageId && pName.get(b.vendorPackageId)) || b.description?.split(" — ")[0] || "Vendor services",
        category: catLabel(b.category),
        qty: b.quotedQty,
        unitCost: b.unitCost == null ? null : Number(b.unitCost),
        ...s,
      };
    });
    const total = round2(rows.reduce((t, r) => t + r.amount, 0));
    const paid = round2(rows.reduce((t, r) => t + Math.min(r.paid, r.amount), 0));
    const outstanding = round2(rows.reduce((t, r) => t + r.outstanding, 0));
    const overall = vendorPaymentSummary({ amount: total, paidPayouts: paid });

    return (
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <HandCoinsIcon className="size-4 text-muted-foreground" />
              Vendor payments
              <StatusPill label={VENDOR_PAYMENT_STATUS_LABEL[overall.status]} hue={VENDOR_PAYMENT_STATUS_HUE[overall.status]} size="xs" />
            </CardTitle>
            <CardDescription className="flex items-center gap-1">
              <LockIcon className="size-3" />
              Internal — what we owe each vendor for this event. Customers never see this.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canRecord && <RefreshQuoteVendorBillsButton quotationId={q.id} />}
            <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
              <Link href={`/payouts/vendor-payments?q=${encodeURIComponent(q.quoteNumber)}`}>
                Vendor Payments
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 px-0">
          <Table>
            <TableHeader>
              <TableRow className={HEAD_ROW}>
                <TableHead className="pl-6">Vendor</TableHead>
                <TableHead>Service</TableHead>
                <TableHead className="text-right">Vendor amount</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead className="pr-6">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-6">
                    <span className="block font-medium">{r.vendor}</span>
                    <span className="block text-xs text-muted-foreground numeric">
                      {r.billNumber}
                      {r.draft ? " · awaiting approval" : ""}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="block">{r.service}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[r.category, r.qty != null && r.unitCost != null ? `${r.qty} × ${money(r.unitCost)}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell className="numeric text-right font-semibold">{money(r.amount)}</TableCell>
                  <TableCell className="numeric text-right text-success">{money(r.paid)}</TableCell>
                  <TableCell className={cn("numeric text-right font-semibold", r.outstanding > 0 ? "text-destructive" : "text-muted-foreground")}>
                    {money(r.outstanding)}
                  </TableCell>
                  <TableCell className="pr-6">
                    <StatusPill label={VENDOR_PAYMENT_STATUS_LABEL[r.status]} hue={VENDOR_PAYMENT_STATUS_HUE[r.status]} size="xs" />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="pl-6 font-semibold" colSpan={2}>
                  Total
                </TableCell>
                <TableCell className="numeric text-right font-semibold">{money(total)}</TableCell>
                <TableCell className="numeric text-right font-semibold text-success">{money(paid)}</TableCell>
                <TableCell className="numeric text-right font-semibold">{money(outstanding)}</TableCell>
                <TableCell className="pr-6" />
              </TableRow>
            </TableFooter>
          </Table>
          <MarginLine quoteBeforeGst={quoteBeforeGst} quoteTotal={quoteTotal} vendorTotal={total} />
        </CardContent>
      </Card>
    );
  }

  // ---------------- Preview (before booking, or booked with no entries yet) ----------------
  const lines = await loadResolvedVendorLines(prisma, packageLines);
  if (lines.length === 0) return null;
  const vendorIds = Array.from(new Set(lines.map((l) => l.vendorId).filter((x): x is string => !!x)));
  const vendors = vendorIds.length ? await prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { id: true, name: true } }) : [];
  const vName = new Map(vendors.map((v) => [v.id, v.name]));
  const payable = lines.filter((l) => !l.skipReason);
  const total = round2(payable.reduce((t, l) => t + l.amount, 0));
  const anyFallback = payable.some((l) => l.usedFallback);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <HandCoinsIcon className="size-4 text-muted-foreground" />
            Vendor cost preview
            <StatusPill label="Internal" hue="slate" size="xs" />
          </CardTitle>
          <CardDescription className="flex items-center gap-1">
            <LockIcon className="size-3" />
            {booked
              ? "This booking has no vendor payment entries yet. Raise them to start tracking what each vendor is paid."
              : "What this quote will owe vendors. Payment entries are raised when the slot is blocked. Customers never see this."}
          </CardDescription>
        </div>
        {booked && canRecord && <RefreshQuoteVendorBillsButton quotationId={q.id} label="Raise vendor entries" />}
      </CardHeader>
      <CardContent className="space-y-3 px-0">
        <Table>
          <TableHeader>
            <TableRow className={HEAD_ROW}>
              <TableHead className="pl-6">Vendor</TableHead>
              <TableHead>Service</TableHead>
              <TableHead className="text-right">Qty × vendor price</TableHead>
              <TableHead className="pr-6 text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l) => (
              <TableRow key={l.key} className={l.skipReason ? "text-muted-foreground" : undefined}>
                <TableCell className="pl-6 font-medium">{(l.vendorId && vName.get(l.vendorId)) || "—"}</TableCell>
                <TableCell>
                  <span className="block">{l.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {l.skipReason ? `Not counted: ${l.skipReason}` : catLabel(l.category)}
                  </span>
                </TableCell>
                <TableCell className="numeric text-right">
                  {l.unitCost != null ? `${l.qty} × ${money(l.unitCost)}${l.usedFallback ? " *" : ""}` : "—"}
                </TableCell>
                <TableCell className="numeric pr-6 text-right font-semibold">{l.skipReason ? "—" : money(l.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="pl-6 font-semibold" colSpan={3}>
                Total vendor cost
              </TableCell>
              <TableCell className="numeric pr-6 text-right font-semibold">{money(total)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
        {anyFallback && (
          <p className="px-6 text-xs text-muted-foreground">
            * Today&apos;s catalogue vendor price — the quote has no vendor cost frozen yet (it is frozen when the quote is approved).
          </p>
        )}
        <MarginLine quoteBeforeGst={quoteBeforeGst} quoteTotal={quoteTotal} vendorTotal={total} />
      </CardContent>
    </Card>
  );
}

function MarginLine({ quoteBeforeGst, quoteTotal, vendorTotal }: { quoteBeforeGst: number; quoteTotal: number; vendorTotal: number }) {
  const margin = round2(quoteBeforeGst - vendorTotal);
  const pct = quoteBeforeGst > 0 ? Math.round((margin / quoteBeforeGst) * 1000) / 10 : null;
  return (
    <div className="mx-6 grid gap-2 rounded-2xl border border-border/60 bg-muted/30 p-3 text-sm sm:grid-cols-3">
      <div>
        <p className="text-xs text-muted-foreground">Quote total</p>
        <p className="numeric font-semibold">{money(quoteTotal)}</p>
        <p className="numeric text-xs text-muted-foreground">{money(quoteBeforeGst)} before GST</p>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">Vendor cost</p>
        <p className="numeric font-semibold">{money(vendorTotal)}</p>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">Margin (before GST)</p>
        <p className={cn("numeric font-semibold", margin < 0 ? "text-destructive" : "text-success")}>
          {money(margin)}
          {pct != null && <span className="ml-1 text-xs font-normal text-muted-foreground">({pct}%)</span>}
        </p>
      </div>
    </div>
  );
}

"use client";

// ============================================================
// The payment details Finance records for a vendor transfer: the date it
// went out, how (NEFT/RTGS/IMPS/UPI/cheque/cash/other), the bank's UTR or
// cheque number (required unless cash) and an optional proof (screenshot /
// bank advice). Shared by "Mark as paid" on a payout and "Record payment" on
// Vendor Payments, so both collect exactly the same thing.
// ============================================================

import * as React from "react";
import { toast } from "sonner";
import { FileCheck2Icon, XIcon } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FileUpload } from "@/components/ui/file-upload";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PAYMENT_MODES } from "@/lib/finance/vendor-payment-status";
import { VENDOR_PAYMENT_MODE_LABEL as PAYMENT_MODE_LABEL } from "@/lib/finance/vendor-payables-plan";
import { getPayoutProof } from "@/actions/payout.actions";


export type PaymentDetailsValue = {
  paidOn: string;
  paymentMode: string;
  transactionRef: string;
  proofUrl: string;
  proofName: string;
};

/** Today's date in India as YYYY-MM-DD (the browser may not be in IST). */
export function todayInIndia(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function emptyPaymentDetails(): PaymentDetailsValue {
  return { paidOn: todayInIndia(), paymentMode: "NEFT", transactionRef: "", proofUrl: "", proofName: "" };
}

/** Client-side mirror of the server rule, for an instant message. The server re-checks. */
export function paymentDetailsError(v: PaymentDetailsValue): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.paidOn)) return "Enter the date the money was paid.";
  if (v.paidOn > todayInIndia()) return "The payment date can't be in the future.";
  if (!v.paymentMode) return "Pick how it was paid.";
  if (v.paymentMode !== "CASH" && !v.transactionRef.trim()) {
    return v.paymentMode === "CHEQUE" ? "Enter the cheque number." : "Enter the UTR / transaction reference from the bank.";
  }
  return null;
}

export function PaymentDetailsFields({
  value,
  onChange,
  idPrefix,
  disabled,
}: {
  value: PaymentDetailsValue;
  onChange: (next: PaymentDetailsValue) => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  const set = (patch: Partial<PaymentDetailsValue>) => onChange({ ...value, ...patch });
  const refLabel =
    value.paymentMode === "CHEQUE" ? "Cheque number" : value.paymentMode === "UPI" ? "UPI reference" : "UTR / transaction reference";

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-paid-on`}>Paid on</Label>
          <Input
            id={`${idPrefix}-paid-on`}
            type="date"
            max={todayInIndia()}
            value={value.paidOn}
            disabled={disabled}
            onChange={(e) => set({ paidOn: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-mode`}>Payment mode</Label>
          <Select value={value.paymentMode} onValueChange={(m) => set({ paymentMode: m })} disabled={disabled}>
            <SelectTrigger id={`${idPrefix}-mode`} className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {PAYMENT_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {PAYMENT_MODE_LABEL[m] ?? m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-ref`}>
          {refLabel}
          {value.paymentMode === "CASH" && <span className="ml-1 font-normal text-muted-foreground">(optional for cash)</span>}
        </Label>
        <Input
          id={`${idPrefix}-ref`}
          value={value.transactionRef}
          maxLength={100}
          disabled={disabled}
          placeholder={value.paymentMode === "CHEQUE" ? "e.g. 004512" : "e.g. HDFCN52026121012345678"}
          onChange={(e) => set({ transactionRef: e.target.value })}
        />
      </div>

      <div className="space-y-2">
        <Label>Proof of payment <span className="font-normal text-muted-foreground">(optional)</span></Label>
        {value.proofUrl ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <FileCheck2Icon className="size-4 shrink-0 text-success" />
              <span className="truncate">{value.proofName || "Proof attached"}</span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1 text-muted-foreground"
              disabled={disabled}
              onClick={() => set({ proofUrl: "", proofName: "" })}
            >
              <XIcon className="size-3.5" />
              Remove
            </Button>
          </div>
        ) : (
          <FileUpload
            label="Attach bank advice / screenshot"
            disabled={disabled}
            onUploaded={(dataUrl, file) => {
              set({ proofUrl: dataUrl, proofName: file.name });
              toast.success("Proof attached");
            }}
          />
        )}
      </div>
    </div>
  );
}

/** Open a data-URL (image/PDF) in a new tab via a blob — browsers block data: navigation. */
export function openDataUrl(dataUrl: string, fileName: string) {
  try {
    if (!dataUrl.startsWith("data:")) {
      window.open(dataUrl, "_blank", "noopener");
      return;
    }
    const [head, b64] = dataUrl.split(",");
    const mime = /data:([^;]+)/.exec(head)?.[1] ?? "application/octet-stream";
    const bytes = atob(b64);
    const arr = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([arr], { type: mime }));
    const w = window.open(url, "_blank", "noopener");
    if (!w) {
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    toast.error("Couldn't open that file.");
  }
}

/** "View proof" — fetches the stored proof for a payout on demand (never shipped in list payloads). */
export function ViewProofButton({ payoutId, label = "View proof", className }: { payoutId: string; label?: string; className?: string }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className={className ?? "h-7 gap-1 px-2 text-xs"}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const res = await getPayoutProof(payoutId);
          if (res.success) openDataUrl(res.data.url, `payment-proof-${payoutId}`);
          else toast.error(res.error);
        } catch {
          toast.error("Couldn't open the proof. Please try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <FileCheck2Icon className="size-3.5" />
      {busy ? "Opening…" : label}
    </Button>
  );
}

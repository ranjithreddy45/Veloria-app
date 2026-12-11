"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CheckCircleIcon,
  BanknoteIcon,
  XCircleIcon,
  Loader2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  PaymentDetailsFields,
  emptyPaymentDetails,
  paymentDetailsError,
  type PaymentDetailsValue,
} from "../../_components/payment-details-fields";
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
import {
  approvePayout,
  markPayoutPaid,
  cancelPayout,
} from "@/actions/payout.actions";

// ============================================================
// Props
// ============================================================

interface PayoutActionsProps {
  payoutId: string;
  status: string;
}

// ============================================================
// PayoutActions Component
// ============================================================

export function PayoutActions({ payoutId, status }: PayoutActionsProps) {
  const router = useRouter();
  const [loading, setLoading] = React.useState<string | null>(null);

  async function handleAction(action: "approve" | "cancel") {
    setLoading(action);
    try {
      let result;
      switch (action) {
        case "approve":
          result = await approvePayout(payoutId);
          break;
        case "cancel":
          result = await cancelPayout(payoutId);
          break;
      }

      if (result.success) {
        toast.success(
          action === "approve" ? "Payout approved" : "Payout cancelled"
        );
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {/* Approve Button — only shown for PENDING payouts */}
      {status === "PENDING" && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="default" disabled={!!loading}>
              {loading === "approve" ? (
                <Loader2Icon className="mr-2 size-4 animate-spin" />
              ) : (
                <CheckCircleIcon className="mr-2 size-4" />
              )}
              Approve
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Approve Payout</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to approve this payout? This will move it
                to the approved status, ready for payment.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => handleAction("approve")}>
                Approve
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* Mark Paid — only for APPROVED payouts; records the real transfer */}
      {status === "APPROVED" && <MarkPaidDialog payoutId={payoutId} disabled={!!loading} />}

      {/* Cancel Button — shown for PENDING and APPROVED payouts */}
      {(status === "PENDING" || status === "APPROVED") && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" disabled={!!loading}>
              {loading === "cancel" ? (
                <Loader2Icon className="mr-2 size-4 animate-spin" />
              ) : (
                <XCircleIcon className="mr-2 size-4" />
              )}
              Cancel Payout
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel Payout</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to cancel this payout? This action cannot
                be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep Payout</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => handleAction("cancel")}
                className="bg-destructive text-white hover:bg-destructive/90"
              >
                Cancel Payout
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

// ============================================================
// Mark as paid — collects the transfer details (date, mode, UTR, proof)
// ============================================================

function MarkPaidDialog({ payoutId, disabled }: { payoutId: string; disabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const [details, setDetails] = React.useState<PaymentDetailsValue>(emptyPaymentDetails);

  React.useEffect(() => {
    if (open) setDetails(emptyPaymentDetails());
  }, [open]);

  function onConfirm() {
    const err = paymentDetailsError(details);
    if (err) {
      toast.error(err);
      return;
    }
    startTransition(async () => {
      try {
        const res = await markPayoutPaid(payoutId, {
          paidOn: details.paidOn,
          paymentMode: details.paymentMode,
          transactionRef: details.transactionRef.trim(),
          proofUrl: details.proofUrl || undefined,
        });
        if (res.success) {
          toast.success("Payout marked as paid");
          setOpen(false);
          router.refresh();
        } else {
          toast.error(res.error);
        }
      } catch {
        toast.error("Something went wrong. Please try again.");
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
      <DialogTrigger asChild>
        <Button variant="default" disabled={disabled || pending}>
          {pending ? <Loader2Icon className="mr-2 size-4 animate-spin" /> : <BanknoteIcon className="mr-2 size-4" />}
          Mark as Paid
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark payout as paid</DialogTitle>
          <DialogDescription>
            Record the transfer that went out from the bank. The UTR (or cheque number) is the evidence Finance reconciles against.
          </DialogDescription>
        </DialogHeader>
        <PaymentDetailsFields idPrefix={`pay-${payoutId}`} value={details} onChange={setDetails} disabled={pending} />
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={pending}>
            {pending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
            Mark as paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

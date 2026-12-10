"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2Icon, RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { refreshQuotationVendorBills } from "@/actions/vendor-payments.actions";

/** Finance: (re)raise this booked quotation's vendor payment entries from its current lines. Idempotent. */
export function RefreshQuoteVendorBillsButton({ quotationId, label = "Refresh from quote" }: { quotationId: string; label?: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  return (
    <Button
      size="sm"
      variant="outline"
      className="h-8 gap-1.5"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          try {
            const res = await refreshQuotationVendorBills(quotationId);
            if (!res.success) {
              toast.error(res.error);
              return;
            }
            const { created, updated, cancelled, notes } = res.data;
            const changed = created + updated + cancelled;
            const opts = notes.length ? { description: notes.slice(0, 3).join(" "), duration: 9000 } : undefined;
            if (changed === 0 && notes.length) {
              // Something was held back or refused — don't claim everything matches.
              toast.warning("No vendor entries were changed. Check the notes.", opts);
            } else {
              toast.success(
                changed === 0
                  ? "Vendor entries already match the quote."
                  : [created && `${created} added`, updated && `${updated} updated`, cancelled && `${cancelled} cancelled`].filter(Boolean).join(", "),
                opts,
              );
            }
            router.refresh();
          } catch {
            toast.error("Something went wrong. Please try again.");
          }
        })
      }
    >
      {pending ? <Loader2Icon className="size-3.5 animate-spin" /> : <RefreshCwIcon className="size-3.5" />}
      {label}
    </Button>
  );
}

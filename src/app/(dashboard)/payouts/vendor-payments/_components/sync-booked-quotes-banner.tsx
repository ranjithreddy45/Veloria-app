"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2Icon, RefreshCwIcon, SparklesIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { syncBookedQuotationsVendorBills } from "@/actions/vendor-payments.actions";

/** Booked quotations with vendor packages but no vendor payment entries yet (e.g. booked before this existed). */
export function SyncBookedQuotesBanner({ count }: { count: number }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  function run() {
    startTransition(async () => {
      try {
        const res = await syncBookedQuotationsVendorBills();
        if (!res.success) {
          toast.error(res.error);
          return;
        }
        const { quotations, created, notes } = res.data;
        const opts = notes.length ? { description: notes.slice(0, 3).join(" "), duration: 9000 } : undefined;
        if (created > 0) {
          toast.success(
            `Raised ${created} vendor payment entr${created === 1 ? "y" : "ies"} from ${quotations} booked quotation${quotations === 1 ? "" : "s"}.`,
            opts,
          );
        } else if (notes.length) {
          // Nothing raised, but lines were skipped or quotes failed — say so.
          toast.warning("No vendor entries were raised. Check the notes.", opts);
        } else {
          toast.success("No new vendor entries were needed.");
        }
        router.refresh();
      } catch {
        toast.error("Something went wrong. Please try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 rounded-[22px] border border-amber-500/25 bg-amber-500/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-start gap-2 text-sm">
        <SparklesIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>
          <span className="font-medium numeric">{count}</span> booked quotation{count === 1 ? " has" : "s have"} vendor packages but no
          vendor payment entries yet. Raise them so every vendor shows up here.
        </span>
      </p>
      <Button size="sm" onClick={run} disabled={pending} className="shrink-0 gap-1.5">
        {pending ? <Loader2Icon className="size-3.5 animate-spin" /> : <RefreshCwIcon className="size-3.5" />}
        Raise vendor entries
      </Button>
    </div>
  );
}

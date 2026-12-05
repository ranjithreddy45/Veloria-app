"use client";

// Send a draft invoice and say what happened. The old server-action form
// ignored sendInvoice's result, so a refusal (no permission, or already sent
// from another tab) just reloaded the page with the invoice still a draft.

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, SendIcon } from "lucide-react";
import { sendInvoice } from "@/actions/invoice.actions";
import { Button } from "@/components/ui/button";

export function SendInvoiceButton({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  function send() {
    startTransition(async () => {
      const res = await sendInvoice(invoiceId);
      if (!res.success) {
        toast.error(res.error || "Couldn't send the invoice. Please try again.");
        router.refresh();
        return;
      }
      toast.success("Invoice sent");
      router.refresh();
    });
  }

  return (
    <Button size="sm" variant="outline" onClick={send} disabled={pending}>
      {pending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <SendIcon className="mr-2 size-4" />}
      Send
    </Button>
  );
}

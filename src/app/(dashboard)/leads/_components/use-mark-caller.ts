"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { markLeadCaller, undoNotCustomer } from "@/actions/caller-type.actions";
import { CALLER_TYPE_LABEL, type CallerType } from "@/lib/crm/caller-type";

/** Save "Who was this call?" and say plainly what happened. `pending` is the choice being saved. */
export function useMarkCaller(leadId: string) {
  const router = useRouter();
  const [pending, setPending] = React.useState<CallerType | null>(null);

  async function undo() {
    const res = await undoNotCustomer(leadId);
    if (!res.success) return void toast.error(res.error);
    toast.success("Undone. The lead is back.");
    router.refresh();
  }

  async function mark(type: CallerType) {
    if (pending) return;
    setPending(type);
    try {
      const res = await markLeadCaller(leadId, type);
      if (!res.success) return void toast.error(res.error);
      if (type === "CUSTOMER") {
        if (res.welcome === "sent") toast.success("Marked as a customer. Welcome WhatsApp sent.");
        else if (res.welcome === "failed") {
          toast.warning("Marked as a customer, but the welcome WhatsApp failed. Call them.", {
            description: res.detail ?? undefined,
          });
        } else {
          toast.success("Marked as a customer.", {
            description: res.detail ? `No welcome sent: ${res.detail}.` : undefined,
          });
        }
      } else {
        toast.success(`Marked as ${CALLER_TYPE_LABEL[type].toLowerCase()}. The lead is closed.`, {
          description: res.detail
            ? `The lead is closed, but there is ${res.detail}.`
            : "Calls from this number will be logged, but won't make a lead again.",
          action: { label: "Undo", onClick: () => void undo() },
          duration: 10_000,
        });
      }
      router.refresh();
    } catch {
      toast.error("Could not save. Try again.");
    } finally {
      setPending(null);
    }
  }

  return { mark, pending };
}

"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, MessageCircleWarning } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { markCustomerAnswered } from "@/actions/waiting-customer.actions";

/** Shown while a customer who asked the WhatsApp AI agent for a person has had no answer. */
export function WaitingCustomerCard({
  leadId,
  since,
  reason,
  canAnswer,
}: {
  leadId: string;
  since: string;
  reason: string | null;
  canAnswer: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Card className="gap-3 border-warning/40 bg-warning/5 py-4" id="customer-waiting">
      <CardContent className="flex flex-wrap items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-600 text-white" aria-hidden>
          <MessageCircleWarning className="size-4" />
        </span>
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-copy font-semibold text-foreground">This customer is waiting for a person on WhatsApp</h2>
          <p className="text-body text-muted-foreground">
            Asked on {since}
            {reason ? <>: {reason}</> : null}. Reply in AiSensy Live Chat, or call.
          </p>
        </div>
        {canAnswer && (
          <Button
            size="sm"
            className="pointer-coarse:min-h-11"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await markCustomerAnswered(leadId);
                if (!res.success) {
                  toast.error(res.error);
                  return;
                }
                toast.success("Marked as replied");
                router.refresh();
              })
            }
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            I have replied
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

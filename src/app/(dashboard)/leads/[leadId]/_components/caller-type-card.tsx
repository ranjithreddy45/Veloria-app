"use client";

import { Loader2, PhoneCall } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { CALLER_TYPE_LABEL } from "@/lib/crm/caller-type";
import { CALLER_OPTIONS } from "../../_components/caller-type-options";
import { useMarkCaller } from "../../_components/use-mark-caller";

/**
 * Asked on a call lead until someone answers. `welcome` is what the server will
 * do on "Customer" (the same check the action runs), so nobody taps without
 * knowing whether a message goes out.
 */
export function CallerTypeCard({
  leadId,
  welcome,
}: {
  leadId: string;
  welcome: { send: true } | { send: false; reason: string };
}) {
  const { mark, pending } = useMarkCaller(leadId);
  return (
    <Card className="gap-3 py-4" id="caller-type">
      <CardContent className="space-y-3">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-cyan-600 text-white" aria-hidden>
            <PhoneCall className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-copy font-semibold text-foreground">Who was this call?</h2>
            <p className="text-body text-muted-foreground">
              This lead came from a phone call. No automatic message goes out until you answer.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {CALLER_OPTIONS.map((o) => (
            <button
              key={o.type}
              type="button"
              disabled={pending !== null}
              aria-busy={pending === o.type || undefined}
              onClick={() => mark(o.type)}
              className={`flex min-h-14 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 ${o.tone}`}
            >
              <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${o.chip}`} aria-hidden>
                {pending === o.type ? <Loader2 className="size-4 animate-spin" /> : <o.icon className="size-4" />}
              </span>
              <span className="min-w-0">
                <span className="block text-body font-semibold text-foreground">{CALLER_TYPE_LABEL[o.type]}</span>
                <span className="block text-detail text-muted-foreground">{o.hint}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="text-detail text-muted-foreground">
          <span className="font-medium text-foreground/80">Customer:</span>{" "}
          {welcome.send ? "sends the welcome WhatsApp now." : `no welcome is sent, because ${welcome.reason}.`}{" "}
          <span className="font-medium text-foreground/80">Vendor, Staff or Other:</span> closes this lead, and the
          number won&rsquo;t make a lead again. You can undo it.
        </p>
      </CardContent>
    </Card>
  );
}

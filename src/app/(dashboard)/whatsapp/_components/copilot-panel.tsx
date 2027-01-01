"use client";

import { useState } from "react";
import { Sparkles, Send, Loader2, RotateCcw, Lock, Pencil } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_LINK, LOOK_TONES } from "@/lib/ui/workspace-look";
import { toast } from "sonner";
import {
  generateReplyDrafts,
  sendReplyVariant,
} from "@/actions/whatsapp-console.actions";

// ============================================================
// Co-pilot Panel — AI reply suggestions inside the chat view.
// ------------------------------------------------------------
// On-demand: "Draft replies" calls generateReplyDrafts (whatsapp:reply). Renders
// 1-3 tone-labelled variant cards the rep can edit inline, then "Send" calls
// sendReplyVariant (whatsapp:send → reuses sendWhatsAppMessage). When the AI is
// off, variants are labelled "suggested" (model === 'none'). When the 24h
// session is closed, a hint nudges the rep toward a template (the send action
// still enforces the real gate at the integration layer).
// ============================================================

interface Variant {
  tone: string;
  text: string;
}

interface CopilotPanelProps {
  contactId: string;
  /** Whether the 24h customer-service window is open (free-text allowed). */
  sessionOpen: boolean;
  /** Called after a successful send so the parent can refresh the thread. */
  onSent?: () => void;
  className?: string;
}

export function CopilotPanel({
  contactId,
  sessionOpen,
  onSent,
  className,
}: CopilotPanelProps) {
  const [generating, setGenerating] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [drafts, setDrafts] = useState<string[]>([]);
  const [model, setModel] = useState<string>("none");
  const [sentDraft, setSentDraft] = useState(false);
  const [sendingIdx, setSendingIdx] = useState<number | null>(null);

  const aiOff = model === "none";

  async function handleGenerate() {
    setGenerating(true);
    try {
      const result = await generateReplyDrafts({ contactId });
      if (result.success && result.data) {
        const data = result.data as {
          draftId: string;
          variants: Variant[];
          model: string;
        };
        setDraftId(data.draftId);
        setVariants(data.variants);
        setDrafts(data.variants.map((v) => v.text));
        setModel(data.model);
        setSentDraft(false);
      } else {
        toast.error(result.error || "Failed to generate drafts");
      }
    } catch {
      toast.error("Failed to generate drafts");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSend(idx: number) {
    const text = drafts[idx]?.trim();
    if (!text) {
      toast.error("Cannot send an empty reply");
      return;
    }
    if (sentDraft) return; // one-shot guard per draft (also enforced server-side)

    setSendingIdx(idx);
    try {
      const result = await sendReplyVariant({
        contactId,
        draftId: draftId || undefined,
        variantIdx: idx,
        text,
      });
      if (result.success) {
        toast.success("Reply sent");
        setSentDraft(true);
        onSent?.();
      } else {
        toast.error(result.error || "Failed to send reply");
      }
    } catch {
      toast.error("Failed to send reply");
    } finally {
      setSendingIdx(null);
    }
  }

  return (
    <div className={cn("rounded-[11px] border border-border bg-[color:var(--look-band,transparent)] p-3", className)}>
      <div className="mb-2 flex min-h-8 items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[13px] font-[650] text-foreground">
          <Sparkles className="size-4 text-primary" aria-hidden />
          AI co-pilot
          {aiOff && variants.length > 0 && <Badge variant="grey">Suggested</Badge>}
        </div>
        {variants.length > 0 && (
          <button type="button" onClick={handleGenerate} disabled={generating} className={cn(LOOK_LINK, "disabled:opacity-50")}>
            <RotateCcw className="size-3.5" aria-hidden />
            Regenerate
          </button>
        )}
      </div>

      {/* Closed-session hint — actual gating happens in the send action. */}
      {!sessionOpen && (
        <div className={cn("mb-2.5 flex items-start gap-1.5 rounded-[8px] px-2.5 py-2 text-[12px] leading-snug", LOOK_TONES.gold)}>
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            The 24-hour window is closed, so WhatsApp may reject a reply in your
            own words. Use a template from the message box, or send one of the
            drafts below to start the conversation again.
          </span>
        </div>
      )}

      {variants.length === 0 ? (
        <button type="button" onClick={handleGenerate} disabled={generating} className={cn(LOOK_BUTTON, "w-full")}>
          {generating ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Drafting replies…
            </>
          ) : (
            <>
              <Sparkles className="size-4" aria-hidden />
              Draft replies
            </>
          )}
        </button>
      ) : (
        <div className="space-y-2.5">
          {variants.map((variant, idx) => (
            <div key={idx} className="rounded-[9px] border border-border bg-card p-2.5">
              <div className="mb-1.5 flex items-center gap-2">
                <Badge variant="pink">{variant.tone}</Badge>
                <span className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
                  <Pencil className="size-3" aria-hidden />
                  You can edit this
                </span>
              </div>
              <Textarea
                aria-label={`${variant.tone} reply`}
                value={drafts[idx] ?? ""}
                onChange={(e) =>
                  setDrafts((prev) => {
                    const next = [...prev];
                    next[idx] = e.target.value;
                    return next;
                  })
                }
                className="min-h-[60px] resize-none bg-card text-sm"
                disabled={sentDraft}
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  className={cn(LOOK_BUTTON_MAIN, "h-9 px-3 text-[13px]")}
                  onClick={() => handleSend(idx)}
                  disabled={
                    sentDraft ||
                    sendingIdx !== null ||
                    !drafts[idx]?.trim()
                  }
                >
                  {sendingIdx === idx ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Send className="size-3.5" aria-hidden />
                  )}
                  Send this
                </button>
              </div>
            </div>
          ))}
          {sentDraft && (
            <p className="text-center text-[12px] text-muted-foreground">
              Reply sent. Draft again to continue.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

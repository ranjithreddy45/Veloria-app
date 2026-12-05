"use client";

// ============================================================
// LeadQuickActions — detail-header action buttons that don't need the full
// edit form: "Send Email" (mailto to the lead's contact, subject prefilled with
// the lead title) and "Convert to Deal" (reuses the convertLeadToDeal server
// action, then routes to the created pipeline deal). Both sit next to the
// existing Edit button — they don't replace it.
// ============================================================

import * as React from "react";
import { useRouter } from "next/navigation";
import { MailIcon, GitBranchPlusIcon, Loader2Icon, PhoneIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { convertLeadToDeal } from "@/actions/lead.actions";
import { sendLeadToCallVibe } from "@/actions/callvibe.actions";

interface LeadQuickActionsProps {
  leadId: string;
  leadTitle: string;
  contactEmail: string | null;
  /** Present when the lead is already converted — hides the convert button. */
  alreadyConverted: boolean;
  /** Only roles that may update leads can queue one for CallVibe. */
  canSendToCallVibe?: boolean;
}

export function LeadQuickActions({
  leadId,
  leadTitle,
  contactEmail,
  alreadyConverted,
  canSendToCallVibe = true,
}: LeadQuickActionsProps) {
  const router = useRouter();
  const [converting, setConverting] = React.useState(false);
  const [sending, setSending] = React.useState(false);

  function handleSendEmail() {
    if (!contactEmail) {
      toast.error("This lead's contact has no email address.");
      return;
    }
    const subject = encodeURIComponent(`Re: ${leadTitle}`);
    // Opens the user's default mail client with the recipient + subject prefilled.
    window.location.href = `mailto:${contactEmail}?subject=${subject}`;
  }

  // CallVibe has no dial API — agents call from their own handsets — so this
  // puts the lead in front of them there, with the context attached, and says
  // so plainly rather than claiming to have placed a call.
  async function handleSendToCallVibe() {
    setSending(true);
    try {
      const result = await sendLeadToCallVibe(leadId);
      if (result.success) {
        toast.success("Queued for CallVibe. Its status shows on the contact.");
      } else {
        toast.error(result.error || "Could not send this lead to CallVibe.");
      }
    } catch {
      toast.error("Could not send this lead to CallVibe.");
    } finally {
      setSending(false);
    }
  }

  async function handleConvert() {
    setConverting(true);
    try {
      const result = await convertLeadToDeal(leadId);
      if (result.success) {
        toast.success(
          result.data.alreadyExisted
            ? "This lead already has a deal — opening it."
            : "Lead converted to a deal.",
          // The deal was created but the lead stays unqualified until it has
          // the facts Qualified needs — say what to add.
          result.data.notQualifiedReason
            ? { description: result.data.notQualifiedReason }
            : undefined
        );
        router.push(`/pipeline?deal=${result.data.dealId}`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to convert lead.");
    } finally {
      setConverting(false);
    }
  }

  return (
    <>
      {canSendToCallVibe && (
        <Button size="sm" variant="outline" onClick={handleSendToCallVibe} disabled={sending}>
          {sending ? (
            <Loader2Icon className="mr-2 size-4 animate-spin" />
          ) : (
            <PhoneIcon className="mr-2 size-4" />
          )}
          Send to CallVibe
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={handleSendEmail}>
        <MailIcon className="mr-2 size-4" />
        Send Email
      </Button>
      {!alreadyConverted && (
        <Button size="sm" variant="outline" onClick={handleConvert} disabled={converting}>
          {converting ? (
            <Loader2Icon className="mr-2 size-4 animate-spin" />
          ) : (
            <GitBranchPlusIcon className="mr-2 size-4" />
          )}
          Convert to Deal
        </Button>
      )}
    </>
  );
}

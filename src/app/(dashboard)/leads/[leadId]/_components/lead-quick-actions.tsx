"use client";

// ============================================================
// LeadQuickActions — the lead page's ONE action row, under the title.
// ------------------------------------------------------------
// It used to be eleven equally loud controls in two rows. Now:
//   1. the primary: "Create Quotation" (first; on a phone it shares its row
//      with "More");
//   2. the everyday actions as normal buttons: Send to CallVibe, Send Email,
//      Schedule, Schedule site visit (and Macros, which only renders when
//      macros exist);
//   3. "More": AI Email, Convert to Deal, Edit, then Delete, separated and
//      destructive.
// On a phone the four everyday actions of (2) move inside "More" as well: as a
// row of buttons they took most of the first screen, and the follow-up, which
// is what a salesperson opens the lead for, started below it.
// Status lives next to the title; sales team and ad quality are properties
// and live in the strip with follow-up / owner / area.
//
// Every control keeps its old permission gate (the page passes the same
// booleans it used before) and the same server actions; only placement moved.
//
// Dialogs from a menu: a Radix menu returns focus to its trigger as it closes,
// which a just-opened dialog treats as "focus left me" and closes again. So
// the menu item only records what was picked, and the dialog is opened from
// the menu's onCloseAutoFocus (the documented pattern). The AI Email dialog
// belongs to the shared AIEmailComposer, which has no open/onOpenChange props;
// it stays mounted (hidden) and its own trigger is clicked, so the shared
// component is untouched and behaves exactly as before.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarPlusIcon,
  FileTextIcon,
  GitBranchPlusIcon,
  Loader2Icon,
  MailIcon,
  MapPinIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  SparklesIcon,
  TrashIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { LOOK_BUTTON, LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AIEmailComposer } from "@/components/ai/ai-email-composer";
import { MacroButton } from "@/components/shared/macro-button";
import { ScheduleTaskDialog } from "@/components/crm/schedule-task-dialog";
import { convertLeadToDeal } from "@/actions/lead.actions";
import { sendLeadToCallVibe } from "@/actions/callvibe.actions";
import { ScheduleSiteVisitDialog } from "./schedule-site-visit-dialog";
import { LeadDeleteButton } from "./lead-delete-button";

// The look (src/lib/ui/workspace-look.ts), used when the page passes `look`:
// 40px buttons with 10px corners, the quotation button in the plum gradient,
// the rest white with a border. The sales desk does not pass it and keeps its
// own smaller row. The two schedule dialogs and Macros draw their own trigger
// buttons (shared components), so their wrapper sizes them to match.
const LOOK_MAIN = `${LOOK_BUTTON_MAIN} max-sm:flex-1 pointer-coarse:min-h-11`;
const LOOK_PLAIN = `${LOOK_BUTTON} pointer-coarse:min-h-11`;
const LOOK_INNER =
  "[&>button]:h-10 [&>button]:rounded-[10px] [&>button]:bg-card [&>button]:px-[15px] [&>button]:text-[13px] [&>button]:font-semibold [&>button]:gap-2 [&>button>svg]:size-4";

// Tap targets: globals.css already gives every <button> and menu trigger a
// 44px minimum on touch screens (pointer: coarse). A link styled as a button
// only gets 32px there, so the primary (a Link) is made 40px on a phone here.

interface LeadQuickActionsProps {
  leadId: string;
  leadTitle: string;
  contact: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
  };
  preferredVenueId: string | null;
  assignedToId: string | null;
  /** quotes:create */
  canQuote: boolean;
  /** The lead's live quotation: the primary opens it instead of creating a second one. */
  /** The lead's live quotation (one per lead); `visible` = this viewer can open it. */
  existingQuote?: { id: string; quoteNumber: string; visible?: boolean } | null;
  /** leads:update: Schedule, Schedule site visit, Edit. */
  canUpdate: boolean;
  /** leads:update (the page's own check for CallVibe). */
  canSendToCallVibe: boolean;
  /** leads:update + pipeline:update, and the lead has no deal yet. */
  canConvert: boolean;
  /** leads:delete */
  canDelete: boolean;
  /** Draw the row in the app's page look (40px buttons). Off on the sales desk. */
  look?: boolean;
}

type PendingDialog = "ai-email" | "delete" | "schedule" | "site-visit" | null;

export function LeadQuickActions({
  leadId,
  leadTitle,
  contact,
  preferredVenueId,
  assignedToId,
  canQuote,
  existingQuote = null,
  canUpdate,
  canSendToCallVibe,
  canConvert,
  canDelete,
  look = false,
}: LeadQuickActionsProps) {
  const router = useRouter();
  const [converting, setConverting] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const pending = React.useRef<PendingDialog>(null);
  const aiEmailHost = React.useRef<HTMLSpanElement>(null);
  const scheduleHost = React.useRef<HTMLSpanElement>(null);
  const siteVisitHost = React.useRef<HTMLSpanElement>(null);
  const moreTrigger = React.useRef<HTMLButtonElement>(null);

  // The delete dialog has no trigger of its own (it opens from "More"), so
  // when it closes put keyboard focus back on "More" instead of <body>.
  function handleDeleteOpenChange(open: boolean) {
    setDeleteOpen(open);
    if (!open) requestAnimationFrame(() => moreTrigger.current?.focus());
  }

  function handleSendEmail() {
    if (!contact.email) {
      toast.error("This lead's contact has no email address.");
      return;
    }
    const subject = encodeURIComponent(`Re: ${leadTitle}`);
    // Opens the user's default mail client with the recipient + subject prefilled.
    window.location.href = `mailto:${contact.email}?subject=${subject}`;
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

  function openPendingDialog(e: Event) {
    const which = pending.current;
    if (!which) return;
    pending.current = null;
    // Keep focus where the dialog will put it, not on the "More" button.
    e.preventDefault();
    if (which === "delete") setDeleteOpen(true);
    if (which === "ai-email") aiEmailHost.current?.querySelector("button")?.click();
    // The two schedule dialogs own their trigger buttons. On a phone those
    // buttons are not shown, and are pressed from here instead.
    if (which === "schedule") scheduleHost.current?.querySelector("button")?.click();
    if (which === "site-visit") siteVisitHost.current?.querySelector("button")?.click();
  }

  const busy = converting || sending;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* A quote this viewer can't open (another venue): no button; Step 5 explains.
          On a phone the button grows to fill the row and "More" sits beside it. */}
      {canQuote && existingQuote?.visible !== false && (
        look ? (
          <Link
            href={existingQuote ? `/quotations/${existingQuote.id}` : `/quotations/new?leadId=${leadId}`}
            className={LOOK_MAIN}
          >
            <FileTextIcon className="size-4" aria-hidden />
            {existingQuote ? `Open ${existingQuote.quoteNumber}` : "Create quotation"}
          </Link>
        ) : (
        <Button size="sm" asChild className="h-10 max-sm:flex-1 pointer-coarse:min-h-11 sm:h-8">
          {existingQuote ? (
            <Link href={`/quotations/${existingQuote.id}`}>
              <FileTextIcon className="size-4" />
              Open {existingQuote.quoteNumber}
            </Link>
          ) : (
            <Link href={`/quotations/new?leadId=${leadId}`}>
              <FileTextIcon className="size-4" />
              Create quotation
            </Link>
          )}
        </Button>
        )
      )}

      {canSendToCallVibe &&
        (look ? (
          <button type="button" className={`${LOOK_PLAIN} max-sm:hidden`} onClick={handleSendToCallVibe} disabled={sending}>
            {sending ? <Loader2Icon className="size-4 animate-spin" /> : <PhoneIcon className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />}
            Send to CallVibe
          </button>
        ) : (
          <Button size="sm" variant="outline" className="max-sm:hidden" onClick={handleSendToCallVibe} disabled={sending}>
            {sending ? <Loader2Icon className="size-4 animate-spin" /> : <PhoneIcon className="size-4" />}
            Send to CallVibe
          </Button>
        ))}
      {look ? (
        <button type="button" className={`${LOOK_PLAIN} max-sm:hidden`} onClick={handleSendEmail}>
          <MailIcon className="size-4 text-sky-600 dark:text-sky-400" aria-hidden />
          Send email
        </button>
      ) : (
        <Button size="sm" variant="outline" className="max-sm:hidden" onClick={handleSendEmail}>
          <MailIcon className="size-4" />
          Send email
        </Button>
      )}
      {/* `contents`: from a tablet up the wrapper has no box, so each button is
          placed in the row exactly as before. */}
      {canUpdate && (
        <span ref={scheduleHost} className={look ? `hidden sm:contents ${LOOK_INNER}` : "hidden sm:contents"}>
          <ScheduleTaskDialog leadId={leadId} />
        </span>
      )}
      {canUpdate && (
        <span ref={siteVisitHost} className={look ? `hidden sm:contents ${LOOK_INNER}` : "hidden sm:contents"}>
          <ScheduleSiteVisitDialog
            leadId={leadId}
            customerName={contact.name}
            customerPhone={contact.phone ?? ""}
            customerEmail={contact.email ?? ""}
            preferredVenueId={preferredVenueId}
            defaultHostId={assignedToId}
          />
        </span>
      )}
      {/* Renders nothing unless macros exist for leads. */}
      <span className={look ? `contents ${LOOK_INNER}` : "contents"}>
        <MacroButton entityType="LEAD" entityId={leadId} />
      </span>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {look ? (
            <button ref={moreTrigger} type="button" className={LOOK_PLAIN} aria-label="More actions">
              {busy ? <Loader2Icon className="size-4 animate-spin" /> : <MoreHorizontalIcon className="size-4" />}
              More
            </button>
          ) : (
            <Button ref={moreTrigger} size="sm" variant="outline" aria-label="More actions">
              {busy ? <Loader2Icon className="size-4 animate-spin" /> : <MoreHorizontalIcon className="size-4" />}
              More
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onCloseAutoFocus={openPendingDialog}>
          {/* Phone only: the everyday actions, which are buttons from a tablet up. */}
          {canSendToCallVibe && (
            <DropdownMenuItem className="sm:hidden" onSelect={handleSendToCallVibe} disabled={sending}>
              {sending ? <Loader2Icon className="animate-spin" /> : <PhoneIcon />}
              Send to CallVibe
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="sm:hidden" onSelect={handleSendEmail}>
            <MailIcon />
            Send email
          </DropdownMenuItem>
          {canUpdate && (
            <DropdownMenuItem className="sm:hidden" onSelect={() => (pending.current = "schedule")}>
              <CalendarPlusIcon />
              Schedule
            </DropdownMenuItem>
          )}
          {canUpdate && (
            <DropdownMenuItem className="sm:hidden" onSelect={() => (pending.current = "site-visit")}>
              <MapPinIcon />
              Schedule site visit
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator className="sm:hidden" />
          <DropdownMenuItem onSelect={() => (pending.current = "ai-email")}>
            <SparklesIcon />
            AI email
          </DropdownMenuItem>
          {canConvert && (
            <DropdownMenuItem onSelect={handleConvert} disabled={converting}>
              {converting ? <Loader2Icon className="animate-spin" /> : <GitBranchPlusIcon />}
              Convert to deal
            </DropdownMenuItem>
          )}
          {canUpdate && (
            <DropdownMenuItem asChild>
              <Link href={`/leads/${leadId}/edit`}>
                <PencilIcon />
                Edit
              </Link>
            </DropdownMenuItem>
          )}
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => (pending.current = "delete")}>
                <TrashIcon />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* The shared AI Email dialog, opened from "More" (see the note above). */}
      <span ref={aiEmailHost} className="hidden">
        <AIEmailComposer contactId={contact.id} contactName={contact.name} contactEmail={contact.email} />
      </span>
      {canDelete && (
        <LeadDeleteButton leadId={leadId} leadTitle={leadTitle} open={deleteOpen} onOpenChange={handleDeleteOpenChange} />
      )}
    </div>
  );
}

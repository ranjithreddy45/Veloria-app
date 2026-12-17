"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
// LeadStatus type matching Prisma schema
type LeadStatus =
  | "NEW"
  | "NOT_CONNECTED"
  | "CONTACT_NOT_CONNECTED"
  | "CONTACTED"
  | "QUALIFIED"
  | "PROPOSAL_SENT"
  | "NEGOTIATION"
  | "WON"
  | "LOST";

import { updateLeadStatus } from "@/actions/lead.actions";
import { MarkWonDialog } from "@/components/crm/mark-won-dialog";
import { LEAD_STATUS_COLORS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// Literal class names so Tailwind generates them; each matches the dark bg in LEAD_STATUS_COLORS.
const CHIP_DARK_HOVER: Record<string, string> = {
  NEW: "dark:hover:bg-slate-800/30",
  NOT_CONNECTED: "dark:hover:bg-orange-950/30",
  CONTACT_NOT_CONNECTED: "dark:hover:bg-rose-950/30",
  CONTACTED: "dark:hover:bg-blue-950/30",
  QUALIFIED: "dark:hover:bg-cyan-950/30",
  PROPOSAL_SENT: "dark:hover:bg-indigo-950/30",
  NEGOTIATION: "dark:hover:bg-amber-950/30",
  WON: "dark:hover:bg-emerald-950/30",
  LOST: "dark:hover:bg-red-950/30",
};

const LEAD_STATUSES: { value: LeadStatus; label: string }[] = [
  { value: "NEW", label: "New" },
  { value: "NOT_CONNECTED", label: "Not Connected" },
  { value: "CONTACT_NOT_CONNECTED", label: "Contact not Connected" },
  { value: "CONTACTED", label: "Contacted" },
  { value: "QUALIFIED", label: "Qualified" },
  { value: "PROPOSAL_SENT", label: "Proposal Sent" },
  { value: "NEGOTIATION", label: "Negotiation" },
  { value: "WON", label: "Won" },
  { value: "LOST", label: "Lost" },
];

interface LeadStatusSelectProps {
  leadId: string;
  currentStatus: string;
  /**
   * "chip": drawn as the status pill beside the lead's title, in the status
   * colour (same colours as the list's badge). Default: the plain select.
   * Behaviour (Won opens the booking dialog, every other status saves) is
   * the same in both.
   */
  variant?: "select" | "chip";
}

export function LeadStatusSelect({ leadId, currentStatus, variant = "select" }: LeadStatusSelectProps) {
  const router = useRouter();
  const [isPending, setIsPending] = React.useState(false);
  // Won needs the booking value, so Won opens the booking dialog instead of
  // changing the status directly.
  const [wonOpen, setWonOpen] = React.useState(false);

  async function commitStatus(newStatus: LeadStatus) {
    setIsPending(true);
    try {
      const result = await updateLeadStatus(leadId, newStatus);
      if (result.success) {
        toast.success(`Status updated to ${newStatus.replace(/_/g, " ").toLowerCase()}`);
        router.refresh();
        return true;
      }
      toast.error(result.error);
      return false;
    } catch {
      toast.error("Failed to update status");
      return false;
    } finally {
      setIsPending(false);
    }
  }

  async function handleStatusChange(newStatus: string) {
    if (newStatus === currentStatus) return;
    if (newStatus === "WON") {
      setWonOpen(true);
      return;
    }
    await commitStatus(newStatus as LeadStatus);
  }

  return (
    <>
      <Select value={currentStatus} onValueChange={handleStatusChange} disabled={isPending}>
        {variant === "chip" ? (
          <SelectTrigger
            size="sm"
            aria-label="Lead status"
            title="Change status"
            className={cn(
              // A pill (touch screens get the app-wide 44px minimum). max-w on a
              // phone so a long status ("Contact not Connected") can't squeeze
              // the title away; the label ellipsises instead.
              "max-w-40 gap-1.5 rounded-full px-3 font-medium shadow-none sm:max-w-none",
              LEAD_STATUS_COLORS[currentStatus] ?? "bg-muted text-foreground border-border",
              // The base trigger brightens on hover in dark mode (dark:hover:bg-input/50),
              // which would grey out the status colour; keep the chip's own tint.
              CHIP_DARK_HOVER[currentStatus],
            )}
          >
            <span className="inline-block size-1.5 shrink-0 rounded-full bg-current opacity-70" aria-hidden />
            <SelectValue placeholder="Change status" />
          </SelectTrigger>
        ) : (
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Change status" />
          </SelectTrigger>
        )}
        <SelectContent>
          {LEAD_STATUSES.map((status) => (
            <SelectItem key={status.value} value={status.value}>
              {status.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <MarkWonDialog
        leadId={leadId}
        open={wonOpen}
        onOpenChange={setWonOpen}
        onWon={() => router.refresh()}
      />
    </>
  );
}

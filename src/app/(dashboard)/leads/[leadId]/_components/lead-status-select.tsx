"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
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

import { useLeadStatusChange } from "@/components/crm/use-lead-status-change";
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
  followUpDate: string | Date | null;
  /** The person's name, for the questions it asks. */
  who: string;
  /**
   * "chip": drawn as the status pill beside the lead's title, in the status
   * colour (same colours as the list's badge). Default: the plain select.
   * Behaviour (Won asks for the booking value, Lost for a reason) is the same
   * in both, and the same as on the leads list.
   */
  variant?: "select" | "chip";
}

export function LeadStatusSelect({ leadId, currentStatus, followUpDate, who, variant = "select" }: LeadStatusSelectProps) {
  const router = useRouter();
  const { shown, saving, change, dialogs } = useLeadStatusChange({
    leadId,
    status: currentStatus,
    followUpDate,
    who,
    labelOf: (v) => LEAD_STATUSES.find((s) => s.value === v)?.label ?? v,
    onSaved: () => router.refresh(),
  });

  return (
    <>
      <Select value={shown} onValueChange={change} disabled={saving}>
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
              LEAD_STATUS_COLORS[shown] ?? "bg-muted text-foreground border-border",
              // The base trigger brightens on hover in dark mode (dark:hover:bg-input/50),
              // which would grey out the status colour; keep the chip's own tint.
              CHIP_DARK_HOVER[shown],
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

      {dialogs}
    </>
  );
}

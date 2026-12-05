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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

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
}

export function LeadStatusSelect({ leadId, currentStatus }: LeadStatusSelectProps) {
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
        <SelectTrigger className="w-[180px]">
          <SelectValue placeholder="Change status" />
        </SelectTrigger>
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

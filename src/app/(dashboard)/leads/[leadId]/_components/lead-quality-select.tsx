"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { setLeadQuality } from "@/actions/lead-quality.actions";

// LeadQuality enum (mirrors Prisma). Only QUALIFIED is ever uploaded to Google;
// JUNK_*/DUPLICATE are deliberately never uploaded.
type LeadQuality =
  | "UNREVIEWED"
  | "QUALIFIED"
  | "JUNK_ACCIDENTAL"
  | "JUNK_WRONG_SERVICE"
  | "JUNK_OUT_OF_AREA"
  | "JUNK_PRICE_ONLY"
  | "JUNK_UNREACHABLE"
  | "DUPLICATE";

const QUALITY_LABEL: Record<LeadQuality, string> = {
  UNREVIEWED: "Unreviewed",
  QUALIFIED: "Qualified",
  JUNK_ACCIDENTAL: "Junk — filled by mistake",
  JUNK_WRONG_SERVICE: "Junk — wrong service",
  JUNK_OUT_OF_AREA: "Junk — out of area",
  JUNK_PRICE_ONLY: "Junk — budget too low",
  JUNK_UNREACHABLE: "Junk — unreachable",
  DUPLICATE: "Duplicate",
};

export function LeadQualitySelect({
  leadId,
  currentQuality,
}: {
  leadId: string;
  currentQuality: string;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);

  async function onChange(next: string) {
    if (next === currentQuality) return;
    setPending(true);
    try {
      const res = await setLeadQuality(leadId, next as LeadQuality);
      if (res.success) {
        const label = QUALITY_LABEL[next as LeadQuality] ?? next;
        if (res.statusMoved) {
          toast.success(`Ad quality: ${label}. Status moved to Qualified.`);
        } else if (res.statusNote) {
          // Quality saved, but the status couldn't follow: say what's missing.
          toast.warning(`Ad quality: ${label}. Status not changed — ${res.statusNote}`);
        } else {
          toast.success(`Ad quality: ${label}`);
        }
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Failed to update ad quality");
    } finally {
      setPending(false);
    }
  }

  return (
    <Select value={currentQuality} onValueChange={onChange} disabled={pending}>
      <SelectTrigger
        className="w-[230px]"
        aria-label="Ad quality"
        title="Ad quality: is this a real enquiry? Sent to Google Ads. Qualified also moves the status to Qualified."
      >
        <ShieldCheck className="mr-1.5 size-3.5 text-muted-foreground" />
        <span className="mr-1 text-muted-foreground">Ad quality:</span>
        <SelectValue placeholder="Ad quality" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="UNREVIEWED">Unreviewed</SelectItem>
        <SelectItem value="QUALIFIED">Qualified</SelectItem>
        <SelectGroup>
          <SelectLabel>Junk</SelectLabel>
          <SelectItem value="JUNK_ACCIDENTAL">Filled by mistake</SelectItem>
          <SelectItem value="JUNK_WRONG_SERVICE">Wrong service</SelectItem>
          <SelectItem value="JUNK_OUT_OF_AREA">Out of area</SelectItem>
          <SelectItem value="JUNK_PRICE_ONLY">Budget too low</SelectItem>
          <SelectItem value="JUNK_UNREACHABLE">Unreachable</SelectItem>
          <SelectItem value="DUPLICATE">Duplicate</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

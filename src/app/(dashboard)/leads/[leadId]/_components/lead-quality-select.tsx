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

  const hint = "Ad quality: is this a real enquiry? Sent to Google Ads. Qualified also moves the status to Qualified.";
  // A property of the lead, so it is drawn like the follow-up / owner / area
  // fields beside it: icon, small label, full-width select.
  return (
    <div className="flex items-start gap-3">
      <ShieldCheck className="mt-2 size-4 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-detail text-muted-foreground" title={hint}>
          Ad quality
        </p>
        <Select value={currentQuality} onValueChange={onChange} disabled={pending}>
          <SelectTrigger className="mt-1 h-8 w-full" aria-label="Ad quality" title={hint}>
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
      </div>
    </div>
  );
}

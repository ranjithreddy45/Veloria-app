// ============================================================
// Step 2 (Requirements): what the client asked for.
// ------------------------------------------------------------
// Server-renderable (no hooks). The four fields Step 2 needs to be done
// (event type, date, guests, slot) show "Missing" when empty; the rest show
// "Not given". Read-only viewers get exactly that.
//
// With `canEdit` (leads:update) the date, slot, guests, food, per-plate
// budget and preferred venue become in-place editors (RequirementField, a
// client component) that save one field through the existing updateLead
// action. Event type (it re-sorts the sales team), area and estimated value
// stay on the full Edit form.
// ============================================================

import Link from "next/link";
import {
  CalendarIcon,
  ClockIcon,
  UsersIcon,
  SaladIcon,
  IndianRupeeIcon,
  Building2Icon,
  MapPinIcon,
  PartyPopperIcon,
  PencilIcon,
  TrendingUpIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn, formatINR } from "@/lib/utils";
import { areaLabel } from "@/lib/crm/areas";
import { deskEventType } from "@/lib/crm/lead-desk";
import { formatEventDay } from "@/lib/sales/lead-journey";
import { RequirementField, type RequirementFieldName } from "./requirement-field";

type DecimalLike = number | string | { toString(): string } | null | undefined;

export interface RequirementsSummaryProps {
  eventType: string | null;
  eventDate: Date | string | null;
  /** Lead.slot ("Lunch" / "Dinner" …). */
  slot: string | null;
  guestCount: number | null;
  /** The band the client picked on an ad form ("800–1,200"). */
  guestBand?: string | null;
  vegNonVeg?: string | null;
  perPlateBudget?: DecimalLike;
  /** The preferred venue's NAME (never an id). */
  preferredVenueName?: string | null;
  /** Lead.area key (src/lib/crm/areas.ts) or free text. */
  area?: string | null;
  estimatedValue?: DecimalLike;
  /** `/leads/{id}/edit` when the viewer has leads:update; omit / null to hide the Edit button. */
  editHref?: string | null;
  /** Needed with canEdit. */
  leadId?: string;
  /** leads:update: edit the common fields in place. Omitted / false = read-only, as before. */
  canEdit?: boolean;
  /** Venues the preferred-venue editor offers (leadVenueOptions). */
  venues?: { id: string; name: string }[];
  /** Lead.preferredVenueId (the editor's value; the name above is what is shown). */
  preferredVenueId?: string | null;
  /** Steps 3-4 have saved packages: the venue editor warns they follow the venue. */
  hasPlanPackages?: boolean;
}

function toNumber(v: DecimalLike): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(typeof v === "object" ? v.toString() : v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function RequirementsSummary({
  eventType,
  eventDate,
  slot,
  guestCount,
  guestBand,
  vegNonVeg,
  perPlateBudget,
  preferredVenueName,
  area,
  estimatedValue,
  editHref,
  leadId,
  canEdit = false,
  venues,
  preferredVenueId = null,
  hasPlanPackages = false,
}: RequirementsSummaryProps) {
  const editable = canEdit && !!leadId;
  const budget = toNumber(perPlateBudget);
  const value = toNumber(estimatedValue);
  const guests = guestCount != null && guestCount >= 1 ? guestCount : null;

  const rows: {
    icon: LucideIcon;
    label: string;
    value: string | null;
    sub?: string | null;
    required?: boolean;
    numeric?: boolean;
    /** Editable in place (with canEdit): the field and its raw value. */
    edit?: { field: RequirementFieldName; value: string | number | Date | null; display?: string | null };
  }[] = [
    { icon: PartyPopperIcon, label: "Event type", value: deskEventType(eventType), required: true },
    {
      icon: CalendarIcon,
      label: "Event date",
      value: formatEventDay(eventDate),
      required: true,
      numeric: true,
      edit: { field: "eventDate", value: eventDate ?? null },
    },
    { icon: ClockIcon, label: "Slot", value: slot?.trim() || null, required: true, edit: { field: "slot", value: slot?.trim() || null } },
    {
      icon: UsersIcon,
      label: "Guests",
      value: guests ? guests.toLocaleString("en-IN") : null,
      sub: guestBand ? `Answered: ${guestBand.replace(/_+/g, " ")}` : null,
      required: true,
      numeric: true,
      edit: { field: "guestCount", value: guests },
    },
    { icon: SaladIcon, label: "Veg / non-veg", value: vegNonVeg?.trim() || null, edit: { field: "vegNonVeg", value: vegNonVeg?.trim() || null } },
    {
      icon: IndianRupeeIcon,
      label: "Per-plate budget",
      value: budget ? formatINR(budget) : null,
      numeric: true,
      edit: { field: "perPlateBudget", value: budget },
    },
    {
      icon: Building2Icon,
      label: "Preferred venue",
      value: preferredVenueName?.trim() || null,
      edit: { field: "preferredVenueId", value: preferredVenueId || null, display: preferredVenueName?.trim() || null },
    },
    { icon: MapPinIcon, label: "Area", value: areaLabel(area) ?? (area?.trim() || null) },
    { icon: TrendingUpIcon, label: "Estimated value", value: value ? formatINR(value) : null, numeric: true },
  ];

  return (
    <div className="space-y-4">
      <dl className={editable ? "grid grid-cols-2 gap-x-3 gap-y-4" : "grid grid-cols-1 gap-4 sm:grid-cols-2"}>
        {rows.map((r) => (
          <div key={r.label} className={cn("flex min-w-0 items-start", editable ? "gap-2 sm:gap-3" : "gap-3")}>
            <r.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className={cn("min-w-0 space-y-0.5", editable && "flex-1")}>
              <dt className="text-meta uppercase tracking-wide text-muted-foreground">{r.label}</dt>
              <dd className="min-w-0 break-words">
                {editable && r.edit ? (
                  <RequirementField
                    leadId={leadId!}
                    field={r.edit.field}
                    value={r.edit.value}
                    display={r.edit.display}
                    venues={r.edit.field === "preferredVenueId" ? venues : undefined}
                    hasPlanPackages={r.edit.field === "preferredVenueId" ? hasPlanPackages : undefined}
                  />
                ) : r.value ? (
                  <span className={r.numeric ? "numeric text-sm font-medium" : "text-sm font-medium"}>{r.value}</span>
                ) : r.required ? (
                  <span className="text-sm font-medium text-warning">Missing</span>
                ) : (
                  <span className="text-sm text-muted-foreground">Not given</span>
                )}
                {r.sub && <span className="block text-meta text-muted-foreground">{r.sub}</span>}
              </dd>
            </div>
          </div>
        ))}
      </dl>
      {editHref && (
        <Button size="sm" variant="outline" asChild className="w-full sm:w-auto">
          <Link href={editHref}>
            <PencilIcon className="mr-2 size-4" />
            Edit requirements
          </Link>
        </Button>
      )}
    </div>
  );
}

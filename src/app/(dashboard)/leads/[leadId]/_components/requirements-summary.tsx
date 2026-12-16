// ============================================================
// Step 2 (Requirements): what the client asked for, read-only.
// ------------------------------------------------------------
// Server-renderable (no hooks). The four fields Step 2 needs to be done
// (event type, date, guests, slot) show "Missing" when empty; the rest show
// "Not given". Editing goes through the existing lead Edit form, so there is
// no new write path here.
// ============================================================

import Link from "next/link";
import { format } from "date-fns";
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
import { formatINR } from "@/lib/utils";
import { areaLabel } from "@/lib/crm/areas";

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
}

function toNumber(v: DecimalLike): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(typeof v === "object" ? v.toString() : v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function dateLabel(d: Date | string | null): string | null {
  if (!d) return null;
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? null : format(dt, "dd MMM yyyy");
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
}: RequirementsSummaryProps) {
  const budget = toNumber(perPlateBudget);
  const value = toNumber(estimatedValue);
  const guests = guestCount != null && guestCount >= 1 ? guestCount : null;

  const rows: { icon: LucideIcon; label: string; value: string | null; sub?: string | null; required?: boolean; numeric?: boolean }[] = [
    { icon: PartyPopperIcon, label: "Event type", value: eventType?.trim() || null, required: true },
    { icon: CalendarIcon, label: "Event date", value: dateLabel(eventDate), required: true, numeric: true },
    { icon: ClockIcon, label: "Slot", value: slot?.trim() || null, required: true },
    {
      icon: UsersIcon,
      label: "Guests",
      value: guests ? guests.toLocaleString("en-IN") : null,
      sub: guestBand ? `Answered: ${guestBand.replace(/_+/g, " ")}` : null,
      required: true,
      numeric: true,
    },
    { icon: SaladIcon, label: "Veg / non-veg", value: vegNonVeg?.trim() || null },
    { icon: IndianRupeeIcon, label: "Per-plate budget", value: budget ? formatINR(budget) : null, numeric: true },
    { icon: Building2Icon, label: "Preferred venue", value: preferredVenueName?.trim() || null },
    { icon: MapPinIcon, label: "Area", value: areaLabel(area) ?? (area?.trim() || null) },
    { icon: TrendingUpIcon, label: "Estimated value", value: value ? formatINR(value) : null, numeric: true },
  ];

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {rows.map((r) => (
          <div key={r.label} className="flex min-w-0 items-start gap-3">
            <r.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 space-y-0.5">
              <dt className="text-meta uppercase tracking-wide text-muted-foreground">{r.label}</dt>
              <dd className="min-w-0 break-words">
                {r.value ? (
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

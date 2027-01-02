"use client";

// ============================================================
// Settings → Venue CRMs & targets: one row per active venue with its CRM
// picker, the month's three targets (editable) and the month's actuals.
// ============================================================

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/ui/list-card";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatINR } from "@/lib/utils";
import { setVenueCrm, setVenueMonthlyTarget, type VenueCrmOverview } from "@/actions/venue-crm.actions";
import type { VenueMonthProgress } from "@/lib/crm-venue/targets";

const NONE = "__none__";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function shiftMonth(year: number, month: number, by: number): string {
  const d = new Date(Date.UTC(year, month - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function pct(actual: number, target: number | undefined): string {
  if (!target || target <= 0) return "";
  return ` · ${Math.round((actual / target) * 100)}%`;
}

export function VenueCrmManager({ data }: { data: VenueCrmOverview }) {
  const { year, month, venues, crmUsers } = data;
  return (
    <div className="space-y-4">
      {/* One card: the month on the right of its head, one row per venue. */}
      <SectionCard
        title={`Targets for ${MONTHS[month - 1]} ${year}`}
        description={
          crmUsers.length === 0
            ? "No one has the Customer Relationship Manager role yet — give it to a user in Settings → Users first."
            : `${venues.length} ${venues.length === 1 ? "venue" : "venues"} · ${crmUsers.length} Customer Relationship Manager${crmUsers.length === 1 ? "" : "s"} available.`
        }
        flush
        action={
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="icon" className="size-10" aria-label="Previous month">
              <Link href={`?month=${shiftMonth(year, month, -1)}`}><ChevronLeft className="size-4" /></Link>
            </Button>
            <div className="min-w-32 text-center text-[13.5px] font-semibold">{MONTHS[month - 1]} {year}</div>
            <Button asChild variant="outline" size="icon" className="size-10" aria-label="Next month">
              <Link href={`?month=${shiftMonth(year, month, 1)}`}><ChevronRight className="size-4" /></Link>
            </Button>
          </div>
        }
      >
        {venues.length === 0 ? (
          <div className="border-t border-[color:var(--look-rule,var(--border))]">
            <EmptyState title="No active venues" description="Add or activate a venue first." />
          </div>
        ) : (
          venues.map((v) => (
            <VenueRow key={`${v.venueId}-${year}-${month}`} row={v} year={year} month={month} crmUsers={crmUsers} />
          ))
        )}
      </SectionCard>

      <p className="text-meta text-muted-foreground">
        Booked value and events count each booking once, in the month its first advance came in, without GST. Collected counts payments
        received in the month on the venue&apos;s invoices. Leave a target at 0 for no target.
      </p>
    </div>
  );
}

function VenueRow({
  row,
  year,
  month,
  crmUsers,
}: {
  row: VenueMonthProgress;
  year: number;
  month: number;
  crmUsers: VenueCrmOverview["crmUsers"];
}) {
  const router = useRouter();
  const [crmBusy, setCrmBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [booked, setBooked] = React.useState(String(row.target?.bookedValue ?? 0));
  const [events, setEvents] = React.useState(String(row.target?.events ?? 0));
  const [collected, setCollected] = React.useState(String(row.target?.collected ?? 0));

  // A CRM who has since lost the role still shows, so the admin can see and replace them.
  const options = React.useMemo(() => {
    const list = [...crmUsers];
    if (row.crm && !list.some((u) => u.id === row.crm!.id)) list.push({ id: row.crm.id, name: row.crm.name, email: null });
    return list;
  }, [crmUsers, row.crm]);

  async function changeCrm(value: string) {
    setCrmBusy(true);
    const res = await setVenueCrm(row.venueId, value === NONE ? null : value);
    setCrmBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success(value === NONE ? `${row.venueName} has no CRM now.` : `CRM updated for ${row.venueName}.`);
    router.refresh();
  }

  async function saveTargets(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await setVenueMonthlyTarget({
      venueId: row.venueId,
      year,
      month,
      bookedValueTarget: Number(booked || 0),
      eventsTarget: Number(events || 0),
      collectedTarget: Number(collected || 0),
    });
    setSaving(false);
    if (!res.success) return toast.error(res.error);
    toast.success(`Targets saved for ${row.venueName}.`);
    router.refresh();
  }

  return (
    <div className="border-t border-[color:var(--look-rule,var(--border))] px-[15px] py-4 sm:px-[22px]">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,14rem)_minmax(0,16rem)_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0">
          <div className="text-[13.7px] font-[620] leading-[1.4] text-foreground lg:line-clamp-2" title={row.venueName}>{row.venueName}</div>
          <div className="text-meta text-muted-foreground">
            {formatINR(row.actual.bookedValue)} booked · {row.actual.events} event{row.actual.events === 1 ? "" : "s"} ·{" "}
            {formatINR(row.actual.collected)} collected
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-meta font-medium text-muted-foreground">Customer Relationship Manager</div>
          <Select value={row.crm?.id ?? NONE} onValueChange={changeCrm} disabled={crmBusy}>
            <SelectTrigger className="w-full" aria-label={`CRM for ${row.venueName}`}>
              <SelectValue placeholder="No CRM" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No CRM</SelectItem>
              {options.map((u) => (
                <SelectItem key={u.id} value={u.id}>{u.name ?? u.email ?? "Unnamed"}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <form onSubmit={saveTargets} className="grid gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto] sm:items-end">
          <TargetField
            label="Booked value (₹)"
            value={booked}
            onChange={setBooked}
            hint={`Actual ${formatINR(row.actual.bookedValue)}${pct(row.actual.bookedValue, row.target?.bookedValue)}`}
          />
          <TargetField
            label="Events"
            value={events}
            onChange={setEvents}
            step="1"
            hint={`Actual ${row.actual.events}${pct(row.actual.events, row.target?.events)}`}
          />
          <TargetField
            label="Collected (₹)"
            value={collected}
            onChange={setCollected}
            hint={`Actual ${formatINR(row.actual.collected)}${pct(row.actual.collected, row.target?.collected)}`}
          />
          <Button type="submit" variant="outline" disabled={saving} aria-label={`Save targets for ${row.venueName}`} className="sm:mb-5">
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Save
          </Button>
        </form>
      </div>
    </div>
  );
}

function TargetField({
  label,
  value,
  onChange,
  hint,
  step = "any",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint: string;
  step?: string;
}) {
  const id = React.useId();
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="text-meta font-medium text-muted-foreground">{label}</label>
      <Input id={id} type="number" inputMode="numeric" min={0} step={step} value={value} onChange={(e) => onChange(e.target.value)} />
      <div className="truncate text-meta text-muted-foreground">{hint}</div>
    </div>
  );
}

// ============================================================
// Home page for a Customer Relationship Manager (/dashboard for that role).
// Server component. Shows only the CRM's own venues: this month's targets vs
// actuals, the events coming up there, and the lead worklist. The company-wide
// team dashboard is never loaded for this role.
// ============================================================

import Link from "next/link";
import { CalendarDays, ClipboardList, FileText, IndianRupee, PartyPopper, Plus, Target, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { formatINR } from "@/lib/utils";
import type { CrmHomeData } from "@/lib/crm-venue/home-data";
import { pctOf, type TargetNumbers } from "@/lib/crm-venue/targets";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SLOT: Record<string, string> = { MORNING: "Morning", AFTERNOON: "Afternoon", EVENING: "Evening", FULL_DAY: "Full day", NIGHT: "Night" };
const STATUS: Record<string, string> = { HOLD: "Hold", TENTATIVE: "Tentative", CONFIRMED: "Confirmed", IN_PROGRESS: "In progress" };

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function CrmHome({ data, firstName }: { data: CrmHomeData; firstName: string }) {
  const { year, month, elapsed, venues, total, upcoming, leads } = data;
  const venueLabel = venues.map((v) => v.venueName).join(", ");

  if (venues.length === 0) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHeader title={`Welcome, ${firstName}`} eyebrow="Customer Relationship Manager" />
        <Card className="p-8 text-center">
          <p className="text-copy font-semibold">No venue is allocated to you yet.</p>
          <p className="mt-2 text-body text-muted-foreground">
            An admin allocates venues in Settings → Venue CRMs &amp; targets. Until then you won&apos;t see any leads,
            bookings or events except leads assigned to you.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${firstName}`}
        eyebrow={`Customer Relationship Manager · ${venueLabel}`}
        description={`Your venue${venues.length === 1 ? "'s" : "s'"} targets for ${MONTHS[month - 1]} ${year}, ${Math.round(elapsed * 100)}% of the month gone.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm"><Link href="/leads/new"><Plus className="size-4" />New lead</Link></Button>
            <Button asChild size="sm" variant="outline"><Link href="/quotations/new"><FileText className="size-4" />Create quotation</Link></Button>
          </div>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <TargetCard
          icon={<IndianRupee className="size-4" />}
          label="Booked value"
          sub="Bookings confirmed this month"
          actual={total.actual.bookedValue}
          target={total.target?.bookedValue ?? null}
          elapsed={elapsed}
          money
        />
        <TargetCard
          icon={<PartyPopper className="size-4" />}
          label="Events booked"
          sub="Bookings confirmed this month"
          actual={total.actual.events}
          target={total.target?.events ?? null}
          elapsed={elapsed}
        />
        <TargetCard
          icon={<Target className="size-4" />}
          label="Collected"
          sub="Payments received this month"
          actual={total.actual.collected}
          target={total.target?.collected ?? null}
          elapsed={elapsed}
          money
        />
      </div>

      {venues.length > 1 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-body">
            <thead className="text-meta text-muted-foreground">
              <tr className="border-b">
                <th className="px-4 py-2 text-left font-medium">Venue</th>
                <th className="px-4 py-2 text-right font-medium">Booked</th>
                <th className="px-4 py-2 text-right font-medium">Events</th>
                <th className="px-4 py-2 text-right font-medium">Collected</th>
              </tr>
            </thead>
            <tbody>
              {venues.map((v) => (
                <tr key={v.venueId} className="border-b last:border-0">
                  <td className="px-4 py-2 font-medium">{v.venueName}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{cell(v.actual, v.target, "bookedValue", true)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{cell(v.actual, v.target, "events", false)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{cell(v.actual, v.target, "collected", true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-0">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div className="flex items-center gap-2 text-body font-semibold"><CalendarDays className="size-4" />Next 14 days</div>
            <Link href="/bookings" className="text-meta text-primary hover:underline">All bookings</Link>
          </div>
          {upcoming.length === 0 ? (
            <p className="px-4 py-8 text-center text-body text-muted-foreground">No events at your venues in the next 14 days.</p>
          ) : (
            <ul className="divide-y">
              {upcoming.map((b) => (
                <li key={b.id}>
                  <Link href={`/bookings/${b.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{b.eventName}</div>
                      <div className="truncate text-meta text-muted-foreground">
                        {fmtDate(b.date)} · {SLOT[b.timeSlot] ?? b.timeSlot} · {b.guestCount} guests
                        {venues.length > 1 ? ` · ${b.venueName}` : ""}
                      </div>
                    </div>
                    <span className="shrink-0 text-meta text-muted-foreground">{STATUS[b.status] ?? b.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-0">
          <div className="flex items-center gap-2 border-b px-4 py-3 text-body font-semibold"><Users className="size-4" />Leads at your venues</div>
          <div className="divide-y">
            <WorkRow href="/leads" label="Open leads" value={leads.open} />
            <WorkRow href="/leads?due=overdue" label="Follow-ups overdue" value={leads.overdueFollowUps} warn />
            <WorkRow href="/leads" label="New this month" value={leads.newThisMonth} />
          </div>
          <div className="border-t px-4 py-3">
            <Link href="/operations" className="flex items-center gap-2 text-meta text-primary hover:underline">
              <ClipboardList className="size-4" />Operations for your events
            </Link>
          </div>
        </Card>
      </div>

      <p className="text-meta text-muted-foreground">
        Booked value and events count each booking once, in the month its first advance came in, without GST. Collected counts payments
        received this month on your venues&apos; invoices. Targets are set by admins.
      </p>
    </div>
  );
}

function cell(actual: TargetNumbers, target: TargetNumbers | null, key: keyof TargetNumbers, money: boolean): string {
  const a = money ? formatINR(actual[key]) : String(actual[key]);
  const t = target?.[key];
  if (!t) return a;
  return `${a} / ${money ? formatINR(t) : t}`;
}

function TargetCard({
  icon,
  label,
  sub,
  actual,
  target,
  elapsed,
  money = false,
}: {
  icon: React.ReactNode;
  label: string;
  sub: string;
  actual: number;
  target: number | null;
  elapsed: number;
  money?: boolean;
}) {
  const pct = pctOf(actual, target);
  const fmt = (n: number) => (money ? formatINR(n) : String(n));
  const expected = target ? target * elapsed : 0;
  const behind = target != null && target > 0 && actual < expected;
  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center gap-2 text-meta font-medium text-muted-foreground">{icon}{label}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-display font-semibold tabular-nums">{fmt(actual)}</span>
        {target ? <span className="text-body text-muted-foreground">of {fmt(target)}</span> : null}
      </div>
      {target ? (
        <>
          <Progress value={Math.min(100, pct ?? 0)} aria-label={`${label}: ${pct ?? 0}% of target`} />
          <div className="text-meta text-muted-foreground">
            {pct}% of target
            {pct != null && pct >= 100
              ? " · target reached"
              : behind
                ? ` · behind pace (about ${fmt(Math.round(expected))} expected by today)`
                : " · on pace"}
          </div>
        </>
      ) : (
        <div className="text-meta text-muted-foreground">No target set for this month. {sub}.</div>
      )}
    </Card>
  );
}

function WorkRow({ href, label, value, warn = false }: { href: string; label: string; value: number; warn?: boolean }) {
  return (
    <Link href={href} className="flex items-center justify-between px-4 py-3 hover:bg-muted/50">
      <span className="text-body">{label}</span>
      <span className={`text-copy font-semibold tabular-nums ${warn && value > 0 ? "text-destructive" : ""}`}>{value}</span>
    </Link>
  );
}

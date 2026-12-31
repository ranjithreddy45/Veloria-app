import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, AlertTriangle, CalendarDays } from "lucide-react";
import { getSalesFollowupQueue } from "@/actions/lead.actions";
import { PageHeader } from "@/components/layout/page-header";
import { ListCount, SectionCard } from "@/components/ui/list-card";
import { LOOK_ROW } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { leadStatusLabel } from "@/lib/crm/lead-status-label";

export const metadata: Metadata = { title: "Sales Follow-ups" };
export const dynamic = "force-dynamic";

interface FollowupLead {
  id: string;
  title: string;
  status: string;
  estimatedValue: string | number | null;
  followUpDate: string | null;
  contact?: { firstName: string; lastName: string } | null;
  assignedTo?: { name: string | null } | null;
}

const inr = (n: string | number | null) => (n == null ? "" : "₹" + Math.round(Number(n)).toLocaleString("en-IN"));

function Bucket({ title, hue, icon: Icon, leads }: { title: string; hue: "rose" | "amber" | "slate"; icon: React.ComponentType<{ className?: string }>; leads: FollowupLead[] }) {
  const ring = hue === "rose" ? "text-destructive" : hue === "amber" ? "text-warning" : "text-muted-foreground";
  return (
    <SectionCard
      flush
      icon={<Icon className={ring} />}
      title={
        <span className="inline-flex items-center gap-2">
          {title}
          <ListCount value={leads.length} active={hue === "rose" && leads.length > 0} />
        </span>
      }
    >
      {leads.length === 0 ? (
        <EmptyState
          className="py-8"
          icon={<Icon />}
          title="Nothing in this bucket"
          description="Leads land here as their next follow-up date comes due."
        />
      ) : (
        <ul className="border-t border-border">
          {leads.map((l) => (
            <li key={l.id} className={LOOK_ROW}>
              <Link href={`/leads/${l.id}`} className="flex min-h-12 items-start justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-semibold tracking-[-0.01em] text-foreground">{l.title}</div>
                  <div className="truncate text-[12.5px] text-muted-foreground">
                    {l.contact ? `${l.contact.firstName} ${l.contact.lastName}` : "—"}
                    {l.estimatedValue ? <> · <span className="numeric">{inr(l.estimatedValue)}</span></> : null}
                    {l.assignedTo?.name ? ` · ${l.assignedTo.name}` : ""}
                  </div>
                </div>
                <div className="shrink-0 space-y-1 text-right">
                  <StatusPill label={leadStatusLabel(l.status)} hue="blue" size="xs" />
                  <div className={`numeric text-[12px] ${hue === "rose" ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{formatFollowUp(l.followUpDate)}</div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export default async function SalesFollowupsPage() {
  const res = await getSalesFollowupQueue();
  const data = res.success ? res.data : { overdue: [], today: [], upcoming: [] };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales follow-ups"
        description="Your active leads by next follow-up date. Overdue first: clear them and keep the pipeline moving."
      />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Bucket title="Overdue" hue="rose" icon={AlertTriangle} leads={data.overdue as FollowupLead[]} />
        <Bucket title="Today" hue="amber" icon={CalendarClock} leads={data.today as FollowupLead[]} />
        <Bucket title="Upcoming" hue="slate" icon={CalendarDays} leads={data.upcoming as FollowupLead[]} />
      </div>
    </div>
  );
}

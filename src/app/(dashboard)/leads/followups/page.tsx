import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, CalendarDays, ChevronRight } from "lucide-react";
import { getSalesFollowupQueue } from "@/actions/lead.actions";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Face, ListBody, ListCard, ListFooter, ListTab, ListTabs } from "@/components/ui/list-card";
import { LOOK_BUTTON, LOOK_LINE, LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/shared/status-pill";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { leadStatusLabel } from "@/lib/crm/lead-status-label";

export const metadata: Metadata = { title: "Sales Follow-ups" };
export const dynamic = "force-dynamic";

// ============================================================
// /leads/followups: the call list. One card (owner's design, 1 Jan 2027):
// pill tabs All / Overdue / Today / Upcoming with their counts, then the rows,
// overdue first. The tab is ?show= in the address and only picks which of the
// three loaded buckets is drawn.
// ============================================================

interface FollowupLead {
  id: string;
  title: string;
  status: string;
  estimatedValue: string | number | null;
  followUpDate: string | null;
  contact?: { firstName: string; lastName: string } | null;
  assignedTo?: { name: string | null } | null;
}

type BucketKey = "overdue" | "today" | "upcoming";
const BUCKET: Record<BucketKey, { label: string; tone: "red" | "gold" | "blue" }> = {
  overdue: { label: "Overdue", tone: "red" },
  today: { label: "Today", tone: "gold" },
  upcoming: { label: "Upcoming", tone: "blue" },
};

const inr = (n: string | number | null) => (n == null ? "" : "₹" + Math.round(Number(n)).toLocaleString("en-IN"));

export default async function SalesFollowupsPage({ searchParams }: { searchParams: Promise<{ show?: string | string[] }> }) {
  const res = await getSalesFollowupQueue();
  const data = res.success ? res.data : { overdue: [], today: [], upcoming: [] };
  const buckets: Record<BucketKey, FollowupLead[]> = {
    overdue: data.overdue as FollowupLead[],
    today: data.today as FollowupLead[],
    upcoming: data.upcoming as FollowupLead[],
  };
  const order: BucketKey[] = ["overdue", "today", "upcoming"];
  const total = order.reduce((n, k) => n + buckets[k].length, 0);

  const asked = (await searchParams).show;
  const wanted = Array.isArray(asked) ? asked[0] : asked;
  const show: BucketKey | "all" = order.find((k) => k === wanted) ?? "all";
  const rows = (show === "all" ? order : [show]).flatMap((k) => buckets[k].map((lead) => ({ lead, bucket: k })));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Follow-ups"
        description="Start with overdue conversations and set the next contact date."
      >
        <Link href="/calendar" className={LOOK_BUTTON}>
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
          My calendar
        </Link>
      </PageHeader>

      <ListCard>
        <ListTabs label="Follow-ups by due date">
          <ListTab href="/leads/followups" scroll={false} active={show === "all"} count={total}>
            All
          </ListTab>
          {order.map((k) => (
            <ListTab key={k} href={`/leads/followups?show=${k}`} scroll={false} active={show === k} count={buckets[k].length}>
              {BUCKET[k].label}
            </ListTab>
          ))}
        </ListTabs>
        <ListBody>
          {rows.length === 0 ? (
            <EmptyState
              className="py-12"
              icon={<CalendarClock />}
              title={
                show === "overdue"
                  ? "Nothing overdue"
                  : show === "today"
                    ? "No follow-ups due today"
                    : show === "upcoming"
                      ? "No upcoming follow-ups"
                      : "No follow-ups to make"
              }
              description="A lead shows up here when its next follow-up date is set. Open a lead and choose its next step to add it to this list."
              action={
                <Link href="/leads" className={LOOK_BUTTON}>
                  Open leads
                </Link>
              }
            />
          ) : (
            rows.map(({ lead: l, bucket }) => (
              // The row opens the lead. On a phone the second line wraps, so
              // the customer, value and owner are never cut off.
              <Link
                key={l.id}
                href={`/leads/${l.id}`}
                data-slot="list-row"
                aria-label={`Open ${l.title}: follow-up ${formatFollowUp(l.followUpDate)}`}
                className={LOOK_LINE}
              >
                <Face name={l.title} seed={l.id} />
                <span className="min-w-0 flex-1">
                  <span className={`${LOOK_ROW_NAME} truncate`}>{l.title}</span>
                  <span className={`${LOOK_ROW_SUB} sm:truncate`}>
                    {l.contact ? `${l.contact.firstName} ${l.contact.lastName}` : "—"}
                    {l.estimatedValue ? (
                      <>
                        {" · "}
                        <span className="numeric">{inr(l.estimatedValue)}</span>
                      </>
                    ) : null}
                    {l.assignedTo?.name ? ` · ${l.assignedTo.name}` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row-reverse sm:items-center sm:gap-4">
                  {/* A fixed width from sm up, so the dates of all rows start on one line. */}
                  <span className="flex items-center gap-1.5 sm:w-[204px] sm:justify-end">
                    <StatusPill label={leadStatusLabel(l.status)} hue="blue" size="xs" className="max-sm:hidden" />
                    <Badge variant={BUCKET[bucket].tone} dot>
                      {BUCKET[bucket].label}
                    </Badge>
                  </span>
                  <span
                    className={`numeric text-[12px] sm:min-w-[132px] sm:text-[13px] ${bucket === "overdue" ? "font-semibold text-destructive" : "text-muted-foreground"}`}
                  >
                    {formatFollowUp(l.followUpDate)}
                  </span>
                  <span className="text-[11px] text-muted-foreground sm:hidden">{leadStatusLabel(l.status)}</span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-[#a09499]" />
              </Link>
            ))
          )}
        </ListBody>
        {rows.length > 0 && (
          <ListFooter>
            <span className="tabular-nums">
              {rows.length.toLocaleString("en-IN")} {rows.length === 1 ? "follow-up" : "follow-ups"}
            </span>
          </ListFooter>
        )}
      </ListCard>
    </div>
  );
}

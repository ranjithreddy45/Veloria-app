import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Face, SectionCard } from "@/components/ui/list-card";
import { MetricStrip } from "@/components/ui/metric-strip";
import { StatTile } from "@/components/ui/stat-tile";
import { PageHeader } from "@/components/layout/page-header";
import { LOOK_BUTTON_MAIN, LOOK_CARD, LOOK_LABEL, LOOK_TOOL } from "@/lib/ui/workspace-look";
import { formatFollowUp } from "@/lib/crm/follow-up-time";
import { formatIstDay, formatIstTime } from "@/lib/home/ist";
import { loadBoard, type LeadRow, type MissedRow } from "@/lib/sales-ops/board.server";
import { LEADER_ACTIONS, reasonLabel } from "@/lib/sales-ops/rules";
import { cn, formatINR } from "@/lib/utils";
import { ActButton, FillValuesButton } from "./_components/act-button";
import { salesGate } from "./_components/gate";

export const metadata = { title: "Sales accountability · Veloria Grand" };
export const dynamic = "force-dynamic";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// What the Head of Sales has to act on, and what was done about it day by day.
export default async function SalesAccountabilityPage() {
  const no = await salesGate();
  // Switched off, or not for this person: the same title, and the reason in a card.
  if (no) {
    return (
      <div className="space-y-5">
        <PageHeader title="Accountability" description="Record an action for missed calls, removed leads or incomplete wins." />
        <div className={LOOK_CARD}>{no}</div>
      </div>
    );
  }
  const b = await loadBoard();
  const today = b.days[0]?.count;
  const canFill = b.noValue.filter((l) => (l.value ?? 0) > 0).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Accountability"
        description="Record an action for missed calls, removed leads or incomplete wins, and see what was done about each, day by day."
      />

      {/* The four numbers of the page, joined. Each opens its list below. */}
      <MetricStrip>
        <StatTile label="Missed follow-ups" value={b.waiting.length} sub="Waiting for an action" href="#missed" />
        <StatTile label="Acted on today" value={today?.acted ?? 0} sub="See day by day" href="#days" />
        <StatTile label="Deleted leads" value={b.deleted.total} sub="To review" href="/sales/accountability/deleted" />
        <StatTile label="Won without payment" value={b.unpaid.length} sub="No payment, no reason" href="#unpaid" />
      </MetricStrip>

      <SectionCard
        id="missed"
        className="scroll-mt-20"
        flush
        title={<Title n={b.waiting.length}>Missed follow-ups</Title>}
        description="Nobody called the customer or wrote a note within 3 hours. Nearest event first."
      >
        <Missed rows={b.waiting} empty="Nothing is waiting. Every missed follow-up has an action recorded." />
        {b.acted.length > 0 && (
          <div className={`border-t ${RULE}`}>
            <div className={SUB}>
              <h3 className={LOOK_LABEL}>
                Acted on, customer not contacted yet <span className="font-normal tabular-nums text-muted-foreground">{b.acted.length}</span>
              </h3>
              <p className={NOTE}>These come back to the list after two days.</p>
            </div>
            <Missed rows={b.acted} />
          </div>
        )}
        {b.overdue.length > 0 && (
          <div className={`border-t ${RULE}`}>
            <div className={`${SUB} pb-4`}>
              <h3 className={LOOK_LABEL}>All overdue follow-ups, by salesperson</h3>
              <p className={NOTE}>The list above holds the last 7 days and leads with an event in the next 60 days. These numbers include the older ones.</p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {b.overdue.map((o) => (
                  <li key={o.ownerId || "none"}>
                    <Link href={`/leads?scope=all&due=overdue&owner=${o.ownerId || "NONE"}`} className={LOOK_TOOL}>
                      {o.owner} <span className="tabular-nums text-muted-foreground">{o.n}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </SectionCard>

      <SectionCard
        id="days"
        className="scroll-mt-20"
        flush
        title="Day by day"
        description="Acted on = somebody recorded what they did. A changed date alone is not counted."
      >
        {b.days.length === 0 ? (
          <p className={`border-t ${RULE} ${ROW_PAD} ${NOTE}`}>The record starts with the first missed follow-up.</p>
        ) : (
          <ul className={`border-t ${RULE} text-[13px]`}>
            {b.days.map((d, i) => (
              <li key={d.key.toISOString()} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-t ${RULE} ${ROW_PAD} first:border-t-0`}>
                <span className={cn("text-foreground", i === 0 && "font-[620]")}>{i === 0 ? "Today" : formatIstDay(d.key)}</span>
                <span className="tabular-nums text-muted-foreground">
                  {d.count.acted} acted on, {d.count.contacted} contacted by the salesperson, {d.count.waiting} waiting
                  {d.count.late > 0 && <span className="font-semibold text-destructive">, {d.count.late} over a day</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {b.doneToday.length > 0 && (
          <div className={`border-t ${RULE}`}>
            <div className={SUB}>
              <h3 className={LOOK_LABEL}>Done today</h3>
            </div>
            <ul className="text-[13px]">
              {b.doneToday.map((a) => (
                <li key={a.id} className={`border-t ${RULE} ${ROW_PAD} first:border-t-0`}>
                  <p>
                    <Link href={`/leads/${a.leadId}`} className="font-[620] text-foreground underline-offset-4 hover:text-primary hover:underline">{a.customer}</Link>
                    <span className="text-muted-foreground"> · {reasonLabel(LEADER_ACTIONS, a.kind)} · {a.by ?? "Someone"}, {formatIstTime(a.at)}</span>
                  </p>
                  {a.note && <p className="break-words text-muted-foreground">{a.note}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title={<Title n={b.deleted.total}>Deleted leads to review</Title>}
        description={
          b.deleted.total === 0
            ? "Every deleted lead has been reviewed."
            : `${b.deleted.talked} had a call of 2 minutes or more and no other lead. None is erased until it is reviewed.`
        }
        action={
          b.deleted.total > 0 ? (
            <Link href="/sales/accountability/deleted" className={LOOK_BUTTON_MAIN}>
              Review deleted leads
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          ) : undefined
        }
        flush
        // No rows under this heading: the body only evens out the space under it.
        bodyClassName="h-[3px] sm:h-[7px]"
      />

      <SectionCard
        id="unpaid"
        className="scroll-mt-20"
        flush
        title={<Title n={b.unpaid.length}>Won without payment</Title>}
        description="Won since 1 October with no payment recorded and no reason that still holds. Open the lead to give one."
      >
        <Leads rows={b.unpaid} empty="Every Won lead has a payment or a reason." when="Won" />
      </SectionCard>

      <SectionCard
        flush
        title={<Title n={b.noValue.length}>Quoted without a value</Title>}
        description="Open leads at Proposal sent or Negotiation, or with an approved quotation, and no expected value."
        action={canFill > 0 ? <FillValuesButton n={canFill} /> : undefined}
      >
        <Leads rows={b.noValue} empty="Every quoted lead has a value." when="Event" />
      </SectionCard>
    </div>
  );
}

/** A hairline inside a card. */
const RULE = "border-[color:var(--look-rule,var(--border))]";
/** A row's padding: the card's side padding. */
const ROW_PAD = "px-[15px] py-3 sm:px-[22px]";
/** The heading block of a group inside a card. */
const SUB = "px-[15px] pt-4 pb-2 sm:px-[22px]";
const NOTE = "text-[12.5px] leading-relaxed text-muted-foreground";

/** A card title with its count beside it. */
function Title({ n, children }: { n?: number; children: React.ReactNode }) {
  return (
    <>
      {children}
      {n ? <span className="ml-2 text-[13px] font-normal tabular-nums tracking-normal text-muted-foreground">{n}</span> : null}
    </>
  );
}

function Missed({ rows, empty }: { rows: MissedRow[]; empty?: string }) {
  if (rows.length === 0) return empty ? <p className={`border-t ${RULE} ${ROW_PAD} ${NOTE}`}>{empty}</p> : null;
  return (
    <ul className={`border-t ${RULE}`}>
      {rows.map((r) => (
        <li key={r.id} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t ${RULE} ${ROW_PAD} text-[13px] first:border-t-0`}>
          <div className="flex min-w-0 flex-1 basis-64 items-start gap-[11px]">
            <Face name={r.customer} seed={r.leadId} />
            <div className="min-w-0 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2">
                <Link href={`/leads/${r.leadId}`} className="text-[13.7px] font-[620] text-foreground underline-offset-4 hover:text-primary hover:underline">{r.customer}</Link>
                {r.late && <Badge variant="red" dot>Over a day</Badge>}
              </p>
              <p className="text-[12px] text-muted-foreground">
                {r.owner} · due {formatFollowUp(r.dueAt)}
                {r.eventDate && ` · event ${formatIstDay(r.eventDate)}`}
                {r.value ? ` · ${formatINR(r.value)}` : ""}
              </p>
              {r.last && (
                <p className="break-words text-[12px] text-muted-foreground">
                  {reasonLabel(LEADER_ACTIONS, r.last.kind)}, {r.last.by ?? "someone"}, {formatIstDay(r.last.at)}: {r.last.note}
                </p>
              )}
            </div>
          </div>
          <ActButton itemId={r.id} customer={r.customer} again={!!r.last} />
        </li>
      ))}
    </ul>
  );
}

const SHOWN = 10;

function Leads({ rows, empty, when }: { rows: LeadRow[]; empty: string; when: string }) {
  if (rows.length === 0) return <p className={`border-t ${RULE} ${ROW_PAD} ${NOTE}`}>{empty}</p>;
  const line = (r: LeadRow) => (
    <li key={r.leadId} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t ${RULE} ${ROW_PAD} text-[13px] first:border-t-0`}>
      <span className="flex min-w-0 items-center gap-[11px]">
        <Face name={r.customer} seed={r.leadId} />
        <span className="min-w-0">
          <Link href={`/leads/${r.leadId}`} className="block truncate text-[13.7px] font-[620] text-foreground underline-offset-4 hover:text-primary hover:underline">{r.customer}</Link>
          <span className="block truncate text-[12px] text-muted-foreground">{r.owner}{r.detail ? ` · ${r.detail}` : ""}</span>
        </span>
      </span>
      <span className="tabular-nums text-muted-foreground">
        {r.at && `${when} ${formatIstDay(r.at)}`}
        {r.value ? `${r.at ? " · " : ""}${formatINR(r.value)}` : ""}
      </span>
    </li>
  );
  return (
    <>
      <ul className={`border-t ${RULE}`}>{rows.slice(0, SHOWN).map(line)}</ul>
      {rows.length > SHOWN && (
        <details className={`border-t ${RULE}`}>
          <summary className={`flex min-h-11 cursor-pointer items-center ${ROW_PAD} text-[13px] font-[630] text-primary`}>Show {plural(rows.length - SHOWN, "more lead")}</summary>
          <ul className={`border-t ${RULE}`}>{rows.slice(SHOWN).map(line)}</ul>
        </details>
      )}
    </>
  );
}

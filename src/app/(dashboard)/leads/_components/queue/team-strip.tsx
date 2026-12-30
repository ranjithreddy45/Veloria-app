"use client";

import * as React from "react";
import { ChevronDown, Settings2, Target } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useLeadPerms } from "@/hooks/use-lead-perms";
import { NO_OWNER, QUEUE_FILTER_KEYS } from "@/lib/crm/lead-queue-params";
import type { QueueView } from "@/lib/crm/lead-queue";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { replyTime, targetPct, type TeamNumbers, type TeamRow, type TeamTarget } from "@/lib/crm/lead-team";
import { istDayKey, istDayOfMonth, shiftDayKey } from "@/lib/crm/ist-month";
import { targetPlan } from "@/lib/crm/target-plan";
import { cn, formatINR } from "@/lib/utils";
import { compactINR } from "../leads-stat-strip";
import { LeadSetupDialog } from "./lead-setup-dialog";
import { useNow } from "./now-context";
import { useQueueNav } from "./use-queue-nav";

/** What a number opens. Every one clears the three things the strip ignores, then sets its own. */
type Open = { show?: QueueView; status?: string; closed?: boolean };
const COLUMNS: { label: string; text: (n: TeamNumbers) => string; opens: Open; alarm?: (n: TeamNumbers) => boolean; title: string }[] = [
  { label: "New leads", text: (n) => num(n.leads), opens: {}, title: "Leads that came in during the dates chosen" },
  { label: "Uncontacted", text: (n) => num(n.uncontacted), opens: { show: "uncontacted" }, alarm: (n) => n.uncontacted > 0, title: "Nobody has called or messaged yet" },
  { label: "First reply", text: (n) => replyTime(n.medianReplyMin), opens: { show: "replied" }, title: "Middle time from the lead coming in to our first reply. Opens the leads we replied to" },
  { label: "Overdue", text: (n) => num(n.overdue), opens: { show: "overdue" }, alarm: (n) => n.overdue > 0, title: "Follow-ups that have passed" },
  { label: "Stale", text: (n) => num(n.stale), opens: { show: "stale" }, title: "Nothing has happened for too long" },
  { label: "Site visits", text: (n) => num(n.visits), opens: { show: "visited" }, title: "Leads with a site visit booked or done" },
  { label: "Bookings", text: (n) => num(n.won), opens: { status: "WON", closed: true }, title: "Leads that closed in the dates chosen, whenever they came in" },
  { label: "Of these, won", text: (n) => (n.conversion === null ? "–" : `${n.conversion}%`), opens: { status: "WON" }, title: "Of the leads that came in during these dates, how many are Won so far. Bookings goes by the day a lead closed, so the two can differ" },
];

const num = (n: number) => n.toLocaleString("en-IN");

const DATES = [
  { label: "All time", days: null },
  { label: "Today", days: 0 },
  { label: "7 days", days: 6 },
  { label: "30 days", days: 29 },
  { label: "This month", days: "month" },
] as const;

/** Managers on All leads: the team's numbers. Everyone else: their own month against target. */
export function TeamStrip({ data }: { data: LeadQueueData }) {
  const perms = useLeadPerms();
  const { team } = data;
  if (!data.manages || data.scope !== "all") return <OwnMonth month={team.month} />;
  return <ManagerStrip data={data} canSetUp={perms.canAssign && team.canSetUp} />;
}

function OwnMonth({ month }: { month: TeamTarget }) {
  const { day, days } = istDayOfMonth(useNow());
  const plan = targetPlan(month, day, days);
  const amount = (n: number) => (plan?.unit === "value" ? compactINR(Math.round(n)) : num(Math.ceil(n)));
  if (!month.bookings && !month.value && !month.targetBookings && !month.targetValue) return null;
  return (
    <div className="surface-glass flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border px-3 py-2 text-body">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <Target className="size-4 text-primary" aria-hidden />
        Your month
      </span>
      <MonthCell month={month} wide />
      {plan && plan.toGo > 0 && (
        <span className="whitespace-nowrap tabular-nums">
          <strong className="font-semibold">{amount(plan.toGo)} to go</strong>
          <span className="text-muted-foreground">: {amount(plan.perDay)} a day for {plan.daysLeft} {plan.daysLeft === 1 ? "day" : "days"}</span>
        </span>
      )}
    </div>
  );
}

/**
 * "₹5.8 L of ₹15 L" with a bar, and the number of bookings. An amount that
 * starts from a typed figure says when, and leaves the count out.
 * A total with typed amounts in it says so, unless bookings are what is aimed at.
 */
function MonthCell({ month, wide }: { month: TeamTarget | null; wide?: boolean }) {
  if (!month) return <span className="text-muted-foreground">–</span>;
  const typed = month.enteredAt !== null;
  const byHand = !!month.partTyped && month.targetBookings === 0;
  const pct = (typed || (month.partTyped && month.targetValue > 0) ? null : targetPct(month.bookings, month.targetBookings)) ?? targetPct(month.value, month.targetValue);
  const count = `${num(month.bookings)}${month.targetBookings ? ` of ${num(month.targetBookings)}` : ""} ${month.bookings === 1 && !month.targetBookings ? "booking" : "bookings"}`;
  return (
    <span className={cn("flex min-w-0 gap-x-3", wide ? "flex-wrap items-center max-sm:contents" : "flex-col")}>
      <span className="whitespace-nowrap font-semibold tabular-nums" title={formatINR(month.value)}>
        {compactINR(month.value)}
        {month.targetValue > 0 && <span className="font-normal text-muted-foreground"> of {compactINR(month.targetValue)}</span>}
      </span>
      {pct !== null && <Progress value={pct} className={cn("h-1.5", wide ? "w-28 max-sm:w-16" : "my-0.5 w-24")} aria-label={`${pct}% of target`} />}
      <span className="whitespace-nowrap text-meta tabular-nums text-muted-foreground">{typed ? `Entered ${dayLabel(month.enteredAt!)} + new bookings` : byHand ? "Some entered by hand" : count}</span>
    </span>
  );
}

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const dayLabel = (d: Date) => DAY.format(new Date(d));

function ManagerStrip({ data, canSetUp }: { data: LeadQueueData; canSetUp: boolean }) {
  const { sp, go, pending } = useQueueNav();
  const now = useNow();
  const [setup, setSetup] = React.useState(false);
  const { team } = data;
  const by = sp.get("by");

  const today = istDayKey(now);
  // The closing dates are in use once Bookings is pressed, or when only Won leads are listed and no came-in date is set.
  const byClosing = team.period?.closed || (sp.get("status") === "WON" && !sp.get("createdFrom") && !sp.get("createdTo"));
  const from = sp.get("wonFrom") ?? sp.get("createdFrom") ?? "";
  const to = sp.get("wonTo") ?? sp.get("createdTo") ?? "";
  const dates = (from: string | null, to: string | null, closed: boolean) =>
    closed ? { wonFrom: from, wonTo: to, createdFrom: null, createdTo: null } : { createdFrom: from, createdTo: to, wonFrom: null, wonTo: null };
  const startOf = (d: (typeof DATES)[number]["days"]) => (d === null ? "" : d === "month" ? `${today.slice(0, 7)}-01` : shiftDayKey(today, -d));
  // On the 1st, "Today" and "This month" are the same day: the first match is the one shown.
  const chosen = DATES.find((d) => from === startOf(d.days) && (to === "" || to === today))?.label;

  function open(what: Open, row?: TeamRow) {
    go({
      owner: null,
      show: what.show ?? null,
      status: what.status ?? null,
      ...(team.period && dates(team.period.from, team.period.to, !!what.closed)),
      ...(row ? { [by === "property" ? "venue" : "owner"]: row.key } : {}),
    });
    toList();
  }
  /** This month is about the day the advance came in, so every other filter would hide some of it. */
  function openMonth(row?: TeamRow) {
    go({ ...Object.fromEntries(QUEUE_FILTER_KEYS.map((k) => [k, null])), team: null, show: "advance", ...(row ? { owner: row.key } : {}) });
    toList();
  }
  const toList = () => document.getElementById("lead-list")?.scrollIntoView({ block: "start", behavior: "smooth" });

  return (
    <section aria-label="Team numbers" className={cn("surface-glass overflow-hidden rounded-2xl border border-border", pending && "opacity-70")}>
      <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
        <span className="text-detail text-muted-foreground">{byClosing ? "Closed:" : "Came in:"}</span>
        <div role="group" aria-label={byClosing ? "Leads that closed" : "Leads that came in"} className="-mx-1 flex min-w-0 max-w-full gap-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {DATES.map((d) => (
            <button
              key={d.label}
              type="button"
              aria-pressed={chosen === d.label}
              onClick={() => go(dates(startOf(d.days) || null, null, byClosing))}
              className={cn(
                "h-9 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-detail font-medium transition-colors md:h-7",
                chosen === d.label ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {d.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 md:ml-auto">
          {(["person", "property"] as const).map((v) => (
            <Button
              key={v}
              variant={by === v ? "default" : "outline"}
              size="sm"
              className="h-9 gap-1 md:h-7"
              aria-expanded={by === v}
              onClick={() => go({ by: by === v ? null : v })}
            >
              {v === "person" ? "By person" : "By property"}
              <ChevronDown className={cn("size-3.5 transition-transform", by === v && "rotate-180")} aria-hidden />
            </Button>
          ))}
          {canSetUp && (
            <Button variant="outline" size="sm" className="h-9 gap-1 md:h-7" onClick={() => setSetup(true)}>
              <Settings2 className="size-3.5" aria-hidden />
              <span className="sr-only sm:not-sr-only">Rules and targets</span>
            </Button>
          )}
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {COLUMNS.map((c) => (
          <button
            key={c.label}
            type="button"
            title={c.title}
            onClick={() => open(c.opens)}
            className="flex min-w-20 flex-1 flex-col rounded-lg px-2 py-1 text-left transition-colors hover:bg-muted/60"
          >
            <span className="block whitespace-nowrap text-meta text-muted-foreground">{c.label}</span>
            <span className={cn("block whitespace-nowrap text-lede font-bold tabular-nums leading-tight", c.alarm?.(team.total) && "text-destructive")}>{c.text(team.total)}</span>
          </button>
        ))}
        <button
          type="button"
          title="Everyone's bookings this month against the targets, without GST: each lead once, by its first advance. Opens those leads"
          onClick={() => openMonth()}
          className="order-first flex min-w-32 flex-1 flex-col rounded-lg md:order-none px-2 py-1 text-left transition-colors hover:bg-muted/60"
        >
          <span className="block whitespace-nowrap text-meta text-muted-foreground">This month</span>
          <MonthCell month={team.month} />
        </button>
      </div>

      {team.by && (
        <div className="max-h-[26rem] overflow-auto border-t bg-card">
          <table className="w-full border-collapse text-body">
            <thead className="sticky top-0 z-20 bg-card">
              <tr className="text-left text-meta text-muted-foreground">
                <th scope="col" className="sticky left-0 bg-card px-3 py-2 font-medium">
                  {team.by === "person" ? "Person" : "Property"}
                </th>
                {COLUMNS.map((c) => (
                  <th key={c.label} scope="col" title={c.title} className="whitespace-nowrap px-2 py-2 text-right font-medium">
                    {c.label}
                  </th>
                ))}
                {team.by === "person" && <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">This month</th>}
              </tr>
            </thead>
            <tbody>
              {team.head && (
                <TeamRowView
                  name={team.head.name}
                  note="Head of Sales, whole team"
                  row={{ key: team.head.id, label: team.head.name, numbers: team.total, month: team.month }}
                  person
                  onOpen={(what) => open(what)}
                  onMonth={() => openMonth()}
                />
              )}
              {team.rows.map((r) => (
                <TeamRowView
                  key={r.key}
                  name={r.key === team.head?.id ? `${r.label} (own leads)` : r.label}
                  row={r}
                  person={team.by === "person"}
                  onOpen={(what) => open(what, r)}
                  onMonth={() => openMonth(r)}
                />
              ))}
            </tbody>
          </table>
          {team.rows.length === 0 && <p className="px-3 py-4 text-body text-muted-foreground">No leads came in or closed during these dates.</p>}
        </div>
      )}
      {canSetUp && <LeadSetupDialog open={setup} onOpenChange={setSetup} />}
    </section>
  );
}

/** Solid, so the numbers do not show through the name while the table scrolls sideways. */
const LEAD_ROW = "bg-[color-mix(in_oklab,var(--primary)_6%,var(--card))]";

/** One person or property. The Head of Sales's row (with a note) carries the team's numbers. */
function TeamRowView({ name, note, row, person, onOpen, onMonth }: { name: string; note?: string; row: TeamRow; person: boolean; onOpen: (what: Open) => void; onMonth: () => void }) {
  return (
    <tr className={cn("border-t", note && LEAD_ROW)}>
      <th scope="row" className={cn("sticky left-0 z-10 max-w-48 bg-card px-3 py-1 text-left font-medium", row.key === NO_OWNER && "text-destructive", note && cn("font-bold", LEAD_ROW))} title={name}>
        <span className="block truncate">{name}</span>
        {note && <span className="block truncate text-meta font-normal text-muted-foreground">{note}</span>}
      </th>
      {COLUMNS.map((c) => {
        const text = c.text(row.numbers);
        const tone = cn("tabular-nums", c.alarm?.(row.numbers) && "font-semibold text-destructive", text === "0" && "text-muted-foreground");
        return (
          <td key={c.label} className="px-0.5 py-0.5 text-right">
            {/* An outside hall has no entry in the Property filter, so its numbers only inform. */}
            {row.key === "OUTSIDE" ? (
              <span className={cn("px-2", tone)}>{text}</span>
            ) : (
              <button
                type="button"
                aria-label={`${name}, ${c.label}: ${text}`}
                onClick={() => onOpen(c.opens)}
                className={cn("h-9 w-full whitespace-nowrap rounded-md px-2 text-right hover:bg-muted md:h-8", tone)}
              >
                {text}
              </button>
            )}
          </td>
        );
      })}
      {person && (
        <td className="px-1 py-0.5">
          <button type="button" aria-label={`${name}, sold this month`} onClick={onMonth} className="rounded-md px-2 py-1 text-left hover:bg-muted">
            <MonthCell month={row.month} />
          </button>
        </td>
      )}
    </tr>
  );
}

"use client";

import * as React from "react";
import { ArrowUpRight, Settings2, Trophy } from "lucide-react";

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
import "./lead-views.css";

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

const SEGMENTS = "flex items-center gap-px rounded-[10px] bg-[#f1edee] p-[3px] dark:bg-[#362b34]";
const segment = (on: boolean) =>
  cn(
    "h-[36px] shrink-0 whitespace-nowrap rounded-lg px-3 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:h-[31px]",
    on ? "bg-card font-bold text-foreground shadow-[0_1px_3px_rgba(49,32,43,0.11)]" : "font-medium text-muted-foreground hover:text-primary",
  );

const DATES = [
  { label: "All time", days: null },
  { label: "Today", days: 0 },
  { label: "7 days", days: 6 },
  { label: "30 days", days: 29 },
  { label: "This month", days: "month" },
] as const;

/**
 * Managers on All leads: the team's numbers. Everyone else: their own month
 * against target. `onOpened` runs when a number has opened its list.
 */
export function TeamStrip({ data, onOpened }: { data: LeadQueueData; onOpened?: () => void }) {
  const perms = useLeadPerms();
  const { go } = useQueueNav();
  const { team } = data;
  if (data.manages && data.scope === "all") return <ManagerStrip data={data} canSetUp={perms.canAssign && team.canSetUp} onOpened={onOpened} />;
  return (
    <div className="space-y-3">
      <OwnMonth month={team.month} />
      {data.manages && (
        <p className="text-[13px] text-muted-foreground">
          The team&apos;s numbers show under All leads.{" "}
          <button type="button" className="font-semibold text-primary hover:underline" onClick={() => go({ scope: "all" })}>
            Show the team&apos;s numbers
          </button>
        </p>
      )}
    </div>
  );
}

function OwnMonth({ month }: { month: TeamTarget }) {
  const { day, days } = istDayOfMonth(useNow());
  const plan = targetPlan(month, day, days);
  const amount = (n: number) => (plan?.unit === "value" ? compactINR(Math.round(n)) : num(Math.ceil(n)));
  if (!month.bookings && !month.value && !month.targetBookings && !month.targetValue) {
    return <p className="rounded-xl border border-dashed border-border px-4 py-5 text-[13px] text-muted-foreground">No bookings yet this month, and no target set for you.</p>;
  }
  return (
    <GoalStrip month={month} whose="Your ">
      {plan && plan.toGo > 0 && (
        <span className="mt-1.5 block text-[12px] tabular-nums text-white/80">
          <strong className="font-semibold text-white">{amount(plan.toGo)} to go</strong>: {amount(plan.perDay)} a day for {plan.daysLeft} {plan.daysLeft === 1 ? "day" : "days"}
        </span>
      )}
    </GoalStrip>
  );
}

/**
 * How far along a month is, and the words beside it. An amount that starts from
 * a typed figure says when, and leaves the count out. A total with typed
 * amounts in it says so, unless bookings are what is aimed at.
 */
function monthFacts(month: TeamTarget): { pct: number | null; note: string } {
  const typed = month.enteredAt !== null;
  const byHand = !!month.partTyped && month.targetBookings === 0;
  const pct = (typed || (month.partTyped && month.targetValue > 0) ? null : targetPct(month.bookings, month.targetBookings)) ?? targetPct(month.value, month.targetValue);
  const count = `${num(month.bookings)}${month.targetBookings ? ` of ${num(month.targetBookings)}` : ""} ${month.bookings === 1 && !month.targetBookings ? "booking" : "bookings"}`;
  return { pct, note: typed ? `Entered ${dayLabel(month.enteredAt!)} + new bookings` : byHand ? "Some entered by hand" : count };
}

const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" });

/** The month against its target. With `onOpen` the whole strip opens the leads behind it. */
function GoalStrip({ month, whose = "", onOpen, children }: { month: TeamTarget; whose?: string; onOpen?: () => void; children?: React.ReactNode }) {
  const now = useNow();
  const { pct, note } = monthFacts(month);
  const body = (
    <>
      <Trophy className="size-[23px] shrink-0 text-[#ffe2a6]" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-bold tabular-nums sm:text-[14px]" title={formatINR(month.value)}>
          {whose}{MONTH.format(now)} · {compactINR(month.value)}
          {month.targetValue > 0 && ` of ${compactINR(month.targetValue)}`}
        </span>
        <span className="block text-[12px] tabular-nums text-white/80">{note}</span>
        {pct !== null && (
          <span className="mt-2 block h-[5px] overflow-hidden rounded-full bg-white/20" aria-hidden>
            <span className="block h-full rounded-full bg-[#ffdc92]" style={{ width: `${pct}%` }} />
          </span>
        )}
        {children}
      </span>
      {pct !== null && (
        <strong className="shrink-0 text-[19px] font-bold tabular-nums tracking-[-0.03em] sm:text-[23px]">
          {pct}%<span className="sr-only"> of target</span>
        </strong>
      )}
      {onOpen && <ArrowUpRight className="size-4 shrink-0 text-[#ffe2a6]" aria-hidden />}
    </>
  );
  const shell = "leads-goal-strip flex w-full items-center gap-3 rounded-[14px] p-3.5 text-left text-white sm:gap-4 sm:p-5";
  return onOpen ? (
    <button
      type="button"
      title="Everyone's bookings this month against the targets, without GST: each lead once, by its first advance. Opens those leads"
      onClick={onOpen}
      className={cn(shell, FOCUS, "transition-shadow hover:shadow-[0_3px_12px_rgba(18,57,49,0.25)]")}
    >
      {body}
    </button>
  ) : (
    <div className={shell}>{body}</div>
  );
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

/** One person's month in the table: "₹5.8 L of ₹15 L" with a bar, and the bookings. */
function MonthCell({ month }: { month: TeamTarget | null }) {
  if (!month) return <span className="text-muted-foreground">–</span>;
  const { pct, note } = monthFacts(month);
  return (
    <span className="flex min-w-0 flex-col">
      <span className="whitespace-nowrap font-semibold tabular-nums" title={formatINR(month.value)}>
        {compactINR(month.value)}
        {month.targetValue > 0 && <span className="font-normal text-muted-foreground"> of {compactINR(month.targetValue)}</span>}
      </span>
      {pct !== null && <Progress value={pct} className="my-0.5 h-1.5 w-24" aria-label={`${pct}% of target`} />}
      <span className="whitespace-nowrap text-meta tabular-nums text-muted-foreground">{note}</span>
    </span>
  );
}

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const dayLabel = (d: Date) => DAY.format(new Date(d));

function ManagerStrip({ data, canSetUp, onOpened }: { data: LeadQueueData; canSetUp: boolean; onOpened?: () => void }) {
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
      // The table is part of the panel, which closes now.
      by: null,
    });
    onOpened?.();
  }
  /** This month is about the day the advance came in, so every other filter would hide some of it. */
  function openMonth(row?: TeamRow) {
    go({ ...Object.fromEntries(QUEUE_FILTER_KEYS.map((k) => [k, null])), team: null, by: null, show: "advance", ...(row ? { owner: row.key } : {}) });
    onOpened?.();
  }

  return (
    <section aria-label="Team numbers" className={cn("min-w-0 transition-opacity", pending && "opacity-70")} aria-busy={pending}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <strong className="text-[13px] font-semibold">{byClosing ? "Closed" : "Came in"}</strong>
        <div role="group" aria-label={byClosing ? "Leads that closed" : "Leads that came in"} className={cn(SEGMENTS, "min-w-0 max-w-full overflow-x-auto [scrollbar-width:none] max-sm:order-last max-sm:w-full [&::-webkit-scrollbar]:hidden")}>
          {DATES.map((d) => (
            <button
              key={d.label}
              type="button"
              aria-pressed={chosen === d.label}
              onClick={() => go(dates(startOf(d.days) || null, null, byClosing))}
              className={cn(segment(chosen === d.label), "max-sm:flex-1 max-sm:px-2")}
            >
              {d.label}
            </button>
          ))}
        </div>
        {canSetUp && (
          <Button variant="outline" size="sm" className="ml-auto h-10 gap-1.5 rounded-[10px] text-[12.5px] sm:h-9" onClick={() => setSetup(true)}>
            <Settings2 className="size-4" aria-hidden />
            Rules and targets
          </Button>
        )}
      </div>

      <div className="my-4 grid grid-cols-2 gap-[7px] sm:my-5 sm:grid-cols-4 sm:gap-2.5">
        {COLUMNS.map((c) => (
          <button
            key={c.label}
            type="button"
            title={c.title}
            onClick={() => open(c.opens)}
            className={cn("group relative flex min-w-0 flex-col items-start gap-0.5 rounded-xl border border-border p-2.5 text-left transition-colors hover:bg-accent sm:p-3", FOCUS)}
          >
            <span className="text-[12px] text-muted-foreground">{c.label}</span>
            <b className={cn("whitespace-nowrap text-[20px] font-bold leading-tight tracking-[-0.035em] tabular-nums sm:text-[22px]", c.alarm?.(team.total) && "text-destructive")}>{c.text(team.total)}</b>
            <ArrowUpRight className="absolute bottom-3.5 right-2.5 size-4 text-muted-foreground/60 group-hover:text-primary" aria-hidden />
          </button>
        ))}
      </div>

      <GoalStrip month={team.month} onOpen={() => openMonth()} />

      <div role="group" aria-label="Split the numbers" className={cn(SEGMENTS, "mt-4 w-fit max-sm:w-full")}>
        {(["person", "property"] as const).map((v) => (
          <button key={v} type="button" aria-pressed={by === v} onClick={() => go({ by: by === v ? null : v })} className={cn(segment(by === v), "max-sm:flex-1")}>
            {v === "person" ? "By person" : "By property"}
          </button>
        ))}
      </div>

      {team.by && (
        <div className="mt-3 overflow-x-auto rounded-xl border border-border bg-card" tabIndex={0} role="region" aria-label={team.by === "person" ? "Numbers by person" : "Numbers by property"}>
          <table className="w-full border-collapse text-body">
            <thead>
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

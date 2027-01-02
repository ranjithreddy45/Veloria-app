"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, Check, ChevronRight, CircleCheckBig, Flag, Loader2, MapPin, SlidersHorizontal, Trophy } from "lucide-react";
import { toast } from "sonner";
import { getLeadSetup, saveMarginTargets } from "@/actions/lead-setup.actions";
import { getPlanQuotes } from "@/actions/target-hero.actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { gameMoney } from "@/lib/crm/dashboard-game";
import { bookingsNeeded, heroPercent, leftOf, LEVELS, levelGoal, levelsReached, shareOf, sideGoal, venueGoals, type Goal, type HeroScope, type PlanQuote, type TargetHeroData } from "@/lib/crm/target-hero";
import { formatINR } from "@/lib/utils";
import { leadsHref } from "./links";
import { FOCUS, OUTLINE_BUTTON, TEXT_LINK } from "./parts";
import { exactOf, Face, goalName, leftText, type HeroView } from "./target-words";

// The side panels of the target card: the details and levels, the plan, the
// margin targets form, and the salesperson or venue to look at.

export type PanelKind = "details" | "plan" | "edit" | "pick";
type Choose = (next: { scope: HeroScope; person?: string; venue?: string }) => void;

interface Props {
  kind: PanelKind | null;
  onKind: (kind: PanelKind | null) => void;
  view: HeroView;
  data: TargetHeroData;
  onChoose: Choose;
}

const TITLE: Readonly<Record<PanelKind, string>> = { details: "Target details", plan: "Plan your next wins", edit: "Margin targets", pick: "" };
const PRIMARY = `inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-body font-semibold text-primary-foreground hover:bg-primary/90 ${FOCUS}`;
const SECONDARY = `${OUTLINE_BUTTON} !min-h-11 flex-1 justify-center`;

export function TargetPanel(props: Props) {
  const { kind, onKind, view, data } = props;
  const title = kind === "pick" ? (view.scope === "venue" ? "Choose a venue" : "Choose a salesperson") : kind ? TITLE[kind] : "";
  return (
    <Sheet open={kind !== null} onOpenChange={(open) => !open && onKind(null)}>
      <SheetContent side="right" className="w-full bg-card sm:max-w-[440px]">
        <SheetHeader className="border-b border-border pb-4 pr-14">
          <SheetTitle className="large-title text-[26px] leading-tight">{title}</SheetTitle>
          <SheetDescription className="text-body">
            {kind === "edit" ? "Veloria Grand" : view.name} · {data.month}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-5 pb-6">
          {kind === "details" && <Details {...props} />}
          {kind === "plan" && <Plan key={`${view.scope}-${view.id}`} {...props} />}
          {kind === "edit" && <EditMargin {...props} />}
          {kind === "pick" && <Pick {...props} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The goals on the card's own wine ground. `add` = what the plan has ticked. */
export function GoalSummary({ goals, add, className }: { goals: readonly Goal[]; add?: Partial<Record<Goal["kind"], number>>; className?: string }) {
  return (
    <div className={`flex flex-col gap-4 rounded-2xl bg-[linear-gradient(120deg,#4a0d2c,#7a1f4d)] p-4 text-white ${className ?? ""}`}>
      {goals.map((g) => {
        const now: Goal = { ...g, achieved: g.achieved + (add?.[g.kind] ?? 0) };
        const share = shareOf([now]);
        return (
          <div key={g.kind}>
            <p className="flex items-center justify-between gap-3 text-body font-medium text-[#f7e7ef]">
              {add ? `${goalName(g)}, if these close` : goalName(g)}
              <b className="numeric text-[#ffdf9b]">{heroPercent(share)}%</b>
            </p>
            <p className="numeric mt-0.5">
              <b className="text-[26px] font-bold tracking-[-0.04em]">{g.kind === "deals" ? now.achieved : formatINR(Math.round(now.achieved))}</b>{" "}
              <span className="text-body text-[#f7e7ef]">of {g.kind === "deals" ? g.target : formatINR(Math.round(g.target))}</span>
            </p>
            <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-white/20">
              <span className="block h-full rounded-full bg-[linear-gradient(90deg,#df8b39,#ffd979)] transition-[width] duration-300" style={{ width: `${Math.min(100, share * 100)}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function guidance(view: HeroView, data: TargetHeroData): string {
  const { goals, side } = view;
  if (goals.length === 0) return `No target is set for ${data.month}.`;
  const left = leftText(goals);
  if (!left) return view.scope === "venue" ? "The venue's targets are done. Every new win adds to the lead." : "Target reached. Every booking from here is over it.";
  const days = data.daysLeft === 1 ? "today, the last day" : `in ${data.daysLeft} days`;
  if (view.scope === "venue") return `${left} to go ${days}.`;
  const goal = goals[0]!;
  const more = side ? bookingsNeeded(goal, side) : null;
  const perDay = data.daysLeft > 1 ? `: ${formatINR(Math.ceil(leftOf(goal) / data.daysLeft))} a day` : "";
  return `${left} to go ${days}${perDay}.${more !== null ? ` At this month's average, about ${more} more ${more === 1 ? "booking" : "bookings"}.` : ""}`;
}

function Row({ icon, title, note, end, onClick, current }: { icon: React.ReactNode; title: string; note: string; end?: string; onClick: () => void; current?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-current={current || undefined} className={`flex min-h-14 w-full items-center gap-3 border-b border-border py-2 text-left last:border-0 hover:bg-muted/50 ${FOCUS}`}>
      <span className="flex size-8 shrink-0 items-center justify-center text-primary">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold text-foreground [overflow-wrap:anywhere]">{title}</span>
        <span className="numeric block text-detail text-muted-foreground">{note}</span>
      </span>
      {end && <span className="numeric shrink-0 text-body font-semibold text-foreground">{end}</span>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}

const personNote = (goal: Goal) => (goal.target > 0 ? `${formatINR(Math.round(goal.achieved))} of ${formatINR(Math.round(goal.target))}${goal.kind === "margin" ? " margin" : " sold"}` : `${formatINR(Math.round(goal.achieved))} sold, no target`);

function Details({ view, data, onKind, onChoose }: Props) {
  const { goals, side } = view;
  const reached = levelsReached(goals);
  const venue = view.scope === "venue";
  const without = side ? side.closed - side.costed : 0;
  const rows = view.scope === "company" && data.manager ? data.people : [];
  return (
    <>
      {goals.length > 0 && <GoalSummary goals={goals} />}
      <p className="numeric text-body text-foreground">{guidance(view, data)}</p>
      <div className="flex gap-2.5">
        {venue && data.mayEditVenues && (
          <Link href="/settings/venue-crm" className={SECONDARY}>
            <SlidersHorizontal className="size-4" aria-hidden />
            Edit targets
          </Link>
        )}
        {!venue && data.mayEdit && (
          <button type="button" onClick={() => onKind("edit")} className={SECONDARY}>
            <SlidersHorizontal className="size-4" aria-hidden />
            Edit targets
          </button>
        )}
        <button type="button" onClick={() => onKind("plan")} className={PRIMARY}>
          View plan
          <ArrowRight className="size-4" aria-hidden />
        </button>
      </div>

      {goals.length > 0 && (
        <ol aria-label="Levels" className="flex flex-col">
          {LEVELS.map((l) => {
            const done = l <= reached;
            const Icon = done ? CircleCheckBig : l === 4 ? Trophy : Flag;
            return (
              <li key={l} className="flex min-h-12 items-center gap-3 border-b border-border py-1.5 last:border-0">
                <Icon className={`size-5 shrink-0 ${done ? "text-emerald-600 dark:text-emerald-300" : "text-primary"}`} aria-hidden />
                <span className="numeric min-w-0 flex-1 text-body">
                  <b className="font-semibold text-foreground">{l === 4 ? "Target" : `Level ${l}`}</b>
                  <span className="text-muted-foreground"> · {goals.map((g) => exactOf(g, levelGoal(g, l))).join(" and ")}</span>
                </span>
                <span className="shrink-0 text-detail font-medium text-muted-foreground">{done ? "Reached" : l === reached + 1 ? "Up next" : ""}</span>
              </li>
            );
          })}
        </ol>
      )}

      {rows.length > 0 && (
        <div>
          <h3 className="text-copy font-semibold text-foreground">By salesperson</h3>
          {rows.map((p) => {
            const goal = sideGoal(p);
            return <Row key={p.id} icon={<Face name={p.name} image={p.image} className="size-8" />} title={p.name} note={personNote(goal)} end={goal.target > 0 ? `${heroPercent(shareOf([goal]))}%` : undefined} onClick={() => onChoose({ scope: "person", person: p.id })} />;
          })}
        </div>
      )}

      <div className="flex flex-col gap-2 text-body text-muted-foreground">
        <p>A booking counts once, in the month its first advance comes in. GST is not counted.</p>
        {venue ? (
          goals.length > 1 && <p>A level needs both goals: bookings won and venue revenue.</p>
        ) : (
          <>
            <p>Margin is what the customer pays less what every line costs Veloria Grand.</p>
            {without > 0 && (
              <p>
                {without} of {side!.closed} {side!.closed === 1 ? "booking has" : "bookings have"} a cost missing, so {without === 1 ? "its margin is" : "their margin is"} not in the figure.{" "}
                <Link href="/finance/costs" className={`font-semibold text-primary underline-offset-4 hover:underline ${FOCUS}`}>
                  Open costs
                </Link>
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}

function Pick({ view, data, onChoose }: Props) {
  const [find, setFind] = React.useState("");
  const want = find.trim().toLowerCase();
  if (view.scope !== "venue") {
    return (
      <div>
        {data.people.map((p) => {
          const goal = sideGoal(p);
          return <Row key={p.id} current={p.id === view.id} icon={<Face name={p.name} image={p.image} className="size-8" />} title={p.name} note={personNote(goal)} end={goal.target > 0 ? `${heroPercent(shareOf([goal]))}%` : undefined} onClick={() => onChoose({ scope: "person", person: p.id })} />;
        })}
      </div>
    );
  }
  const shown = data.venues.filter((v) => v.name.toLowerCase().includes(want));
  return (
    <>
      <Input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search venues" aria-label="Search venues" className="h-11" />
      <div>
        {shown.map((v) => {
          const goals = venueGoals(v);
          const note = `${v.deals.achieved}${v.deals.target > 0 ? ` of ${v.deals.target}` : ""} ${v.deals.achieved === 1 && v.deals.target === 0 ? "deal" : "deals"} · ${gameMoney(v.revenue.achieved)}${v.revenue.target > 0 ? ` of ${gameMoney(v.revenue.target)}` : ""}`;
          return <Row key={v.id} current={v.id === view.id} icon={v.id === view.id ? <CircleCheckBig className="size-5" aria-hidden /> : <MapPin className="size-5" aria-hidden />} title={v.name} note={note} end={goals.length > 0 ? `${heroPercent(shareOf(goals))}%` : undefined} onClick={() => onChoose({ scope: "venue", venue: v.id })} />;
        })}
        {shown.length === 0 && <p className="py-8 text-center text-body text-muted-foreground">No venue by that name.</p>}
      </div>
    </>
  );
}

function Plan({ view }: Props) {
  const { goals, scope, id } = view;
  const [loaded, setLoaded] = React.useState<{ quotes: PlanQuote[]; total: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [ticked, setTicked] = React.useState<ReadonlySet<string>>(new Set());
  React.useEffect(() => {
    let live = true;
    getPlanQuotes(scope, id)
      .then((r) => {
        if (!live) return;
        if (r.success) setLoaded(r.data);
        else setError(r.error);
      })
      .catch(() => live && setError("The quotations could not be loaded. Close this and try again."));
    return () => {
      live = false;
    };
  }, [scope, id]);

  const byMargin = goals.some((g) => g.kind === "margin");
  const worth = (q: PlanQuote) => (byMargin ? q.margin : q.value);
  const quotes = loaded?.quotes ?? [];
  const chosen = quotes.filter((q) => ticked.has(q.leadId));
  const sum = chosen.reduce((n, q) => n + (worth(q) ?? 0), 0);
  const unknown = chosen.filter((q) => worth(q) === null).length;
  const add = chosen.length > 0 ? { margin: sum, sales: sum, revenue: sum, deals: chosen.length } : undefined;
  const after = goals.map((g) => ({ ...g, achieved: g.achieved + (add?.[g.kind] ?? 0) }));
  const all = quotes.length > 0 && chosen.length === quotes.length;
  const warm = leadsHref({ status: "QUALIFIED,NEGOTIATION", owner: scope === "person" ? id : null, venue: scope === "venue" ? id : null });
  const toggle = (leadId: string) =>
    setTicked((old) => {
      const next = new Set(old);
      if (!next.delete(leadId)) next.add(leadId);
      return next;
    });

  return (
    <>
      {goals.length > 0 && <GoalSummary goals={goals} add={add} />}
      <p className="numeric flex flex-wrap justify-between gap-x-4 gap-y-1 text-body" aria-live="polite">
        <span className="font-semibold text-emerald-700 dark:text-emerald-300">
          {chosen.length} ticked · +{formatINR(Math.round(sum))}
        </span>
        {goals.length > 0 && <span className="text-muted-foreground">{leftText(after) ? `${leftText(after)} left` : chosen.length > 0 ? "Would reach the target" : "Target reached"}</span>}
      </p>
      {unknown > 0 && <p className="text-detail text-muted-foreground">{unknown === 1 ? "One ticked quotation has" : `${unknown} ticked quotations have`} a cost missing, so {unknown === 1 ? "it adds" : "they add"} nothing here.</p>}

      {error ? (
        <p className="text-body text-destructive">{error}</p>
      ) : !loaded ? (
        <p className="flex items-center gap-2 py-6 text-body text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the open quotations
        </p>
      ) : quotes.length === 0 ? (
        <p className="py-6 text-body text-muted-foreground">No quotation is waiting for an advance here. A warm lead is the next one to quote.</p>
      ) : (
        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="numeric text-copy font-semibold text-foreground">Open quotations · {loaded.total}</h3>
            <button type="button" onClick={() => setTicked(all ? new Set() : new Set(quotes.map((q) => q.leadId)))} className={TEXT_LINK}>
              {all ? "Clear all" : "Tick all"}
            </button>
          </div>
          <p className="text-detail text-muted-foreground">Tick the ones you expect to win. Open a name to follow up.</p>
          <ul className="mt-1">
            {quotes.map((q) => {
              const adds = worth(q);
              return (
                <li key={q.leadId} className="flex items-center gap-1 border-b border-border last:border-0">
                  <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                    <Checkbox className="size-[18px] rounded-[5px]" checked={ticked.has(q.leadId)} onCheckedChange={() => toggle(q.leadId)} aria-label={`Include ${q.name}`} />
                  </label>
                  <Link href={`/leads/${q.leadId}`} className={`group flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg py-2 ${FOCUS}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-semibold text-foreground group-hover:text-primary">{q.name}</span>
                      <span className="numeric block text-detail text-muted-foreground">{[scope === "person" ? null : q.owner, `${gameMoney(q.value)} quoted`].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className={`numeric shrink-0 text-body ${adds === null ? "text-muted-foreground" : "font-semibold text-emerald-700 dark:text-emerald-300"}`}>{adds === null ? "Cost missing" : `${adds < 0 ? "−" : "+"}${formatINR(Math.abs(Math.round(adds)))}`}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
          {loaded.total > quotes.length && <p className="numeric pt-2 text-detail text-muted-foreground">The {quotes.length} largest of {loaded.total}.</p>}
        </div>
      )}

      <div className="flex gap-2.5">
        <Link href={warm} className={SECONDARY}>
          Warm leads
          <ArrowRight className="size-4" aria-hidden />
        </Link>
        {quotes[0] && (
          <Link href={`/leads/${quotes[0].leadId}`} className={PRIMARY}>
            Open top lead
            <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      <p className="text-detail text-muted-foreground">Ticking changes nothing in the CRM. A booking counts when its first advance comes in. Amounts are without GST.</p>
    </>
  );
}

function EditMargin({ onKind }: Props) {
  const router = useRouter();
  const [people, setPeople] = React.useState<{ id: string; name: string; margin: number | null }[] | null>(null);
  const [typed, setTyped] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    getLeadSetup()
      .then((r) => {
        if (!live) return;
        if (!r.success) return setError(r.error);
        setPeople(r.data.people);
        setTyped(Object.fromEntries(r.data.people.map((p) => [p.id, p.margin ? String(p.margin) : ""])));
      })
      .catch(() => live && setError("The targets could not be loaded. Close this and try again."));
    return () => {
      live = false;
    };
  }, []);
  if (error) return <p className="text-body text-destructive">{error}</p>;
  if (!people) {
    return (
      <p className="flex items-center gap-2 py-6 text-body text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading
      </p>
    );
  }
  const total = Object.values(typed).reduce((n, v) => n + (Number(v) || 0), 0);
  async function save() {
    // Only what was changed here is sent.
    const rows = people!.map((p) => ({ userId: p.id, margin: Number(typed[p.id] || 0) })).filter((r, i) => r.margin !== (people![i]!.margin ?? 0));
    if (rows.length === 0) return onKind("details");
    setSaving(true);
    try {
      const r = await saveMarginTargets(rows);
      if (!r.success) return void toast.error(r.error);
      toast.success("Margin targets saved");
      onKind(null);
      router.refresh();
    } catch {
      toast.error("This could not be saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="text-body text-muted-foreground">Margin each person should bring in a month, in rupees without GST. It stays until you change it. Leave it empty for no target.</p>
      <ul className="flex flex-col gap-2">
        {people.map((p) => (
          <li key={p.id}>
            <label className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate text-body font-medium text-foreground">{p.name}</span>
              <Input type="number" inputMode="numeric" min={0} step={1} value={typed[p.id] ?? ""} onChange={(e) => setTyped({ ...typed, [p.id]: e.target.value })} placeholder="None" aria-label={`Margin target for ${p.name}`} className="h-11 w-36 shrink-0" />
            </label>
          </li>
        ))}
      </ul>
      <p className="numeric flex items-center justify-between rounded-xl bg-primary/8 px-4 py-3 text-body font-semibold text-primary">
        Company target <span>{formatINR(total)}</span>
      </p>
      <p className="text-detail text-muted-foreground">The company&apos;s target is the total. Once one is set, this card counts margin in place of sales. Sales targets stay in Leads, Rules and targets.</p>
      <div className="flex gap-2.5">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => onKind("details")}>
          Cancel
        </Button>
        <Button type="submit" className="h-11 flex-1" disabled={saving}>
          {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
          Save targets
        </Button>
      </div>
    </form>
  );
}

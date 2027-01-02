"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, ChevronDown, Clock3, Info, LockKeyhole, MapPin, Presentation, Sparkles, Star, Trophy } from "lucide-react";
import { CountUp } from "@/components/ui/count-up";
import { gameMoney } from "@/lib/crm/dashboard-game";
import { bookingsNeeded, heroPercent, leftOf, LEVELS, levelGoal, levelsReached, pickView, shareOf, sideGoal, venueGoals, type Goal, type HeroScope, type HeroSide, type TargetHeroData } from "@/lib/crm/target-hero";
import { cn } from "@/lib/utils";
import { TargetPanel, type PanelKind } from "./target-panels";
import { TargetRace } from "./target-race";
import { amountOf, exactOf, Face, goalName, leftText, type HeroView } from "./target-words";

// ============================================================
// The month's target across the top of Overview (owner's Targets design,
// 2 Jan 2027): the company, one salesperson or one venue, with four levels on
// the way. The figures arrive counted (lib/crm/target-hero.server); this only
// draws them. The view a person last used is kept on their own device.
// ============================================================

const GOLD = "text-[#ffdf9b]";
const LILAC = "text-[#f0d9e6]";
const RING = "outline-none focus-visible:ring-2 focus-visible:ring-[#ffe3a1]";
const PICK = `inline-flex min-h-9 max-w-full items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-2.5 text-body font-semibold text-white transition-colors hover:bg-white/20 ${RING}`;
const ABOUT = `inline-flex min-h-9 items-center gap-1.5 rounded-md text-left text-body ${LILAC} transition-colors hover:text-[#ffdf9b] ${RING}`;

const KEY = "veloria.dashboard.target-view";
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function readSaved(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
/** Without storage (a private window) the choice still holds until the page is left. */
let unsaved: string | null = null;

function useSavedView() {
  const raw = React.useSyncExternalStore(subscribe, () => unsaved ?? readSaved(), () => null);
  const saved = React.useMemo(() => {
    try {
      const v: unknown = raw ? JSON.parse(raw) : null;
      return v && typeof v === "object" ? (v as { scope?: unknown; person?: unknown; venue?: unknown }) : null;
    } catch {
      return null;
    }
  }, [raw]);
  const save = (next: { scope: HeroScope; person?: string; venue?: string }) => {
    unsaved = JSON.stringify({ ...saved, ...next });
    try {
      window.localStorage.setItem(KEY, unsaved);
      unsaved = null;
    } catch {
      // kept in `unsaved`
    }
    listeners.forEach((fn) => fn());
  };
  return { saved, save };
}

export function TargetHero({ data, chase, onRace, className }: { data: TargetHeroData; /** The viewer's next step in the race. */ chase: string | null; /** Opens the sales race on the Team tab. */ onRace?: () => void; className?: string }) {
  const { saved, save } = useSavedView();
  const { scope, person, venue } = pickView(data, saved);
  const [panel, setPanel] = React.useState<PanelKind | null>(null);
  const [race, setRace] = React.useState(false);

  const side = scope === "venue" ? null : scope === "person" ? person : data.company;
  const sideGoals = side ? [sideGoal(side)].filter((g) => g.target > 0) : [];
  const view: HeroView = {
    scope,
    id: scope === "person" ? (person?.id ?? null) : scope === "venue" ? (venue?.id ?? null) : null,
    name: scope === "person" ? (person?.name ?? "") : scope === "venue" ? (venue?.name ?? "") : "Veloria Grand",
    goals: scope === "venue" ? (venue ? venueGoals(venue) : []) : sideGoals,
    side,
    person: scope === "person" ? person : null,
    venue: scope === "venue" ? venue : null,
  };
  const { goals } = view;
  const main = goals[0] ?? null;
  const margin = side ? sideGoal(side).kind === "margin" : false;
  const title = scope === "venue" ? "Venue targets" : margin ? "VG margin target" : "Sales target";
  const mine = !data.manager && data.people.length > 0;
  const scopes: [HeroScope, string][] = [
    ["company", "Company"],
    ...(data.people.length > 0 ? ([["person", mine ? "My target" : "Sales rep"]] as [HeroScope, string][]) : []),
    ...(data.venues.length > 0 ? ([["venue", "Venue CRM"]] as [HeroScope, string][]) : []),
  ];
  const choose = (next: { scope: HeroScope; person?: string; venue?: string }) => {
    save(next);
    setPanel(null);
  };

  const details = () => setPanel("details");
  // What is left, and what that is a day.
  const money = goals.find((g) => g.kind !== "deals") ?? null;
  const deals = goals.find((g) => g.kind === "deals") ?? null;
  const more = main && side ? bookingsNeeded(main, side) : null;
  const facts: [string, string][] = [
    ...(deals ? ([["Deals left", String(leftOf(deals))]] as [string, string][]) : []),
    ...(money ? ([[scope === "venue" ? "Revenue left" : "Still to go", gameMoney(leftOf(money))], ["Needed daily", gameMoney(Math.ceil(leftOf(money) / data.daysLeft))]] as [string, string][]) : []),
    ...(more !== null ? ([["Est. bookings", String(more)]] as [string, string][]) : []),
  ];

  return (
    <section id="mission" aria-label={`${title}, ${data.month}`} className={cn("@container/hero relative isolate flex min-w-0 scroll-mt-24 flex-col overflow-hidden rounded-[22px] bg-[#4a0d2c] px-4 pb-4 pt-4 text-white shadow-premium sm:px-8 sm:pb-5 sm:pt-6", className)}>
      <div aria-hidden className="absolute inset-0 -z-10 bg-[url(/dashboard/target-palace.webp)] bg-cover bg-[position:82%_0%] @min-[660px]/hero:bg-[position:100%_30%]" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,#3f0a27_6%,#3f0a27b3_34%,#430c2a80_62%,#430c2a59_100%)] @min-[660px]/hero:bg-[linear-gradient(90deg,#440b29_0%,#480d2cf2_30%,#4d1031a6_48%,#4d103114_72%,transparent_100%),linear-gradient(0deg,#3a0825f2_0%,#3a0825b3_20%,transparent_46%)]" />

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 max-sm:flex-col-reverse max-sm:items-stretch">
        <div className="flex min-w-0 items-center justify-between gap-3 sm:justify-start sm:gap-4">
          <h2 className={`flex min-w-0 items-center gap-2.5 text-detail font-bold uppercase tracking-[0.11em] max-sm:text-[11.5px] max-sm:tracking-[0.03em] ${GOLD}`}>
            <Trophy className="size-[18px] shrink-0 max-sm:hidden" aria-hidden />
            <span className="min-w-0">
              {title}
              <span aria-hidden className="mx-1.5 opacity-70">·</span>
              <span className="whitespace-nowrap">{data.month}</span>
            </span>
          </h2>
          <p className="numeric inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-detail font-medium">
            <Clock3 className="size-3.5" aria-hidden />
            {data.daysLeft === 1 ? "Last day" : `${data.daysLeft} days left`}
          </p>
        </div>
        {scopes.length > 1 && (
          <div role="group" aria-label="Target view" className="flex items-center gap-0.5 rounded-[13px] border border-white/25 bg-[#390923a8] p-1 backdrop-blur-md">
            {scopes.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={scope === key}
                onClick={() => choose({ scope: key })}
                className={`inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-[9px] px-2.5 sm:min-h-9 text-body transition-colors max-sm:flex-1 sm:px-4 ${RING} ${scope === key ? "bg-[#fff9ef] font-bold text-[#5a1830] shadow-sm" : "font-medium text-[#ffeff5] hover:bg-white/15"}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {scope === "venue" ? (
        <div className="mt-4 flex min-w-0 flex-col items-start gap-3">
          <div className="flex max-w-full flex-wrap items-center gap-x-4 gap-y-1">
            <button type="button" onClick={() => setPanel("pick")} aria-label={`${view.name}. Change venue`} className={PICK}>
              <MapPin className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{view.name}</span>
              <ChevronDown className="size-4 shrink-0" aria-hidden />
            </button>
            {venue?.crm && <span className={`text-body ${LILAC}`}>{venue.crm}</span>}
            <button type="button" onClick={details} className={ABOUT}>
              <Info className="size-4 shrink-0" aria-hidden />
              Target details
            </button>
          </div>
          {goals.length > 0 ? (
            <div className="grid w-full max-w-[540px] grid-cols-2 gap-x-6 sm:gap-x-11">
              {goals.map((g) => (
                <Pair key={g.kind} goal={g} onOpen={details} />
              ))}
            </div>
          ) : (
            venue && (
              <p className="numeric text-copy text-white/95">
                <b className="font-semibold">{venue.deals.achieved} {venue.deals.achieved === 1 ? "deal" : "deals"}</b> won, <b className="font-semibold">{gameMoney(venue.revenue.achieved)}</b> in venue revenue. No target is set for {data.month}.
              </p>
            )
          )}
        </div>
      ) : (
        <div className="mt-3.5 flex min-w-0 items-center gap-4 sm:mt-3 sm:gap-6">
          {main && <Dial goals={goals} onOpen={details} />}
          <div className="min-w-0">
            {main ? (
              <button type="button" onClick={details} aria-label={`${goalName(main)}: ${exactOf(main, main.achieved)} of ${exactOf(main, main.target)}`} className={`numeric group flex flex-wrap items-baseline gap-x-2.5 rounded-lg text-left ${RING}`}>
                <CountUp value={main.achieved} format={gameMoney} durationMs={1000} className="whitespace-nowrap text-[38px] font-bold leading-[1.06] tracking-[-0.055em] sm:text-[60px] 2xl:text-[68px]" />
                <span className="whitespace-nowrap text-[18px] tracking-[-0.03em] text-[#f7e7ef] group-hover:text-[#ffdf9b] sm:text-[26px]">of {gameMoney(main.target)}</span>
              </button>
            ) : (
              side && (
                <p className="numeric flex flex-wrap items-baseline gap-x-2.5">
                  <span className="text-[40px] font-bold leading-[1.06] tracking-[-0.055em] sm:text-[60px]">{gameMoney(side.sales.achieved)}</span>
                  <span className="text-copy text-[#f7e7ef]">sold. No target is set yet.</span>
                </p>
              )
            )}
            <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1">
              {scope === "person" && person && data.manager && (
                <button type="button" onClick={() => setPanel("pick")} aria-label={`${person.name}. Change salesperson`} className={PICK}>
                  <Face name={person.name} image={person.image} className="size-[22px]" />
                  <span className="truncate">{person.name}</span>
                  <ChevronDown className="size-4 shrink-0" aria-hidden />
                </button>
              )}
              {side && (
                <button type="button" onClick={details} className={`${ABOUT} numeric`}>
                  <span>{captionOf(side, margin)}</span>
                  <Info className="size-4 shrink-0" aria-hidden />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-7 gap-y-3.5">
        {facts.length > 0 && (
          <dl className="flex min-w-0 max-sm:w-full max-sm:justify-between">
            {facts.map(([label, value]) => (
              <div key={label} className="flex flex-col border-l border-white/25 px-3.5 first:border-0 first:pl-0 last:pr-0 sm:px-7">
                <dt className={`whitespace-nowrap text-detail sm:text-body ${LILAC}`}>{label}</dt>
                <dd className="numeric whitespace-nowrap text-[19px] font-bold leading-snug tracking-[-0.03em] sm:text-[22px]">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex flex-auto items-center justify-between gap-2.5">
          {goals.length === 0 && (scope === "venue" ? data.mayEditVenues : data.mayEdit) ? (
            scope === "venue" ? (
              <Link href="/settings/venue-crm" className={GOLD_BUTTON}>
                Set venue targets
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            ) : (
              <button type="button" onClick={() => setPanel("edit")} className={GOLD_BUTTON}>
                Set margin targets
                <ArrowRight className="size-4" aria-hidden />
              </button>
            )
          ) : (
            <button type="button" onClick={() => setPanel("plan")} className={GOLD_BUTTON}>
              View plan
              <ArrowRight className="size-4" aria-hidden />
            </button>
          )}
          <button type="button" onClick={() => setRace(true)} className={`inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/35 bg-[#29071da3] px-4 text-body font-semibold backdrop-blur-md transition-colors hover:bg-white/15 max-sm:flex-1 ${RING}`}>
            <Presentation className="size-4" aria-hidden />
            Race view
            <ArrowUpRight className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      {goals.length > 0 && <Rail goals={goals} venue={scope === "venue"} onOpen={details} />}
      {chase && mine && scope === "person" && !margin && <p className={`mt-2 text-body font-medium ${GOLD}`}>{chase}</p>}

      <TargetPanel kind={panel} onKind={setPanel} view={view} data={data} onChoose={choose} />
      <TargetRace open={race} onOpenChange={setRace} view={view} data={data} onChoose={choose} onSalesRace={onRace} />
    </section>
  );
}

const GOLD_BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[linear-gradient(110deg,#ffe4a5,#ffd17a)] px-4 text-body font-bold text-[#421627] shadow-sm transition-[filter] hover:brightness-105 max-sm:flex-1 ${RING}`;

/** What the big figure is, and how much of it is known. */
function captionOf(side: HeroSide, margin: boolean): string {
  const known = side.closed === 0 ? "nothing closed yet" : `${side.costed} of ${side.closed} ${side.closed === 1 ? "booking" : "bookings"} costed`;
  if (margin) return `Margin before GST · ${known}`;
  if (side.costed === 0) return `Sold, without GST${side.closed > 0 ? ` · ${side.closed} ${side.closed === 1 ? "booking" : "bookings"}` : ""}`;
  return `Sold, without GST · margin ${gameMoney(side.margin.achieved)} on ${known}`;
}

function Dial({ goals, onOpen }: { goals: readonly Goal[]; onOpen: () => void }) {
  const share = shareOf(goals);
  const pct = heroPercent(share);
  return (
    <button type="button" onClick={onOpen} aria-label={`${pct}% of target. Target details`} className={`relative size-[86px] shrink-0 rounded-full sm:size-[112px] ${RING}`}>
      <svg viewBox="0 0 100 100" fill="none" aria-hidden className="size-full drop-shadow-[0_0_6px_#ffbe4e38]">
        <defs>
          <linearGradient id="target-gold" x1="0" x2="1" y1="1" y2="0">
            <stop stopColor="#e69e45" />
            <stop offset=".64" stopColor="#ffe69f" />
            <stop offset="1" stopColor="#ffe394" />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r="46" stroke="#ffe2ab" strokeOpacity=".19" strokeWidth="6.4" />
        {share > 0 && <circle cx="50" cy="50" r="46" stroke="url(#target-gold)" strokeWidth="6.4" pathLength={100} strokeDasharray={`${Math.min(100, share * 100)} 100`} strokeLinecap="round" transform="rotate(-90 50 50)" />}
      </svg>
      <span aria-hidden className="numeric absolute inset-0 flex flex-col items-center justify-center">
        <b className="text-[22px] font-bold leading-tight tracking-[-0.05em] sm:text-[28px]">{pct}%</b>
        <span className={`text-[11px] leading-tight ${GOLD}`}>of target</span>
      </span>
    </button>
  );
}

/** One of a venue's two goals. */
function Pair({ goal, onOpen }: { goal: Goal; onOpen: () => void }) {
  const share = shareOf([goal]);
  return (
    <div className="min-w-0">
      <p className="flex items-center justify-between gap-2 text-body font-semibold text-[#fae9f1]">
        {goalName(goal)}
        <b className={`numeric ${GOLD}`}>{heroPercent(share)}%</b>
      </p>
      <button type="button" onClick={onOpen} aria-label={`${goalName(goal)}: ${exactOf(goal, goal.achieved)} of ${exactOf(goal, goal.target)}`} className={`numeric mt-0.5 flex flex-wrap items-baseline gap-x-2 rounded-lg text-left ${RING}`}>
        <span className="whitespace-nowrap text-[30px] font-bold leading-tight tracking-[-0.05em] sm:text-[42px]">{amountOf(goal, goal.achieved)}</span>
        <span className="whitespace-nowrap text-copy text-[#f7e7ef] sm:text-[18px]">of {amountOf(goal, goal.target)}</span>
      </button>
      <span aria-hidden className="mt-2 block h-[5px] overflow-hidden rounded-full bg-white/20">
        <span className="block h-full rounded-full bg-[linear-gradient(90deg,#df8b39,#ffd979)]" style={{ width: `${Math.min(100, share * 100)}%` }} />
      </span>
    </div>
  );
}

/** The four levels on a line; the line is as full as the goal furthest behind. */
function Rail({ goals, venue, onOpen }: { goals: readonly Goal[]; venue: boolean; onOpen: () => void }) {
  const reached = levelsReached(goals);
  const next = Math.min(4, reached + 1);
  const fill = Math.min(100, shareOf(goals) * 100);
  const note = reached === 4 ? "Target achieved" : `${leftText(goals, next)} to ${next === 4 ? "target" : `Level ${next}`}`;
  const main = goals[0]!;
  return (
    <div className="mt-5 sm:mt-7">
      <p className="mb-4 flex items-center justify-between gap-3 text-body @min-[660px]/hero:hidden">
        <span className={`flex items-center gap-1.5 font-bold ${GOLD}`}>
          <Sparkles className="size-4" aria-hidden />
          Level {reached} of 4
        </span>
        <span className={`numeric ${LILAC}`}>{note}</span>
      </p>
      <div className="relative mr-4 h-[54px] @min-[660px]/hero:mr-7 @min-[660px]/hero:h-[62px]">
        <div className="absolute inset-x-0 top-3 h-[7px] rounded-full bg-white/20" aria-hidden>
          <span className="absolute inset-y-0 left-0 rounded-full bg-[linear-gradient(90deg,#df8e43,#ffd977_55%,#fff1b5)] shadow-[0_0_12px_#ffca693b] transition-[width] duration-1000 ease-out" style={{ width: `${fill}%` }}>
            {fill > 0 && <span className="absolute right-0 top-1/2 size-3 -translate-y-1/2 translate-x-1/2 rounded-full bg-[#fff5ca] shadow-[0_0_0_4px_#ffe38745,0_0_15px_#ffc040]" />}
          </span>
        </div>
        {LEVELS.map((l) => {
          const done = l <= reached;
          const Icon = l === 4 ? Trophy : done ? Star : LockKeyhole;
          const label = l === 4 ? "Target" : `Level ${l}`;
          const needs = goals.map((g) => exactOf(g, levelGoal(g, l))).join(" and ");
          return (
            <button key={l} type="button" onClick={onOpen} title={`${label}: ${needs}`} aria-label={`${label}: ${needs}${done ? ", reached" : ""}`} className={`group absolute top-0 flex min-h-11 min-w-11 -translate-x-1/2 flex-col items-center gap-1.5 rounded-lg ${RING}`} style={{ left: `${l * 25}%` }}>
              <span className={`flex size-8 items-center justify-center rounded-full border-[1.5px] ${done ? "border-[#ffe3a9] bg-[linear-gradient(155deg,#fff6c8,#ffc364)] text-[#793f19] shadow-[0_0_0_4px_#ffc25e35]" : l === 4 ? "border-[#ecc980] bg-[#512339] text-[#ffe2a9]" : "border-white/45 bg-[#512339] text-[#fff1e2]"}`}>
                <Icon className="size-3.5" fill={done && l !== 4 ? "currentColor" : "none"} aria-hidden />
              </span>
              <span className={`numeric whitespace-nowrap text-detail ${done ? GOLD : LILAC}`}>
                <span className="@max-[659px]/hero:hidden">{label} </span>
                <b className="font-semibold">{venue ? `${l * 25}%` : gameMoney(levelGoal(main, l))}</b>
              </span>
            </button>
          );
        })}
        <button type="button" onClick={onOpen} className={`absolute left-0 top-7 hidden max-w-[20%] flex-col items-start rounded-md text-left text-body @min-[660px]/hero:flex ${RING}`}>
          <span className={`flex items-center gap-1.5 whitespace-nowrap font-bold ${GOLD}`}>
            <Sparkles className="size-4" aria-hidden />
            Level {reached} of 4
          </span>
          <span className={`numeric text-detail ${LILAC}`}>{note}</span>
        </button>
      </div>
    </div>
  );
}

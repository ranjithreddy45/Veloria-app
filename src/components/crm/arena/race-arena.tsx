import Link from "next/link";
import { ChevronsUp, Crown, Flag, Flame, Sparkles, Trophy } from "lucide-react";

import { Panel } from "@/app/(dashboard)/sales/dashboard/_components/panel";
import { achievedHref, closingStreak, gameMoney, podiumOf, streakText, weeklyRowOf } from "@/lib/crm/dashboard-game";
import { firstName } from "@/lib/crm/sales-dashboard";
import type { SalesGame } from "@/lib/crm/sales-game.server";
import type { Racer } from "@/lib/crm/sales-race";
import type { TargetBoard } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import type { WeeklyClosures } from "@/lib/crm/weekly-closures";
import { cn, formatINR } from "@/lib/utils";

// ============================================================
// The month's race: a podium for the first three, then one lane a person.
// Ranked as before, by share of each person's OWN target (lib/crm/sales-race),
// so a ₹10 L and a ₹20 L target compete fairly. A lane keeps its colour all
// month (by name, not by rank). Badges are read off figures already on the
// page: target done, weeks in a row with a closure, the gap to the next place.
// Every lane opens that person's bookings.
// ============================================================

/** A person's colour: avatar, bar and the runner's ring. Gold is kept for a finished target. */
const LANES = [
  { chip: "bg-indigo-500 text-white", bar: "bg-[linear-gradient(90deg,#4f46e5,#a5b4fc)]", edge: "border-indigo-500" },
  { chip: "bg-emerald-600 text-white", bar: "bg-[linear-gradient(90deg,#059669,#6ee7b7)]", edge: "border-emerald-600" },
  { chip: "bg-pink-500 text-white", bar: "bg-[linear-gradient(90deg,#db2777,#f9a8d4)]", edge: "border-pink-500" },
  { chip: "bg-cyan-600 text-white", bar: "bg-[linear-gradient(90deg,#0891b2,#67e8f9)]", edge: "border-cyan-600" },
  { chip: "bg-amber-600 text-white", bar: "bg-[linear-gradient(90deg,#d97706,#fcd34d)]", edge: "border-amber-600" },
  { chip: "bg-blue-500 text-white", bar: "bg-[linear-gradient(90deg,#2563eb,#93c5fd)]", edge: "border-blue-500" },
  { chip: "bg-teal-600 text-white", bar: "bg-[linear-gradient(90deg,#0d9488,#5eead4)]", edge: "border-teal-600" },
  { chip: "bg-rose-500 text-white", bar: "bg-[linear-gradient(90deg,#e11d48,#fda4af)]", edge: "border-rose-500" },
] as const;
type Lane = (typeof LANES)[number];
const GOLD_BAR = "bg-[linear-gradient(90deg,oklch(0.66_0.14_78),oklch(0.86_0.14_88))]";

const MEDAL: Record<number, string> = {
  1: "bg-gold-bright text-gold-foreground",
  2: "bg-slate-300 text-slate-900",
  3: "bg-orange-300 text-orange-950",
};

/** The three steps, drawn second, first, third. */
const STEPS = [
  { slot: 1, height: "h-16 sm:h-20", block: "bg-[linear-gradient(180deg,#e2e8f0,#94a3b8)] text-slate-900", avatar: "size-12 sm:size-14", ring: "ring-slate-300" },
  { slot: 0, height: "h-24 sm:h-28", block: "bg-[linear-gradient(180deg,oklch(0.88_0.14_90),oklch(0.68_0.14_78))] text-gold-foreground", avatar: "size-14 sm:size-16", ring: "ring-gold-bright" },
  { slot: 2, height: "h-11 sm:h-14", block: "bg-[linear-gradient(180deg,#fdba74,#c2410c)] text-orange-950", avatar: "size-12 sm:size-14", ring: "ring-orange-300" },
] as const;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function RaceArena({ game, board, weekly }: { game: SalesGame; board: TargetBoard | null; weekly: WeeklyClosures | null }) {
  const { racers, viewerId } = game;
  // By name, so a lane's colour does not change when the order does.
  const byName = [...racers].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const laneOf = (id: string): Lane => LANES[Math.max(0, byName.findIndex((r) => r.id === id)) % LANES.length]!;
  // A lead manager has everyone's plan; a salesperson only their own.
  const planOf = (id: string): TargetPlan | null => board?.people.find((p) => p.id === id)?.plan ?? (board && !board.team && id === viewerId ? board.plan : null);
  const podium = podiumOf(racers);

  return (
    <Panel icon={Trophy} hue="gold" title={`${game.month} race`} note="Ranked by share of each person's own target" id="race">
      {/* The podium */}
      <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-[radial-gradient(520px_220px_at_50%_-10%,oklch(0.8_0.15_86/16%),transparent_70%)] px-3 pt-5 sm:px-6">
        <ol className="mx-auto flex max-w-xl items-end justify-center gap-2 sm:gap-4" aria-label="Podium">
          {STEPS.map((step) => {
            const r = podium[step.slot];
            return (
              <li key={step.slot} className="flex min-w-0 flex-1 flex-col items-center text-center">
                {r ? (
                  <Link href={achievedHref(r.id)} className="group flex w-full min-w-0 flex-col items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label={`Place ${r.place}: ${r.name}, ${r.pct}% of target`}>
                    <Crown className={cn("mb-1 size-6 text-gold-bright drop-shadow-[0_2px_6px_oklch(0.8_0.15_86/60%)]", step.slot !== 0 && "invisible")} fill="currentColor" aria-hidden />
                    <span className={cn("flex items-center justify-center rounded-full text-body font-bold tracking-wide ring-[3px] ring-offset-2 ring-offset-card transition-transform group-hover:-translate-y-0.5", step.avatar, step.ring, laneOf(r.id).chip)} aria-hidden>
                      {initials(r.name)}
                    </span>
                    <span className="mt-2 block w-full truncate text-body font-bold text-foreground">
                      {firstName(r.name)}
                      {r.id === viewerId && <span className="ml-1 text-meta font-semibold text-primary">You</span>}
                    </span>
                    <span className="numeric text-lede font-bold leading-tight text-foreground">{r.pct}%</span>
                    <span className="numeric block w-full truncate text-meta text-muted-foreground" title={`${formatINR(Math.round(r.achieved))} of ${formatINR(r.target)}`}>
                      {gameMoney(r.achieved)} of {gameMoney(r.target)}
                    </span>
                  </Link>
                ) : (
                  <div className="flex w-full flex-col items-center">
                    <span className="mb-1 size-6" aria-hidden />
                    <span className={cn("flex items-center justify-center rounded-full border-2 border-dashed border-border text-lede font-bold text-muted-foreground/60", step.avatar)} aria-hidden>
                      ?
                    </span>
                    <span className="mt-2 block text-body font-bold text-muted-foreground">Open</span>
                    <span className="block text-meta leading-tight text-muted-foreground">The next advance takes it</span>
                  </div>
                )}
                <span className={cn("mt-2 flex w-full max-w-44 items-start justify-center rounded-t-xl pt-1.5 text-[26px] font-black leading-none shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]", step.height, step.block, !r && "opacity-45")} aria-hidden>
                  {r?.place ?? step.slot + 1}
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* The lanes */}
      <ol className="flex flex-col gap-1" aria-label="Everyone in the race">
        {racers.map((r) => (
          <li key={r.id}>
            <LaneRow r={r} lane={laneOf(r.id)} me={r.id === viewerId} plan={planOf(r.id)} streak={streakText(closingStreak(weeklyRowOf(weekly, r)?.counts ?? []))} />
          </li>
        ))}
      </ol>

      <p className="border-t border-border pt-3 text-detail text-muted-foreground">
        Whole team:{" "}
        <Link href={achievedHref("team")} className="font-semibold text-foreground hover:underline">
          {formatINR(Math.round(game.team.achieved))}
        </Link>{" "}
        of {formatINR(game.team.target)}. A booking counts once, in the month its lead first pays an advance. GST is not counted.{" "}
        {board && board.others > 0 && `${gameMoney(board.others)} of the total came from bookings of people without a target. `}
        {board?.typed && "Some amounts start from a figure entered by hand; every booking closed after that is added. "}
        {board?.team && (
          <Link href="/leads?scope=all&by=person" className="font-medium text-primary hover:underline">
            Change targets on the Leads page
          </Link>
        )}
      </p>
    </Panel>
  );
}

function LaneRow({ r, lane, me, plan, streak }: { r: Racer; lane: Lane; me: boolean; plan: TargetPlan | null; streak: string | null }) {
  const done = r.pct >= 100;
  const at = Math.min(100, Math.max(0, r.pct));
  const tick = plan && plan.toGo > 0 && plan.expectedPct > 0 ? Math.min(100, plan.expectedPct) : null;
  return (
    <Link
      href={achievedHref(r.id)}
      className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 rounded-2xl px-2 py-2.5 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-primary/60 sm:gap-x-4", me && "bg-primary/6 ring-1 ring-inset ring-primary/15")}
      aria-label={`${r.place ? `Place ${r.place}` : "Not placed yet"}: ${r.name}, ${r.pct}% of target. Open their bookings`}
    >
      <span className="relative mt-0.5 block size-11 shrink-0">
        <span className={cn("flex size-11 items-center justify-center rounded-full text-detail font-bold tracking-wide", lane.chip)} aria-hidden>
          {initials(r.name)}
        </span>
        <span className={cn("absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full text-[11px] font-bold tabular-nums ring-2 ring-card", (r.place && MEDAL[r.place]) || "bg-muted text-muted-foreground")} aria-hidden>
          {r.place ?? "–"}
        </span>
      </span>

      <span className="block min-w-0">
        <span className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-copy font-bold text-foreground">{r.name}</span>
            {me && <span className="shrink-0 rounded-md bg-primary px-1.5 py-px text-meta font-semibold text-primary-foreground">You</span>}
          </span>
          <span className="shrink-0 whitespace-nowrap" title={`${formatINR(Math.round(r.achieved))} of ${formatINR(r.target)}`}>
            <span className="numeric text-lede font-bold tabular-nums text-foreground">{gameMoney(r.achieved)}</span>
            <span className="numeric ml-1.5 text-detail tabular-nums text-muted-foreground">of {gameMoney(r.target)}</span>
            <span className={cn("numeric ml-2 text-detail font-bold tabular-nums", done ? "text-gold" : "text-foreground")}>{r.pct}%</span>
          </span>
        </span>

        {/* The track: the bar, the runner at its head, the finish on the right. */}
        <span className="mt-1.5 flex items-center gap-2">
          <span className="relative block h-3.5 min-w-0 flex-1 rounded-full bg-foreground/8">
            <span className={cn("absolute inset-y-0 left-0 origin-left rounded-full animate-[race-grow_1.1s_cubic-bezier(0.22,1,0.36,1)_both]", done ? GOLD_BAR : lane.bar)} style={{ width: `${at}%` }} />
            {tick !== null && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground/55" style={{ left: `${tick}%` }} title="Where an even month would be today" />}
            {at > 0 && !done && (
              <span
                className={cn("absolute top-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] bg-white shadow-sm animate-[race-run_1.1s_cubic-bezier(0.22,1,0.36,1)_both]", lane.edge)}
                style={{ left: `${Math.min(98, Math.max(2, at))}%` }}
                aria-hidden
              />
            )}
          </span>
          {done ? <Trophy className="size-4 shrink-0 text-gold" fill="currentColor" aria-hidden /> : <Flag className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />}
        </span>

        <span className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            {done && (
              <Badge className="bg-gold/15 text-amber-800 dark:text-gold-bright">
                <Trophy className="size-3" aria-hidden />
                {r.pct > 100 ? `Target done, ${r.pct - 100}% over` : "Target done"}
              </Badge>
            )}
            {streak && (
              <Badge className="bg-orange-500/12 text-orange-700 dark:text-orange-300">
                <Flame className="size-3" aria-hidden />
                {streak}
              </Badge>
            )}
            {r.toPass && r.place !== null && (
              <Badge className="bg-foreground/6 text-foreground/80">
                <ChevronsUp className="size-3" aria-hidden />
                {gameMoney(r.toPass.amount)} to pass {firstName(r.toPass.name)}
              </Badge>
            )}
            {r.place === null && <span className="text-detail text-muted-foreground">{me ? "Your first advance puts you on the board." : "The first advance puts them on the board."}</span>}
            {plan && plan.toGo > 0 && r.place !== null && (
              <span className="numeric text-detail text-muted-foreground">
                {plan.unit === "value" ? gameMoney(plan.toGo) : Math.ceil(plan.toGo)} to go · {plan.unit === "value" ? gameMoney(plan.perDay) : Math.ceil(plan.perDay)} a day
              </span>
            )}
          </span>
          <span className="numeric flex shrink-0 items-center gap-1 text-meta tabular-nums text-muted-foreground">
            <Sparkles className="size-3" aria-hidden />
            {r.points.toLocaleString("en-IN")} points
          </span>
        </span>
      </span>
    </Link>
  );
}

function Badge({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-meta font-semibold", className)}>{children}</span>;
}

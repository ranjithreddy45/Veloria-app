import Link from "next/link";
import { ChevronsUp, Flag, Flame, Sparkles, Trophy } from "lucide-react";

import { Panel } from "@/app/(dashboard)/sales/dashboard/_components/panel";
import { GOLD_BAR, initials, lanePicker, MEDAL, Podium, type Lane } from "@/components/crm/arena/podium";
import { achievedHref, closingStreak, gameMoney, podiumOf, streakText, weeklyRowOf } from "@/lib/crm/dashboard-game";
import { firstName } from "@/lib/crm/sales-dashboard";
import type { SalesGame } from "@/lib/crm/sales-game.server";
import type { Racer } from "@/lib/crm/sales-race";
import type { TargetBoard } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import type { WeeklyClosures } from "@/lib/crm/weekly-closures";
import { cn, formatINR } from "@/lib/utils";

/**
 * A link inside a sentence, on a touch screen: 12px of padding above and below
 * makes it about 40px tall to a thumb. On an inline element that padding takes
 * no room, so the sentence does not move. (The app-wide 32px rule skips links
 * inside a paragraph on purpose.)
 */
export const PROSE_TAP = "pointer-coarse:py-3";

// ============================================================
// The month's race: a podium for the first three, then one lane a person.
// Ranked as before, by share of each person's OWN target (lib/crm/sales-race),
// so a ₹10 L and a ₹20 L target compete fairly. A lane keeps its colour all
// month (by name, not by rank). Badges are read off figures already on the
// page: target done, weeks in a row with a closure, the gap to the next place.
// Every lane opens that person's bookings.
// ============================================================

export function RaceArena({ game, board, weekly, split }: { game: SalesGame; board: TargetBoard | null; weekly: WeeklyClosures | null; /** Podium beside the lanes on a wide screen (a full-width panel). */ split?: boolean }) {
  const { racers, viewerId } = game;
  const laneOf = lanePicker(racers);
  // A lead manager has everyone's plan; a salesperson only their own.
  const planOf = (id: string): TargetPlan | null => board?.people.find((p) => p.id === id)?.plan ?? (board && !board.team && id === viewerId ? board.plan : null);
  const podium = podiumOf(racers);

  return (
    <Panel icon={Trophy} hue="gold" title={`${game.month} race`} note="Ranked by share of each person's own target" id="race">
      <div className={split ? "grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:items-center xl:gap-6" : "flex flex-col gap-4"}>
        <Podium steps={podium} viewerId={viewerId} laneOf={laneOf} hrefOf={achievedHref} amount={(r) => `${gameMoney(r.achieved)} of ${gameMoney(r.target)}`} exact={(r) => `${formatINR(Math.round(r.achieved))} of ${formatINR(r.target)}`} />

        {/* The lanes */}
        <ol className="flex flex-col gap-1" aria-label="Everyone in the race">
          {racers.map((r) => (
            <li key={r.id}>
              <LaneRow r={r} lane={laneOf(r.id)} me={r.id === viewerId} plan={planOf(r.id)} streak={streakText(closingStreak(weeklyRowOf(weekly, r)?.counts ?? []))} />
            </li>
          ))}
        </ol>
      </div>

      <p className="border-t border-border pt-3 text-detail text-muted-foreground">
        Whole team:{" "}
        <Link href={achievedHref("team")} className={`font-semibold text-foreground hover:underline ${PROSE_TAP}`}>
          {formatINR(Math.round(game.team.achieved))}
        </Link>{" "}
        of {formatINR(game.team.target)}. A booking counts once, in the month its lead first pays an advance. GST is not counted.{" "}
        {board && board.others > 0 && `${gameMoney(board.others)} of the total came from bookings of people without a target. `}
        {board?.typed && "Some amounts start from a figure entered by hand; every booking closed after that is added. "}
        {/* On a touch screen the link takes its own line: wrapped over two lines,
            its enlarged tap area would reach the amount link above. */}
        {board?.team && (
          <Link href="/leads?scope=all&by=person" className={`font-medium text-primary hover:underline pointer-coarse:block pointer-coarse:w-fit ${PROSE_TAP}`}>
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

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarCheck, Flame, Gem, Trophy, type LucideIcon } from "lucide-react";
import { getLeaderboard } from "@/actions/velos.actions";
import { RaceArena } from "@/components/crm/arena/race-arena";
import { HEADER_BUTTON, SprintHeader } from "@/components/crm/sprint/sprint-header";
import { closingStreak, weeklyRowOf } from "@/lib/crm/dashboard-game";
import { firstName } from "@/lib/crm/sales-dashboard";
import { loadSalesGame } from "@/lib/crm/sales-game.server";
import { requireSprint } from "@/lib/crm/sales-sprint.server";
import { contestOf, type Contest } from "@/lib/crm/sprint-extras";
import { loadWeeklyClosures } from "@/lib/crm/weekly-closures.server";

// ============================================================
// Competitions (owner's design, 30 Dec 2026): the month's race and four
// standings, all read off figures the app already counts: the race (share of
// each person's own target), closures by week, and the Velos ledger.
// Everyone in the race is in automatically. No prize is attached to any of them; the
// page only shows who leads.
// ============================================================

export const metadata: Metadata = { title: "Competitions" };
export const dynamic = "force-dynamic";

const LOOK: Record<string, { icon: LucideIcon; hue: string }> = {
  revenue: { icon: Trophy, hue: "bg-amber-500" },
  week: { icon: CalendarCheck, hue: "bg-sky-600" },
  streak: { icon: Flame, hue: "bg-orange-500" },
  rising: { icon: Gem, hue: "bg-violet-600" },
};

export default async function CompetitionsPage() {
  const { user } = await requireSprint();
  const now = new Date();
  const [game, weekly, board] = await Promise.all([loadSalesGame(user.id, now).catch(() => null), loadWeeklyClosures(now).catch(() => null), getLeaderboard().catch(() => ({ rows: [] }))]);

  const racers = game?.racers ?? [];
  // The Velos board covers the whole company. These standings are the sales team's, so Rising Star keeps only the people in the month's race.
  const inRace = new Set(racers.map((r) => r.id));
  // The weekly table merges two logins of one name into a row: find the viewer's row by id, else by name.
  const myRow = weeklyRowOf(weekly, { id: user.id, name: user.name })?.id ?? user.id;
  const weekRows = (weekly?.rows ?? []).filter((r) => r.id !== "nobody" && !r.left);
  const n = (v: number, one: string) => `${v.toLocaleString("en-IN")} ${v === 1 ? one : `${one}s`}`;

  const contests: Contest[] = [
    contestOf({ key: "revenue", title: "Revenue Champion", period: "Monthly", rule: "Share of your own target reached" }, racers.map((r) => ({ id: r.id, name: r.name, value: r.pct })), user.id, (v) => `${v}%`),
    contestOf({ key: "week", title: "Week’s Top Closer", period: "Weekly", rule: "Bookings closed this week" }, weekRows.map((r) => ({ id: r.id, name: r.name, value: r.counts[0] ?? 0 })), myRow, (v) => n(v, "booking")),
    contestOf({ key: "streak", title: "Consistency Champion", period: "Ongoing", rule: "Weeks in a row with a booking" }, weekRows.map((r) => ({ id: r.id, name: r.name, value: closingStreak(r.counts).weeks })), myRow, (v) => n(v, "week")),
    contestOf({ key: "rising", title: "Rising Star", period: "Monthly", rule: "Sales team’s Velos gained over last month" }, board.rows.filter((r) => inRace.has(r.userId)).map((r) => ({ id: r.userId, name: r.name, value: r.delta })), user.id, (v) => `+${v.toLocaleString("en-IN")} V`),
  ];
  const leader = racers.find((r) => r.place === 1) ?? null;

  return (
    <div className="space-y-5 sm:space-y-6">
      <SprintHeader eyebrow={`${user.name || "You"} · Team standings`} title="Competitions.">
        <Link href="/sales/sprint/bests" className={HEADER_BUTTON}>
          Personal bests
        </Link>
      </SprintHeader>

      {game && racers.length > 0 ? (
        <>
          {leader && (
            <p className="text-copy text-muted-foreground">
              <span className="font-semibold text-foreground">{firstName(leader.name)}</span> leads the {game.month} race at <span className="numeric font-semibold text-foreground">{leader.pct}%</span> of target, with {game.daysLeft === 1 ? "one day" : `${game.daysLeft} days`} left.
            </p>
          )}
          <RaceArena game={game} board={null} weekly={weekly} split />
        </>
      ) : (
        <div className="rounded-[22px] border border-dashed border-border bg-card p-8 text-center">
          <p className="text-lede font-semibold text-foreground">No race this month yet</p>
          <p className="mx-auto mt-1.5 max-w-md text-body text-muted-foreground">The race starts once monthly targets are set for the sales team.</p>
        </div>
      )}

      <section aria-label="Ways to win">
        <h2 className="text-title font-semibold text-foreground">Four ways to lead</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {contests.map((c) => {
            const look = LOOK[c.key]!;
            const top = c.table.slice(0, 3);
            return (
              <article key={c.key} className="flex flex-col rounded-[22px] border border-border bg-card p-5 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <span className={`grid size-9 place-items-center rounded-xl text-white ${look.hue}`}>
                    <look.icon className="size-[18px]" aria-hidden />
                  </span>
                  <span className="rounded-full bg-muted px-2.5 py-1 text-detail font-semibold text-muted-foreground">{c.period}</span>
                </div>
                <h3 className="mt-3 text-copy font-semibold text-foreground">{c.title}</h3>
                <p className="mt-0.5 text-detail text-muted-foreground">{c.rule}</p>
                {top.length === 0 ? (
                  <p className="mt-4 text-body text-muted-foreground">Nobody is on the board yet. The first one in leads.</p>
                ) : (
                  <ol className="mt-4 space-y-1.5">
                    {top.map((r) => (
                      <li key={r.id} className={`flex items-baseline justify-between gap-3 text-body ${r.id === (c.key === "week" || c.key === "streak" ? myRow : user.id) ? "font-semibold text-primary" : "text-foreground"}`}>
                        <span className="min-w-0 truncate">
                          <span className="numeric mr-2 text-muted-foreground">{r.place}</span>
                          {firstName(r.name)}
                        </span>
                        <span className="numeric shrink-0 font-semibold">{r.text}</span>
                      </li>
                    ))}
                  </ol>
                )}
                <p className="mt-auto border-t border-border pt-3 text-detail text-muted-foreground">
                  {c.you ? (
                    <>
                      You: <span className="font-semibold text-foreground">#{c.you.place}</span> · {c.you.text}
                    </>
                  ) : (
                    "You: not on the board yet"
                  )}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-4 text-detail text-muted-foreground">
        <span>Everyone in the month’s race qualifies automatically. Ties share a place. These show who leads; no prize is attached to them.</span>
        <Link href="/performance/leaderboard" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60">
          Full leaderboard
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </p>
    </div>
  );
}

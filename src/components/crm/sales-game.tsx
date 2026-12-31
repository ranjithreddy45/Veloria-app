import Link from "next/link";
import { CalendarClock, Check, Phone, Trophy } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { SalesGame as Game } from "@/lib/crm/sales-game.server";
import type { Racer } from "@/lib/crm/sales-race";
import { cn, formatINR } from "@/lib/utils";

const MEDAL: Record<number, string> = {
  1: "bg-amber-100 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200",
  2: "bg-slate-200 text-slate-800 dark:bg-slate-400/20 dark:text-slate-200",
  3: "bg-orange-100 text-orange-900 dark:bg-orange-400/20 dark:text-orange-200",
};

/** The month's race and the viewer's own five leads to close. */
export function SalesGame({ game }: { game: Game }) {
  const race = game.racers.length > 0;
  return (
    <div className={cn("grid grid-cols-1 gap-5", race && game.close && "lg:grid-cols-2")}>
      {race && <Race game={game} />}
      {game.close && <CloseToday close={game.close} />}
    </div>
  );
}

function Race({ game }: { game: Game }) {
  const me = game.racers.find((r) => r.id === game.viewerId);
  return (
    <section aria-label={`${game.month} race`} className="min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
          <Trophy className="size-4.5 text-amber-600 dark:text-amber-300" aria-hidden />
          {game.month} race
        </h2>
        <p className="text-detail text-muted-foreground">{game.daysLeft === 1 ? "Last day" : `${game.daysLeft} days left`}</p>
      </div>
      {me && <p className="mt-2 rounded-xl bg-primary/[0.06] px-3 py-2 text-detail font-medium text-foreground">{chase(me, game.racers.length)}</p>}

      <ol className="mt-3 space-y-1">
        {game.racers.map((r) => (
          <li key={r.id}>
          {/* The bookings behind this person's figure: leads sold this month, each once. */}
          <Link
            href={`/leads?scope=all&show=advance&owner=${encodeURIComponent(r.id)}`}
            className={cn("flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted/50", r.id === game.viewerId && "bg-primary/6")}
          >
            <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full text-detail font-bold tabular-nums", (r.place && MEDAL[r.place]) || "bg-muted text-muted-foreground")}>
              <span className="sr-only">Place </span>
              {r.place ?? "–"}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-body font-semibold">
                  {r.name}
                  {r.id === game.viewerId && <span className="ml-1.5 text-meta font-medium text-primary">You</span>}
                </span>
                <span className="shrink-0 text-body font-bold tabular-nums">{r.pct}%</span>
              </div>
              <span className="mt-1 block h-1.5 rounded-full bg-primary/15">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, r.pct)}%` }} />
              </span>
              <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-meta tabular-nums text-muted-foreground">
                <span>{formatINR(Math.round(r.achieved))} of {formatINR(r.target)}</span>
                <span>{r.points.toLocaleString("en-IN")} points</span>
              </div>
            </div>
          </Link>
          </li>
        ))}
      </ol>

      <p className="mt-3 border-t border-border pt-3 text-detail text-muted-foreground">
        Ranked by share of each person&apos;s own target. Whole team:{" "}
        <Link href="/leads?scope=all&show=advance" className="font-semibold text-foreground hover:underline">{formatINR(Math.round(game.team.achieved))}</Link> of {formatINR(game.team.target)}.
        A booking counts once, in the month its lead first pays an advance. GST is not counted.
      </p>
    </section>
  );
}

/** The viewer's own next step in the race, in one sentence. */
export function chase(me: Racer, players: number): string {
  if (me.toPass) return `${formatINR(me.toPass.amount)} more in advance-paid bookings puts you ahead of ${me.toPass.name}.`;
  if (me.place === null) return "No advance yet this month. The first one puts you on the board.";
  if (me.pct >= 100) return "You are in front, with your target done.";
  return players > 1 ? `You are in front. ${formatINR(Math.ceil(me.target - me.achieved))} more completes your target.` : `${formatINR(Math.ceil(me.target - me.achieved))} more completes your target.`;
}

/** The viewer's own leads nearest to closing. */
export function CloseToday({ close }: { close: NonNullable<Game["close"]> }) {
  const more = close.waiting - close.items.length;
  return (
    <section aria-label="Close today" className="min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
          <CalendarClock className="size-4.5 text-primary" aria-hidden />
          Close today
        </h2>
        {close.done > 0 && (
          <p className="flex items-center gap-1 text-detail font-medium text-success">
            <Check className="size-4" aria-hidden />
            {close.done} worked today
          </p>
        )}
      </div>

      {close.items.length === 0 ? (
        <p className="mt-3 text-body text-muted-foreground">{close.done > 0 ? "All done for today. Well played." : "Nothing to close right now. Qualify more leads to fill this list."}</p>
      ) : (
        <ol className="mt-2 divide-y divide-border/60">
          {close.items.map((l) => (
            <li key={l.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <Link href={`/leads/${l.id}`} className="block truncate text-body font-semibold hover:underline">{l.name}</Link>
                <p className="text-detail font-medium text-primary">
                  {l.step}
                  {l.quoteTotal !== null && <span className="tabular-nums">, {formatINR(Math.round(l.quoteTotal))}</span>}
                </p>
                <p className="text-detail text-muted-foreground">{l.reasons.join(" · ")}</p>
              </div>
              {l.phone && (
                <Button asChild variant="outline" size="sm">
                  <a href={`tel:${l.phone}`} aria-label={`Call ${l.name}`}>
                    <Phone className="size-4" aria-hidden />
                    Call
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 text-detail text-muted-foreground">
        {more > 0 && `${more} more after these. `}
        Call, message or add a note and the next lead takes its place.
      </p>
    </section>
  );
}

"use client";

import * as React from "react";
import { Flame, Hotel, Maximize2, Trophy, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { gameMoney } from "@/lib/crm/dashboard-game";
import { heroPercent, placeOf, rankShares, shareOf, venueGoals, type HeroScope, type TargetHeroData } from "@/lib/crm/target-hero";
import { Face, type HeroView } from "./target-words";
import { GoalSummary } from "./target-panels";

// The race on the whole screen, for the office television: the target being
// looked at, and who (or which venue) is furthest along with their own.

const BUTTON = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/30 bg-[#29071da3] px-4 text-body font-semibold text-white outline-none backdrop-blur-md transition-colors hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[#ffe3a1]";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: HeroView;
  data: TargetHeroData;
  onChoose: (next: { scope: HeroScope; person?: string; venue?: string }) => void;
  onSalesRace?: () => void;
}

interface Standing {
  id: string;
  name: string;
  share: number;
  sub: string | null;
  face: React.ReactNode;
  pick: (() => void) | null;
}

export function TargetRace({ open, onOpenChange, view, data, onChoose, onSalesRace }: Props) {
  const venue = view.scope === "venue";
  const close = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    onOpenChange(false);
  };
  const rows: Standing[] = venue
    ? rankShares(
        data.venues.flatMap((v) => {
          const goals = venueGoals(v);
          if (goals.length === 0) return [];
          const sub = goals.map((g) => (g.kind === "deals" ? `${g.achieved} of ${g.target} deals` : `${gameMoney(g.achieved)} of ${gameMoney(g.target)}`)).join(" · ");
          return [{ id: v.id, name: v.name, share: shareOf(goals), sub, face: <Hotel className="size-7 shrink-0" aria-hidden />, pick: () => onChoose({ scope: "venue", venue: v.id }) }];
        }),
      )
    : data.ranks.rows.map((r) => ({
        id: r.id,
        name: r.name,
        share: r.share,
        sub: r.sub && `${gameMoney(r.sub.achieved)} of ${gameMoney(r.sub.target)}`,
        face: <Face name={r.name} image={r.image} className="size-11" />,
        pick: data.manager ? () => onChoose({ scope: "person", person: r.id }) : null,
      }));
  const top = rows[0] && rows[0].share > 0 ? rows[0] : null;
  const fullScreen = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch(() => {});

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content className="fixed inset-0 z-50 flex flex-col gap-6 overflow-y-auto bg-[#4a0d2c] p-5 text-white outline-none sm:p-10">
          <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 bg-[linear-gradient(90deg,#440b29f2,#4d103199_60%,#4d103180),linear-gradient(0deg,#3a0825,transparent_55%),url(/dashboard/target-palace.webp)] bg-cover bg-[position:center,center,80%_50%]" />
          <div className="flex items-center justify-between gap-3">
            <p className="large-title text-[22px]">Veloria Grand</p>
            <div className="flex gap-2">
              <button type="button" onClick={fullScreen} className={`${BUTTON} max-sm:hidden`}>
                <Maximize2 className="size-4" aria-hidden />
                Full screen
              </button>
              <button type="button" onClick={close} aria-label="Close the race" className={`${BUTTON} !px-3`}>
                <X className="size-5" aria-hidden />
              </button>
            </div>
          </div>

          <div className="grid flex-1 content-center gap-8 lg:grid-cols-2 lg:items-center lg:gap-20">
            <div className="min-w-0">
              <DialogPrimitive.Description className="numeric text-detail font-bold uppercase tracking-[0.12em] text-[#ffdf9b]">
                {data.month} · {data.daysLeft === 1 ? "last day" : `${data.daysLeft} days left`}
              </DialogPrimitive.Description>
              <DialogPrimitive.Title className="large-title mt-2 text-[36px] leading-[1.08] [overflow-wrap:anywhere] sm:text-[56px]">{view.name}</DialogPrimitive.Title>
              {view.goals.length > 0 ? <GoalSummary goals={view.goals} className="mt-6 bg-none !p-0" /> : <p className="mt-4 text-copy text-[#f7e7ef]">No target is set for {data.month}.</p>}
            </div>
            <div className="min-w-0">
              <h3 className="text-[22px] font-semibold text-[#ffdf9b]">{venue ? "Venue standings" : data.ranks.kind === "margin" ? "Margin standings" : "Sales standings"}</h3>
              {rows.length === 0 ? (
                <p className="mt-3 text-copy text-[#f7e7ef]">{venue ? "No venue has a target this month." : "Nobody has a target this month."}</p>
              ) : (
                <ol className="mt-3 flex flex-col gap-2.5">
                  {rows.slice(0, 5).map((r) => {
                    const place = placeOf(r.share, rows);
                    const inner = (
                      <>
                        <b className="numeric w-6 shrink-0 text-center text-[22px]">{place ?? <span aria-label="No place yet" role="img">–</span>}</b>
                        {r.face}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-copy font-semibold">{r.name}</span>
                          {r.sub && <span className="numeric block text-body text-[#f0d9e6]">{r.sub}</span>}
                        </span>
                        <b className="numeric shrink-0 text-[24px] text-[#ffdf9b]">{heroPercent(r.share)}%</b>
                      </>
                    );
                    const box = `flex w-full items-center gap-3.5 rounded-2xl border px-4 py-3 text-left ${place === 1 ? "border-[#ecc980] bg-[#a3643a80]" : "border-white/20 bg-[#3a0825a6]"}`;
                    return (
                      <li key={r.id}>
                        {r.pick ? (
                          <button type="button" onClick={r.pick} className={`${box} outline-none hover:brightness-125 focus-visible:ring-2 focus-visible:ring-[#ffe3a1]`}>
                            {inner}
                          </button>
                        ) : (
                          <div className={box}>{inner}</div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
              <p className="mt-3 text-body text-[#f0d9e6]">{venue ? "Ranked by the goal each venue is furthest behind on." : "Ranked by share of each person's own target."}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/20 pt-4">
            <p className="flex items-center gap-2 text-copy">
              {top ? (
                <>
                  <Flame className="size-5 text-[#ffb35c]" aria-hidden />
                  <span>
                    <b className="font-semibold">{top.name}</b> leads with {heroPercent(top.share)}%
                  </span>
                </>
              ) : (
                "Nobody is on the board yet."
              )}
            </p>
            {onSalesRace && (
              <button
                type="button"
                onClick={() => {
                  close();
                  onSalesRace();
                }}
                className={BUTTON}
              >
                <Trophy className="size-4" aria-hidden />
                Full race
              </button>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

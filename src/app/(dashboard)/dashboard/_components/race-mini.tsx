"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Crown, Gift } from "lucide-react";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import { initials, lanePicker, MEDAL } from "@/components/crm/arena/podium";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { achievedHref, gameMoney, podiumOf } from "@/lib/crm/dashboard-game";
import { firstName } from "@/lib/crm/sales-dashboard";
import type { Racer } from "@/lib/crm/sales-race";
import { cn } from "@/lib/utils";
import type { DashboardLinks } from "./links";
import { FOCUS, Sheet, TEXT_LINK } from "./parts";

// ============================================================
// The race at a glance on Overview (owner's Combined design, 31 Dec 2026): the
// first three only, by share of each person's own target or by Velos. The whole
// race, with every lane, stays on the Team tab; "Full standings" opens it.
// Nothing is counted here: both lists arrive already ranked.
// ============================================================

type Mode = "target" | "velos";

/** One step of the podium, whichever list it came from. */
interface Step {
  id: string;
  name: string;
  /** What the block says: "111%" or "1,922 V". */
  value: string;
  /** Read out after the name: "111% of target". */
  spoken: string;
  title?: string;
  href: string | null;
  avatar: React.ReactNode;
  /** The place to print: two people level on share of target are both first. */
  place: number;
}

const WORD: Readonly<Record<number, string>> = { 1: "1st", 2: "2nd", 3: "3rd" };

/** Index 0 = first place. Drawn second, first, third. */
const LOOK = [
  { order: "order-2", size: "size-14", height: "h-14", block: "bg-[linear-gradient(180deg,#fdeec2,#f8dc9a)] text-amber-950 dark:bg-[linear-gradient(180deg,#6b4a14,#4a330e)] dark:text-amber-100", word: "1st" },
  { order: "order-1", size: "size-12", height: "h-11", block: "bg-indigo-500/12 text-indigo-800 dark:bg-indigo-400/20 dark:text-indigo-200", word: "2nd" },
  { order: "order-3", size: "size-12", height: "h-9", block: "bg-rose-500/14 text-rose-800 dark:bg-rose-400/20 dark:text-rose-200", word: "3rd" },
] as const;

/** Faint dots behind the podium: [left %, top px, size class, colour]. */
const SPARKS = [
  ["8%", 6, "size-1", "bg-gold"],
  ["24%", 30, "size-1.5", "bg-primary/30"],
  ["38%", 2, "size-1", "bg-indigo-400/50"],
  ["63%", 8, "size-1.5", "bg-gold"],
  ["78%", 26, "size-1", "bg-rose-400/50"],
  ["92%", 4, "size-1", "bg-primary/30"],
] as const;

export function RaceMini({
  racers,
  velos,
  viewerId,
  canOpen,
  onStandings,
  className,
}: {
  racers: readonly Racer[];
  velos: DashboardFullData["velosLeaderboard"];
  viewerId: string;
  canOpen: DashboardLinks;
  /** Opens the Team tab at the full race. */
  onStandings?: () => void;
  className?: string;
}) {
  const [picked, setPicked] = React.useState<Mode>("target");
  const both = racers.length > 0 && velos.length > 0;
  if (racers.length === 0 && velos.length === 0) return null;
  const mode: Mode = both ? picked : racers.length > 0 ? "target" : "velos";

  let steps: (Step | null)[];
  if (mode === "target") {
    const laneOf = lanePicker(racers);
    steps = podiumOf(racers).map((r, i) =>
      r
        ? {
            id: r.id,
            name: r.name,
            place: r.place ?? i + 1,
            value: `${r.pct}%`,
            spoken: `${r.pct}% of target`,
            title: `${gameMoney(r.achieved)} of ${gameMoney(r.target)}`,
            href: canOpen.leads ? achievedHref(r.id) : null,
            avatar: (
              <span className={`flex size-full items-center justify-center rounded-full text-body font-bold tracking-wide ${laneOf(r.id).chip}`} aria-hidden>
                {initials(r.name)}
              </span>
            ),
          }
        : null,
    );
  } else {
    steps = [0, 1, 2].map((i) => {
      const v = velos[i];
      if (!v) return null;
      const points = v.points.toLocaleString("en-IN");
      return {
        id: v.userId,
        name: v.name,
        place: v.rank || i + 1,
        value: `${points} V`,
        spoken: `${points} Velos`,
        title: `${points} Velos`,
        href: canOpen.performance ? "/performance/velos" : null,
        avatar: (
          <Avatar className="size-full">
            <AvatarImage src={v.image ?? undefined} alt="" />
            <AvatarFallback className="bg-primary/10 text-body font-bold text-primary">{initials(v.name)}</AvatarFallback>
          </Avatar>
        ),
      };
    });
  }
  const nobody = steps.every((s) => s === null);

  return (
    <Sheet
      id="race-mini"
      title="Team race"
      className={className}
      aside={
        both && (
          <div role="group" aria-label="Rank by" className="flex shrink-0 gap-0.5 rounded-xl bg-muted p-0.5">
            {(
              [
                ["target", "Target %"],
                ["velos", "Velos"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={mode === key}
                onClick={() => setPicked(key)}
                className={`inline-flex min-h-9 items-center rounded-[10px] px-3 text-detail font-semibold transition-colors ${FOCUS} ${mode === key ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                {label}
              </button>
            ))}
          </div>
        )
      }
    >
      {nobody ? (
        <p className="py-8 text-center text-body text-muted-foreground">Nobody is on the board yet. The first advance this month takes first place.</p>
      ) : (
        <div className="relative mt-4">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-12">
            {SPARKS.map(([left, top, size, colour]) => (
              <span key={left} className={`absolute rounded-full opacity-70 ${size} ${colour}`} style={{ left, top }} />
            ))}
          </div>
          <ol aria-label="Top three" className="relative flex items-end gap-1.5 border-b border-border sm:gap-2.5">
            {steps.map((s, i) => {
              const look = LOOK[i]!;
              const me = s?.id === viewerId;
              const column = "flex w-full min-w-0 flex-col items-center rounded-t-xl";
              const inner = (
                <>
                  {s && <span className="sr-only">{`${WORD[s.place] ?? look.word}: ${firstName(s.name)}${me ? " (you)" : ""}, ${s.spoken}`}</span>}
                  {!s && <span className="sr-only">{`${look.word}: nobody yet`}</span>}
                  <span aria-hidden className="flex w-full min-w-0 flex-col items-center">
                    {i === 0 && <Crown className="mb-0.5 size-5 text-gold" fill="currentColor" />}
                    <span className={`relative shrink-0 ${look.size}`}>
                      {s ? (
                        <span className={cn("block size-full rounded-full ring-2 ring-card", i === 0 && "shadow-[0_0_0_3px_var(--gold-bright)]")}>{s.avatar}</span>
                      ) : (
                        <span className="block size-full rounded-full border-2 border-dashed border-border" />
                      )}
                      {s && <span className={`numeric absolute -bottom-0.5 -right-0.5 flex size-5 items-center justify-center rounded-full text-[11px] font-bold ring-2 ring-card ${MEDAL[s.place] ?? MEDAL[i + 1]}`}>{s.place}</span>}
                    </span>
                    <span className="mt-1.5 flex w-full min-w-0 items-center justify-center gap-1 px-0.5">
                      <span className={`truncate text-body font-semibold ${s ? "text-foreground" : "text-muted-foreground"}`}>{s ? firstName(s.name) : "–"}</span>
                      {me && <span className="shrink-0 rounded-md bg-primary px-1.5 py-px text-[11px] font-semibold leading-tight text-primary-foreground">You</span>}
                    </span>
                    <span className={`numeric mt-1.5 flex w-full items-center justify-center rounded-t-xl px-1 text-body font-bold ${look.height} ${look.block} ${s ? "" : "opacity-40"}`}>
                      <span className="truncate">{s?.value ?? ""}</span>
                    </span>
                  </span>
                </>
              );
              return (
                <li key={look.word} className={`min-w-0 flex-1 basis-0 ${look.order}`}>
                  {s?.href ? (
                    <Link href={s.href} title={s.title} className={`group ${column} transition-opacity hover:opacity-85 ${FOCUS}`}>
                      {inner}
                    </Link>
                  ) : (
                    <div title={s?.title} className={column}>
                      {inner}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* The podium's own baseline is the rule above these links; without a podium they get one. */}
      <div className={cn("mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-3", nobody && "border-t border-border")}>
        {onStandings ? (
          <button type="button" onClick={onStandings} className={TEXT_LINK}>
            Full standings
            <ArrowUpRight className="size-4" aria-hidden />
          </button>
        ) : (
          <span />
        )}
        <Link href="/sales/sprint/rewards" className={TEXT_LINK}>
          <Gift className="size-4" aria-hidden />
          Rewards
        </Link>
      </div>
    </Sheet>
  );
}

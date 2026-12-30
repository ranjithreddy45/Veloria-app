import Link from "next/link";
import { ArrowRight, Compass, HandCoins, HeartHandshake, PhoneCall, PhoneForwarded, ScrollText, UserPlus } from "lucide-react";

import { Panel } from "@/app/(dashboard)/sales/dashboard/_components/panel";
import { gameMoney, openLeadsHref } from "@/lib/crm/dashboard-game";
import type { GamePlan, Move, Push } from "@/lib/crm/game-plan";
import { firstName } from "@/lib/crm/sales-dashboard";
import { cn } from "@/lib/utils";

// ============================================================
// The game plan: what to do next to reach the target, in the order that moves
// the number soonest (lib/crm/game-plan). For one salesperson it is their own
// leads; for a manager it is the team's, with the people who most need a push.
// It suggests only: nothing here changes a lead or awards anything.
// ============================================================

const LOOK: Record<Move["key"], { icon: typeof Compass; chip: string; edge: string }> = {
  advance: { icon: HandCoins, chip: "bg-emerald-500/14 text-emerald-700 dark:text-emerald-300", edge: "border-emerald-500/30" },
  quiet: { icon: PhoneForwarded, chip: "bg-amber-500/16 text-amber-800 dark:text-amber-300", edge: "border-amber-500/30" },
  quote: { icon: ScrollText, chip: "bg-indigo-500/14 text-indigo-700 dark:text-indigo-300", edge: "border-indigo-500/30" },
  overdue: { icon: PhoneCall, chip: "bg-rose-500/14 text-rose-700 dark:text-rose-300", edge: "border-rose-500/30" },
  untouched: { icon: UserPlus, chip: "bg-sky-500/14 text-sky-700 dark:text-sky-300", edge: "border-sky-500/30" },
};

/** Moves shown as full cards; the rest follow as one line of chips. */
const CARDS = 3;

export function GamePlanPanel({
  plan,
  team,
  canOpenLeads,
  listHref,
  ownerName,
  pushes,
}: {
  plan: GamePlan;
  /** The team's plan (a manager's view), not one person's own. */
  team: boolean;
  canOpenLeads: boolean;
  /** The Leads page list behind a count. */
  listHref: (list: "overdue" | "untouched") => string;
  /** Who holds a lead, for the team's plan. */
  ownerName?: (id: string | null) => string | null;
  pushes?: Push[];
}) {
  return (
    <Panel icon={Compass} hue="emerald" title="Game plan" note={team ? "What gets the team to the target" : "What gets you to the target"}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-muted/30 px-4 py-3">
          <p className="numeric text-copy leading-relaxed text-foreground">{plan.headline}</p>
          {plan.cover !== null && (
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
              <div className="relative h-2 w-full overflow-hidden rounded-full bg-foreground/10 sm:w-auto sm:flex-1" role="img" aria-label={`Waiting quotations cover ${plan.cover}% of what is still to do`}>
                <div className="absolute inset-y-0 left-0 origin-left animate-[race-grow_0.9s_ease-out] rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300" style={{ width: `${plan.cover}%` }} />
              </div>
              <span className="numeric shrink-0 text-detail font-semibold tabular-nums text-muted-foreground">Quotations out cover {plan.cover}% of what is left</span>
            </div>
          )}
        </div>

        {plan.moves.length === 0 ? (
          <p className="text-body text-muted-foreground">Nothing is waiting on {team ? "the team" : "you"} right now: no quotation out, no warm lead, no follow-up due. New leads are the next step.</p>
        ) : (
          <ol className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {plan.moves.slice(0, CARDS).map((m, i) => {
              const look = LOOK[m.key];
              const Icon = look.icon;
              return (
                <li key={m.key} className={cn("flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card/60 p-3.5", look.edge)}>
                  <div className="flex items-start gap-3">
                    <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", look.chip)} aria-hidden>
                      <Icon className="size-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">Move {i + 1}</p>
                      <p className="numeric text-body font-bold leading-snug text-foreground">{m.title}</p>
                    </div>
                  </div>
                  <p className="numeric text-detail leading-relaxed text-muted-foreground">{m.detail}</p>
                  {m.leads.length > 0 && (
                    <ul className="flex flex-col divide-y divide-border/50 rounded-lg bg-muted/30 px-2.5">
                      {m.leads.map((l) => {
                        const holder = team && ownerName ? ownerName(l.ownerId) : null;
                        return (
                          <li key={l.id} className="flex items-baseline justify-between gap-3 py-1.5">
                            <span className="min-w-0">
                              {canOpenLeads ? (
                                <Link href={`/leads/${l.id}`} className="text-body font-medium text-primary hover:underline">
                                  {l.name}
                                </Link>
                              ) : (
                                <span className="text-body font-medium text-foreground">{l.name}</span>
                              )}
                              <span className="block text-meta text-muted-foreground">
                                {holder ? `${firstName(holder)} · ` : ""}
                                {l.note}
                              </span>
                            </span>
                            {l.value !== null && <span className="numeric shrink-0 text-detail font-semibold tabular-nums text-foreground">{gameMoney(l.value)}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {m.list && canOpenLeads && (
                    <Link href={listHref(m.list)} className="mt-auto inline-flex items-center gap-1 text-detail font-semibold text-primary hover:underline">
                      Open the list
                      <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {plan.moves.length > CARDS && (
          <ul className="flex flex-wrap items-center gap-2">
            <li className="text-detail font-semibold text-muted-foreground">Then:</li>
            {plan.moves.slice(CARDS).map((m) => {
              const look = LOOK[m.key];
              const Icon = look.icon;
              const body = (
                <>
                  <Icon className="size-3.5" aria-hidden />
                  {m.title}
                  {m.list && canOpenLeads && <ArrowRight className="size-3.5" aria-hidden />}
                </>
              );
              const pill = cn("numeric inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-detail font-semibold", look.chip);
              return (
                <li key={m.key}>
                  {m.list && canOpenLeads ? (
                    <Link href={listHref(m.list)} className={cn(pill, "hover:underline")}>
                      {body}
                    </Link>
                  ) : (
                    <span className={pill}>{body}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {pushes && pushes.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-border/60 pt-3.5">
            <p className="flex items-center gap-2 text-detail font-semibold text-foreground">
              <HeartHandshake className="size-4 text-pink-600 dark:text-pink-300" aria-hidden />
              Who needs a push
            </p>
            <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
              {pushes.map((x) => (
                <li key={x.id} className="rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5">
                  {canOpenLeads ? (
                    <Link href={openLeadsHref(x.id)} className="text-body font-semibold text-primary hover:underline">
                      {x.name}
                    </Link>
                  ) : (
                    <p className="text-body font-semibold text-foreground">{x.name}</p>
                  )}
                  <p className="numeric text-detail leading-relaxed text-muted-foreground">{x.line}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

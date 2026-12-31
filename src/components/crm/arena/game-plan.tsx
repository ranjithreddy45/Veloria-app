import Link from "next/link";
import { ArrowRight, ArrowUpRight, ChevronRight, Compass, HandCoins, HeartHandshake, PhoneCall, PhoneForwarded, ScrollText, Trophy, UserPlus } from "lucide-react";

import { Panel } from "@/app/(dashboard)/sales/dashboard/_components/panel";
import { initials } from "@/components/crm/arena/podium";
import { gameMoney, openLeadsHref } from "@/lib/crm/dashboard-game";
import type { GamePlan, Move, PlanList, Push } from "@/lib/crm/game-plan";
import { firstName } from "@/lib/crm/sales-dashboard";
import { cn } from "@/lib/utils";

// ============================================================
// The game plan: what to do next to reach the target, in the order that moves
// the number soonest (lib/crm/game-plan). For one salesperson it is their own
// leads; for a manager it is the team's, with the people who most need a push.
// It suggests only: nothing here changes a lead or awards anything.
//
// Each move is a numbered block with its first few leads as rows; a row is one
// link, at least 44px tall, so it works under a thumb. Moves that are only a
// count (follow-ups past due, leads never contacted) follow as chips.
// ============================================================

const LOOK: Record<Move["key"], { icon: typeof Compass; chip: string; edge: string; avatar: string; noun: [string, string] }> = {
  won: { icon: Trophy, chip: "bg-gold/18 text-amber-800 dark:text-gold-bright", edge: "border-gold/45", avatar: "bg-gold/18 text-amber-900 dark:text-gold-bright", noun: ["lead", "leads"] },
  advance: { icon: HandCoins, chip: "bg-emerald-500/14 text-emerald-800 dark:text-emerald-300", edge: "border-emerald-500/30", avatar: "bg-emerald-500/14 text-emerald-900 dark:text-emerald-200", noun: ["quotation", "quotations"] },
  quiet: { icon: PhoneForwarded, chip: "bg-amber-500/16 text-amber-800 dark:text-amber-300", edge: "border-amber-500/30", avatar: "bg-amber-500/16 text-amber-900 dark:text-amber-200", noun: ["quotation", "quotations"] },
  quote: { icon: ScrollText, chip: "bg-indigo-500/14 text-indigo-800 dark:text-indigo-300", edge: "border-indigo-500/30", avatar: "bg-indigo-500/14 text-indigo-900 dark:text-indigo-200", noun: ["lead", "leads"] },
  overdue: { icon: PhoneCall, chip: "bg-rose-500/14 text-rose-800 dark:text-rose-300", edge: "border-rose-500/30", avatar: "", noun: ["follow-up", "follow-ups"] },
  untouched: { icon: UserPlus, chip: "bg-sky-500/14 text-sky-800 dark:text-sky-300", edge: "border-sky-500/30", avatar: "", noun: ["lead", "leads"] },
};

/** What the link to a move's list is called: it names the list that opens. */
const LIST_LABEL: Record<PlanList, string> = { won: "This month's Won leads", overdue: "Open the list", untouched: "Open the list" };

export function GamePlanPanel({
  plan,
  team,
  canOpenLeads,
  listHref,
  ownerName,
  pushes,
  layout = "cards",
}: {
  plan: GamePlan;
  /** The team's plan (a manager's view), not one person's own. */
  team: boolean;
  canOpenLeads: boolean;
  /** The Leads page list behind a count. */
  listHref: (list: PlanList) => string;
  /** Who holds a lead, for the team's plan. */
  ownerName?: (id: string | null) => string | null;
  pushes?: Push[];
  /** cards = the moves side by side (a full-width panel); list = one under the other (a column). */
  layout?: "cards" | "list";
}) {
  const blocks = plan.moves.filter((m) => m.leads.length > 0);
  const chips = plan.moves.filter((m) => m.leads.length === 0);
  const list = layout === "list";

  return (
    <Panel icon={Compass} hue="emerald" title="Game plan" note={team ? "What gets the team to the target" : "What gets you to the target"}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-muted/30 px-4 py-3.5">
          {plan.cover !== null && (
            <div className="flex items-center gap-3">
              <div className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/10" role="img" aria-label={`Quotations waiting cover ${plan.cover}% of what is still to do, if every one closes`}>
                <div className="absolute inset-y-0 left-0 origin-left animate-[race-grow_0.9s_ease-out] rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300" style={{ width: `${plan.cover}%` }} />
              </div>
              <span className="numeric shrink-0 rounded-full bg-emerald-500/14 px-2.5 py-1 text-detail font-bold tabular-nums text-emerald-800 dark:text-emerald-300">{plan.cover}% if all close</span>
            </div>
          )}
          <p className="numeric text-copy leading-relaxed text-foreground">{plan.headline}</p>
        </div>

        {plan.moves.length === 0 ? (
          <p className="text-body text-muted-foreground">Nothing is waiting on {team ? "the team" : "you"} right now: no quotation out, no warm lead, no follow-up due. New leads are the next step.</p>
        ) : (
          blocks.length > 0 && (
            <ol className={cn(list ? "flex flex-col divide-y divide-border/70" : "grid grid-cols-1 gap-3 md:grid-cols-2", !list && (blocks.length >= 4 ? "2xl:grid-cols-4" : "xl:grid-cols-3"))}>
              {blocks.map((m, i) => {
                const look = LOOK[m.key];
                const Icon = look.icon;
                return (
                  <li key={m.key} className={cn("flex min-w-0 flex-col gap-2", list ? "py-4 first:pt-0 last:pb-0" : cn("rounded-xl border bg-card/60 p-3.5", look.edge))}>
                    <div className="flex items-start gap-3">
                      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", look.chip)} aria-hidden>
                        <Icon className="size-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="numeric text-detail font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                          Move {String(i + 1).padStart(2, "0")} · {m.count.toLocaleString("en-IN")} {m.count === 1 ? look.noun[0] : look.noun[1]}
                        </p>
                        <p className="numeric text-copy font-bold leading-snug text-foreground">{m.title}</p>
                        <p className="numeric mt-0.5 text-body leading-relaxed text-muted-foreground">{m.detail}</p>
                      </div>
                    </div>
                    <ul className={cn("flex flex-col divide-y divide-border/50", list && "sm:pl-[52px]")}>
                      {m.leads.map((l) => {
                        const holder = team && ownerName ? ownerName(l.ownerId) : null;
                        const row = (
                          <>
                            <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full text-detail font-bold tracking-wide", look.avatar)} aria-hidden>
                              {initials(l.name)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-copy font-semibold text-foreground">{l.name}</span>
                              <span className="block text-detail text-muted-foreground max-sm:line-clamp-2 sm:truncate">
                                {holder ? `${firstName(holder)} · ` : ""}
                                {l.note}
                              </span>
                            </span>
                            {l.value !== null ? (
                              <span className="numeric shrink-0 text-copy font-bold tabular-nums text-foreground">{gameMoney(l.value)}</span>
                            ) : (
                              m.key === "quote" && <span className="shrink-0 rounded-full bg-amber-500/16 px-2 py-0.5 text-detail font-semibold text-amber-800 dark:text-amber-300">No quotation</span>
                            )}
                            {canOpenLeads && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                          </>
                        );
                        return (
                          <li key={l.id}>
                            {canOpenLeads ? (
                              <Link href={`/leads/${l.id}`} className="-mx-2 flex min-h-12 items-center gap-3 rounded-lg px-2 py-1.5 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-primary/60">
                                {row}
                              </Link>
                            ) : (
                              <div className="flex min-h-12 items-center gap-3 py-1.5">{row}</div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {m.list && canOpenLeads && (
                      <Link href={listHref(m.list)} className={cn("mt-auto inline-flex min-h-10 items-center gap-1 self-start text-body font-semibold text-primary hover:underline", list && "sm:ml-[52px]")}>
                        {LIST_LABEL[m.list]}
                        <ArrowRight className="size-4" aria-hidden />
                      </Link>
                    )}
                  </li>
                );
              })}
            </ol>
          )
        )}

        {chips.length > 0 && (
          <ul className={cn("flex flex-wrap items-center gap-2", list && blocks.length > 0 && "border-t border-border/70 pt-4")}>
            {blocks.length > 0 && <li className="text-body font-semibold text-muted-foreground">Then:</li>}
            {chips.map((m) => {
              const look = LOOK[m.key];
              const Icon = look.icon;
              const body = (
                <>
                  <Icon className="size-4" aria-hidden />
                  {m.title}
                  {m.list && canOpenLeads && <ArrowRight className="size-4" aria-hidden />}
                </>
              );
              const pill = cn("numeric inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-body font-semibold", look.chip);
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
          <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3.5">
            <p className="flex items-center gap-2 text-body font-semibold text-foreground">
              <HeartHandshake className="size-4 text-pink-600 dark:text-pink-300" aria-hidden />
              Who needs a push
            </p>
            <PushCards pushes={pushes} canOpenLeads={canOpenLeads} />
          </div>
        )}
      </div>
    </Panel>
  );
}

/** The people furthest from their target, each with the one thing to do about it. */
export function PushPanel({ pushes, canOpenLeads }: { pushes: Push[]; canOpenLeads: boolean }) {
  if (pushes.length === 0) return null;
  return (
    <Panel icon={HeartHandshake} hue="pink" title="Who needs a push" note="Furthest from their target">
      <PushCards pushes={pushes} canOpenLeads={canOpenLeads} />
    </Panel>
  );
}

function PushCards({ pushes, canOpenLeads }: { pushes: Push[]; canOpenLeads: boolean }) {
  return (
    <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
      {pushes.map((x) => {
        const body = (
          <>
            <span className="flex items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-pink-500/14 text-detail font-bold tracking-wide text-pink-900 dark:text-pink-200" aria-hidden>
                {initials(x.name)}
              </span>
              <span className="min-w-0 flex-1 truncate text-copy font-semibold text-foreground">{x.name}</span>
              {canOpenLeads && <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
            </span>
            <span className="numeric mt-2 block text-body leading-relaxed text-muted-foreground">{x.line}</span>
          </>
        );
        const cls = "block h-full rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3";
        return (
          <li key={x.id}>
            {canOpenLeads ? (
              <Link href={openLeadsHref(x.id)} className={cn(cls, "outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary/60")} aria-label={`${x.name}: open their leads`}>
                {body}
              </Link>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

import Link from "next/link";
import { Crown, Target } from "lucide-react";
import { Donut } from "@/components/ui/donut";
import { Card, CardContent } from "@/components/ui/card";
import type { TargetBoard } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import { daysLeftText, openHref, paceOf, soldHref } from "@/lib/crm/sales-dashboard";
import { shortRupees } from "@/components/finance/collections-parts";
import { cn, formatINR } from "@/lib/utils";

// ============================================================
// The month's target, as the first thing on the page: how far along, what is
// left, and how much that is a day. The same plan the home page's target
// board draws (loadTargetBoard): a lead manager sees the team's, a
// salesperson their own. Each figure opens the leads behind it.
// ============================================================

const amount = (p: TargetPlan, n: number) => (p.unit === "value" ? shortRupees(n) : `${Math.ceil(n).toLocaleString("en-IN")}`);
const exact = (p: TargetPlan, n: number) => (p.unit === "value" ? formatINR(Math.round(n)) : `${Math.ceil(n)} bookings`);

export function TargetHero({ board, monthName, from, to, viewerId }: { board: TargetBoard; monthName: string; from: string; to: string; viewerId: string }) {
  const { plan, team, head } = board;
  const pace = paceOf(plan);
  const owner = team ? null : viewerId;
  const sold = soldHref(from, to, owner);
  const open = openHref(owner);
  const title = team && !head?.isViewer ? `Team target, ${monthName}` : `Your ${monthName} target`;
  const ring = Math.min(100, plan.pct);

  return (
    <Card aria-label={title} className="relative gap-0 overflow-hidden border border-border py-0">
      {/* A soft emerald-to-gold wash: the brand pair, kept faint so the figures carry the card. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(900px_300px_at_0%_0%,oklch(0.45_0.11_162/12%),transparent_60%),radial-gradient(700px_300px_at_100%_100%,oklch(0.75_0.14_84/16%),transparent_60%)]" />
      <CardContent className="relative flex flex-col gap-5 px-4 py-5 sm:px-6 sm:py-6 xl:flex-row xl:items-center xl:gap-8">
        <div className="flex items-center gap-4 sm:gap-5">
          <Link href={sold} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label={`${plan.pct}% of the target: open the bookings behind it`}>
            <Donut value={ring} size={104} thickness={10} colorClass={pace === "behind" ? "text-rose-500" : pace === "done" ? "text-gold" : "text-emerald-500"} trackClass="stroke-foreground/10" label={`${plan.pct}%`} ariaLabel={`${plan.pct}% of target`} />
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">
              <Target className="size-3.5 text-emerald-600 dark:text-emerald-300" aria-hidden />
              {title}
            </div>
            <Link href={sold} className="mt-1 block hover:underline" title={`${exact(plan, plan.achieved)} of ${exact(plan, plan.target)}`}>
              <span className="numeric text-h2 font-bold leading-none tracking-[-0.03em] text-foreground sm:text-h1">{amount(plan, plan.achieved)}</span>
              <span className="numeric ml-2 text-copy font-medium text-muted-foreground">of {amount(plan, plan.target)}</span>
            </Link>
            <p className={cn("mt-2 text-detail font-semibold", pace === "behind" ? "text-rose-600 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
              {pace === "done"
                ? plan.pct > 100
                  ? `Done, ${plan.pct - 100}% over.`
                  : "Done."
                : pace === "behind"
                  ? `${amount(plan, plan.behind)} behind. An even month would be at ${amount(plan, plan.expected)} by now.`
                  : "On track."}
            </p>
            {head && (
              <p className="mt-1 flex items-center gap-1.5 text-detail text-muted-foreground">
                <Crown className="size-3.5 text-gold" aria-hidden />
                {head.isViewer ? "The whole team's target is yours" : <>Head of Sales: <span className="font-semibold text-foreground">{head.name}</span></>}
              </p>
            )}
          </div>
        </div>

        <dl className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3 xl:gap-4">
          <Figure href={open} label="Still to do" value={plan.toGo ? amount(plan, plan.toGo) : "Done"} note={plan.toGo ? `${Math.max(0, 100 - plan.pct)}% of the target` : "Target reached"} title={exact(plan, plan.toGo)} strong />
          <Figure href={open} label="Needed every day" value={plan.toGo ? amount(plan, plan.perDay) : "–"} note={daysLeftText(plan.daysLeft)} title={exact(plan, plan.perDay)} />
          {board.bookings && (
            <Figure href={open} label="That is about" value={`${board.bookings.count.toLocaleString("en-IN")} ${board.bookings.count === 1 ? "booking" : "bookings"}`} note={`at ${shortRupees(board.bookings.each)}, this month's average`} />
          )}
        </dl>
      </CardContent>
      <div className="relative h-1.5 w-full bg-foreground/8" role="img" aria-label={`${plan.pct}% of target`}>
        <div className={cn("h-full rounded-r-full", pace === "behind" ? "bg-rose-500" : pace === "done" ? "bg-gold" : "bg-emerald-500")} style={{ width: `${ring}%` }} />
        {plan.toGo > 0 && plan.expectedPct > 0 && <div className="absolute -top-0.5 h-2.5 w-0.5 bg-foreground/60" style={{ left: `${Math.min(100, plan.expectedPct)}%` }} title="Where an even month would be today" />}
      </div>
    </Card>
  );
}

function Figure({ href, label, value, note, title, strong }: { href: string; label: string; value: string; note: string; title?: string; strong?: boolean }) {
  return (
    <Link href={href} className="group flex min-w-0 flex-col items-start text-left rounded-2xl border border-border/70 bg-card/60 px-3.5 py-3 outline-none transition-colors hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-primary/60">
      <dt className="whitespace-nowrap text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">{label}</dt>
      <dd>
        <span title={title} className={cn("numeric mt-1 block whitespace-nowrap text-title font-bold leading-tight tracking-[-0.02em]", strong ? "text-primary" : "text-foreground")}>{value}</span>
        <span className="block text-meta text-muted-foreground">{note}</span>
      </dd>
    </Link>
  );
}

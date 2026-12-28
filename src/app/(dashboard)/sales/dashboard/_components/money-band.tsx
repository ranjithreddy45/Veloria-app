import Link from "next/link";
import { AlertCircle, Crown, Hourglass, Target, Trophy, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Donut } from "@/components/ui/donut";
import { IconChip } from "@/components/ui/icon-chip";
import { collectionsLinks, shortRupees } from "@/components/finance/collections-parts";
import type { CollectionsData } from "@/lib/finance/collections.server";
import type { SalesMonth } from "@/lib/crm/daily-sales-report.server";
import type { TargetBoard } from "@/lib/crm/sales-targets.server";
import type { TargetPlan } from "@/lib/crm/target-plan";
import { daysLeftText, openHref, paceOf, plural, soldHref } from "@/lib/crm/sales-dashboard";
import type { Hue } from "@/lib/ui/hues";
import { cn, formatINR } from "@/lib/utils";

// ============================================================
// The money band: one card that answers "where is the month?" in a glance.
// Left, the target ring: achieved of target and how far behind an even
// month (the home page's own target board; a lead manager sees the team's,
// a salesperson their own). Right, the four figures that matter after that:
// still to do, collected, still to collect, overdue. The cash figures are
// the Collections panel's, in the viewer's own scope. Every figure opens
// the rows it was summed from.
// ============================================================

const amount = (p: TargetPlan, n: number) => (p.unit === "value" ? shortRupees(n) : Math.ceil(n).toLocaleString("en-IN"));
const exact = (p: TargetPlan, n: number) => (p.unit === "value" ? formatINR(Math.round(n)) : `${Math.ceil(n)} bookings`);

interface Fig {
  icon: LucideIcon;
  hue: Hue;
  label: string;
  value: string;
  note: string;
  href: string | null;
  title?: string;
  /** Red when it is bad news. */
  bad?: boolean;
}

export function MoneyBand({
  board,
  month,
  collections,
  monthName,
  from,
  to,
  viewerId,
  canOpenLeads,
}: {
  board: TargetBoard | null;
  month: SalesMonth;
  collections: CollectionsData | null;
  monthName: string;
  from: string;
  to: string;
  viewerId: string;
  canOpenLeads: boolean;
}) {
  const plan = board?.plan ?? null;
  const pace = plan ? paceOf(plan) : null;
  const owner = board?.team ? null : viewerId;
  const sold = canOpenLeads ? soldHref(from, to, owner) : null;
  const open = canOpenLeads ? openHref(owner) : null;
  const title = board?.team && !board.head?.isViewer ? `Team target · ${monthName}` : `Your target · ${monthName}`;
  const soldValue = month.closes.reduce((n, a) => n + a.value, 0);
  const links = collections ? collectionsLinks(collections.todayKey, collections.scope) : null;
  const s = collections?.summary ?? null;

  const figs: Fig[] = [];
  if (plan) {
    figs.push({
      icon: Target,
      hue: "brand",
      label: "Still to do",
      value: plan.toGo > 0 ? amount(plan, plan.toGo) : "Done",
      note: plan.toGo > 0 ? `${amount(plan, plan.perDay)} a day · ${daysLeftText(plan.daysLeft)}` : "Target reached",
      href: open,
      title: exact(plan, plan.toGo),
    });
  }
  if (!plan || plan.unit !== "value") {
    figs.push({
      icon: Trophy,
      hue: "gold",
      label: `Sold · ${monthName}`,
      value: shortRupees(soldValue),
      note: `${plural(month.closes.length, "booking")} · each lead once, by its first payment`,
      href: sold,
      title: formatINR(soldValue),
    });
  }
  if (collections && s && links) {
    figs.push(
      {
        icon: Wallet,
        hue: "emerald",
        label: `Collected · ${monthName}`,
        value: shortRupees(collections.collectedMonth),
        note: collections.collectedToday > 0 ? `${shortRupees(collections.collectedToday)} received today` : collections.scope === "own" ? "Payments on your bookings" : "Payments received this month",
        href: links.collected,
        title: formatINR(collections.collectedMonth),
      },
      {
        icon: Hourglass,
        hue: "amber",
        label: "Still to collect",
        value: shortRupees(s.outstanding),
        note: `${plural(s.outstandingInvoices, "booking")} · ${shortRupees(s.dueNext30)} due in 30 days`,
        href: links.outstanding,
        title: formatINR(s.outstanding),
      },
      {
        icon: AlertCircle,
        hue: "rose",
        label: "Overdue now",
        value: shortRupees(s.overdue),
        note: s.overdue > 0 ? `${plural(s.overdueSteps, "payment")} late · ${shortRupees(s.overdueAfterEvent)} after the event` : "Nothing is late",
        href: links.overdue,
        title: formatINR(s.overdue),
        bad: s.overdue > 0,
      },
    );
  }

  return (
    <Card aria-label="The month in money" className="relative gap-0 overflow-hidden border border-border py-0">
      {/* A faint emerald-to-gold wash, the brand pair, so the band reads as one piece. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(900px_320px_at_0%_0%,oklch(0.45_0.11_162/14%),transparent_60%),radial-gradient(700px_320px_at_100%_100%,oklch(0.75_0.14_84/18%),transparent_60%)]" />
      <CardContent className="relative grid gap-5 px-4 py-5 sm:px-6 sm:py-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-8">
        {plan ? (
          <div className="flex items-center gap-4 sm:gap-5 lg:pr-8 lg:border-r lg:border-border/70">
            <Ring plan={plan} pace={pace} href={sold} />
            <div className="min-w-0">
              <div className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">{title}</div>
              <Maybe href={sold} className="mt-1 block hover:underline" title={`${exact(plan, plan.achieved)} of ${exact(plan, plan.target)}`}>
                <span className="numeric text-h2 font-bold leading-none tracking-[-0.03em] text-foreground sm:text-h1">{amount(plan, plan.achieved)}</span>
                <span className="numeric ml-2 text-copy font-medium text-muted-foreground">of {amount(plan, plan.target)}</span>
              </Maybe>
              <p className={cn("mt-2 max-w-xs text-detail font-semibold", pace === "behind" ? "text-rose-600 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
                {pace === "done"
                  ? plan.pct > 100
                    ? `Done, ${plan.pct - 100}% over.`
                    : "Done."
                  : pace === "behind"
                    ? `${amount(plan, plan.behind)} behind. An even month would be at ${amount(plan, plan.expected)} by now.`
                    : "On track: ahead of an even month."}
              </p>
              {board?.head && (
                <p className="mt-1 flex items-center gap-1.5 text-detail text-muted-foreground">
                  <Crown className="size-3.5 text-gold" aria-hidden />
                  {board.head.isViewer ? "The whole team's target is yours" : <>Head of Sales: <span className="font-semibold text-foreground">{board.head.name}</span></>}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="lg:pr-8 lg:border-r lg:border-border/70">
            <div className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">{monthName}</div>
            <p className="mt-1 max-w-xs text-body text-muted-foreground">No target is set for this month. Set one on the Leads page and the ring appears here.</p>
          </div>
        )}

        <dl className={cn("grid gap-3", figs.length >= 4 ? "grid-cols-1 sm:grid-cols-2 2xl:grid-cols-4" : "grid-cols-1 sm:grid-cols-2")}>
          {figs.map((f) => (
            <Figure key={f.label} {...f} />
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function Ring({ plan, pace, href }: { plan: TargetPlan; pace: ReturnType<typeof paceOf> | null; href: string | null }) {
  const ring = (
    <Donut
      value={Math.min(100, plan.pct)}
      size={112}
      thickness={11}
      colorClass={pace === "behind" ? "text-rose-500" : pace === "done" ? "text-gold" : "text-emerald-500"}
      trackClass="stroke-foreground/10"
      label={`${plan.pct}%`}
      ariaLabel={`${plan.pct}% of target`}
    />
  );
  return href ? (
    <Link href={href} className="shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label={`${plan.pct}% of the target: open the bookings behind it`}>
      {ring}
    </Link>
  ) : (
    <div className="shrink-0">{ring}</div>
  );
}

function Maybe({ href, className, title, children }: { href: string | null; className?: string; title?: string; children: React.ReactNode }) {
  return href ? (
    <Link href={href} className={className} title={title}>{children}</Link>
  ) : (
    <div className={className} title={title}>{children}</div>
  );
}

function Figure({ icon, hue, label, value, note, href, title, bad }: Fig) {
  const body = (
    <>
      <IconChip icon={icon} hue={hue} size="sm" tone="soft" />
      <div className="min-w-0">
        <dt className="text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">{label}</dt>
        <dd>
          <span title={title} className={cn("numeric mt-0.5 block whitespace-nowrap text-title font-bold leading-tight tracking-[-0.02em]", bad ? "text-rose-600 dark:text-rose-300" : "text-foreground")}>{value}</span>
          <span className="mt-0.5 block text-meta leading-snug text-muted-foreground">{note}</span>
        </dd>
      </div>
    </>
  );
  const cls = "flex min-w-0 items-start gap-3 rounded-2xl border border-border/70 bg-card/70 p-3.5 text-left";
  return href ? (
    <Link href={href} className={cn(cls, "outline-none transition-colors hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-primary/60")}>{body}</Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

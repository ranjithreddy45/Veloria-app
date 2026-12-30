import Link from "next/link";
import { ArrowRight, Gift, Medal, Sparkles, Trophy, Zap, Gem, type LucideIcon } from "lucide-react";
import type { DashboardFullData } from "@/actions/dashboard-full.actions";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initials } from "@/components/crm/arena/podium";
import { cn } from "@/lib/utils";
import { FOCUS, Sheet, TEXT_LINK } from "./parts";

const TOOLS: { href: string; label: string; icon: LucideIcon; chip: string }[] = [
  { href: "/sales/sprint", label: "Sales sprint", icon: Zap, chip: "bg-rose-500/12 text-rose-700 dark:text-rose-300" },
  { href: "/sales/sprint/bests", label: "Personal bests", icon: Medal, chip: "bg-amber-500/18 text-amber-800 dark:text-amber-300" },
  { href: "/sales/sprint/competitions", label: "Competitions", icon: Trophy, chip: "bg-violet-500/12 text-violet-700 dark:text-violet-300" },
  { href: "/sales/sprint/rewards", label: "Reward store", icon: Gift, chip: "bg-pink-500/12 text-pink-700 dark:text-pink-300" },
  { href: "/sales/sprint/coach", label: "Sales coach", icon: Sparkles, chip: "bg-sky-500/14 text-sky-800 dark:text-sky-300" },
  { href: "/sales/sprint/earn", label: "Earn Velos", icon: Gem, chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" },
];

/** The sprint's six pages, one tap away. */
export function SalesTools() {
  return (
    <Sheet id="tools" title="Sales tools">
      <ul className="mt-4 grid grid-cols-3 gap-2.5 lg:grid-cols-6">
        {TOOLS.map((t) => (
          <li key={t.href}>
            <Link href={t.href} className={`flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-2xl border border-border px-1.5 text-center text-body font-semibold leading-tight text-foreground transition-colors hover:bg-muted ${FOCUS}`}>
              <span className={cn("flex size-10 items-center justify-center rounded-xl", t.chip)} aria-hidden><t.icon className="size-5" /></span>
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** Velos points so far: the first five. */
export function VelosCard({ rows, viewerId, canOpen }: { rows: DashboardFullData["velosLeaderboard"]; viewerId: string; canOpen: boolean }) {
  if (rows.length === 0) return null;
  return (
    <Sheet id="velos" title="Velos leaders" note="Points earned" aside={canOpen && <Link href="/performance/velos" className={TEXT_LINK}>Velos<ArrowRight className="size-4" aria-hidden /></Link>}>
      <ol className="mt-2 grid grid-cols-1 gap-x-8 md:grid-cols-2">
        {rows.map((r) => (
          <li key={r.userId} className="flex min-h-14 items-center gap-3 border-b border-border">
            <span className="numeric w-5 text-body font-bold text-muted-foreground">{r.rank}</span>
            <Avatar className="size-9">
              <AvatarImage src={r.image ?? undefined} alt="" />
              <AvatarFallback className="bg-primary/10 text-detail font-bold text-primary">{initials(r.name)}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1 truncate text-copy font-semibold text-foreground">{r.name}{r.userId === viewerId && <span className="font-medium text-muted-foreground"> (you)</span>}</span>
            <span className={`numeric rounded-full px-3 py-1 text-detail font-bold ${r.rank === 1 ? "bg-gold/20 text-amber-900 dark:text-gold-bright" : "bg-muted text-foreground"}`}>{r.points.toLocaleString("en-IN")} V</span>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}

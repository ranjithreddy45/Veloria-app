import Link from "next/link";
import { Crown } from "lucide-react";

import { firstName } from "@/lib/crm/sales-dashboard";
import { cn } from "@/lib/utils";

// ============================================================
// What the home page's race and the Sales dashboard's race share: a person's
// lane colour (kept all month: by name, not by rank), the medal colours, and
// the podium for the first three. Each step opens that person's bookings.
// ============================================================

/** A person's colour: avatar, bar and the runner's ring. Gold is kept for a finished target. */
export const LANES = [
  { chip: "bg-indigo-500 text-white", bar: "bg-[linear-gradient(90deg,#4f46e5,#a5b4fc)]", edge: "border-indigo-500" },
  { chip: "bg-emerald-600 text-white", bar: "bg-[linear-gradient(90deg,#059669,#6ee7b7)]", edge: "border-emerald-600" },
  { chip: "bg-pink-500 text-white", bar: "bg-[linear-gradient(90deg,#db2777,#f9a8d4)]", edge: "border-pink-500" },
  { chip: "bg-cyan-600 text-white", bar: "bg-[linear-gradient(90deg,#0891b2,#67e8f9)]", edge: "border-cyan-600" },
  { chip: "bg-amber-600 text-white", bar: "bg-[linear-gradient(90deg,#d97706,#fcd34d)]", edge: "border-amber-600" },
  { chip: "bg-blue-500 text-white", bar: "bg-[linear-gradient(90deg,#2563eb,#93c5fd)]", edge: "border-blue-500" },
  { chip: "bg-teal-600 text-white", bar: "bg-[linear-gradient(90deg,#0d9488,#5eead4)]", edge: "border-teal-600" },
  { chip: "bg-rose-500 text-white", bar: "bg-[linear-gradient(90deg,#e11d48,#fda4af)]", edge: "border-rose-500" },
] as const;
export type Lane = (typeof LANES)[number];
export const GOLD_BAR = "bg-[linear-gradient(90deg,oklch(0.66_0.14_78),oklch(0.86_0.14_88))]";

export const MEDAL: Record<number, string> = {
  1: "bg-gold-bright text-gold-foreground",
  2: "bg-slate-300 text-slate-900",
  3: "bg-orange-300 text-orange-950",
};

/** The three steps, drawn second, first, third. */
const STEPS = [
  { slot: 1, height: "h-16 sm:h-20", block: "bg-[linear-gradient(180deg,#e2e8f0,#94a3b8)] text-slate-900", avatar: "size-12 sm:size-14", ring: "ring-slate-300" },
  { slot: 0, height: "h-24 sm:h-28", block: "bg-[linear-gradient(180deg,oklch(0.88_0.14_90),oklch(0.68_0.14_78))] text-gold-foreground", avatar: "size-14 sm:size-16", ring: "ring-gold-bright" },
  { slot: 2, height: "h-11 sm:h-14", block: "bg-[linear-gradient(180deg,#fdba74,#c2410c)] text-orange-950", avatar: "size-12 sm:size-14", ring: "ring-orange-300" },
] as const;

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** By name, so a lane's colour does not change when the order does. */
export function lanePicker(people: readonly { id: string; name: string }[]): (id: string) => Lane {
  const byName = [...people].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return (id) => LANES[Math.max(0, byName.findIndex((r) => r.id === id)) % LANES.length]!;
}

export interface PodiumPerson {
  id: string;
  name: string;
  /** 1-based. */
  place: number | null;
  pct: number;
}

/** The three steps, in place order: first, second, third. An empty step = nobody there yet. */
export function Podium<T extends PodiumPerson>({ steps, viewerId, laneOf, hrefOf, amount, exact }: { steps: readonly [T | null, T | null, T | null]; viewerId: string | null; laneOf: (id: string) => Lane; hrefOf: (id: string) => string; /** "₹8 L of ₹15 L" */ amount: (p: T) => string; /** The same in full, for the tooltip. */ exact?: (p: T) => string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-[radial-gradient(520px_220px_at_50%_-10%,oklch(0.8_0.15_86/16%),transparent_70%)] px-3 pt-5 sm:px-6">
      <ol className="mx-auto flex max-w-xl items-end justify-center gap-2 sm:gap-4" aria-label="Podium">
        {STEPS.map((step) => {
          const r = steps[step.slot];
          return (
            <li key={step.slot} className="flex min-w-0 flex-1 flex-col items-center text-center">
              {r ? (
                <Link href={hrefOf(r.id)} className="group flex w-full min-w-0 flex-col items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label={`Place ${r.place}: ${r.name}, ${r.pct}% of target`}>
                  <Crown className={cn("mb-1 size-6 text-gold-bright drop-shadow-[0_2px_6px_oklch(0.8_0.15_86/60%)]", step.slot !== 0 && "invisible")} fill="currentColor" aria-hidden />
                  <span className={cn("flex items-center justify-center rounded-full text-body font-bold tracking-wide ring-[3px] ring-offset-2 ring-offset-card transition-transform group-hover:-translate-y-0.5", step.avatar, step.ring, laneOf(r.id).chip)} aria-hidden>
                    {initials(r.name)}
                  </span>
                  <span className="mt-2 block w-full truncate text-body font-bold text-foreground">
                    {firstName(r.name)}
                    {r.id === viewerId && <span className="ml-1 text-meta font-semibold text-primary">You</span>}
                  </span>
                  <span className="numeric text-lede font-bold leading-tight text-foreground">{r.pct}%</span>
                  <span className="numeric block w-full truncate text-meta text-muted-foreground" title={exact?.(r)}>
                    {amount(r)}
                  </span>
                </Link>
              ) : (
                <div className="flex w-full flex-col items-center">
                  <span className="mb-1 size-6" aria-hidden />
                  <span className={cn("flex items-center justify-center rounded-full border-2 border-dashed border-border text-lede font-bold text-muted-foreground/60", step.avatar)} aria-hidden>
                    ?
                  </span>
                  <span className="mt-2 block text-body font-bold text-muted-foreground">Open</span>
                  <span className="block text-meta leading-tight text-muted-foreground">The next advance takes it</span>
                </div>
              )}
              <span className={cn("mt-2 flex w-full max-w-44 items-start justify-center rounded-t-xl pt-1.5 text-[26px] font-black leading-none shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]", step.height, step.block, !r && "opacity-45")} aria-hidden>
                {r?.place ?? step.slot + 1}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

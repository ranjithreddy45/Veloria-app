import { initials } from "@/components/crm/arena/podium";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { gameMoney } from "@/lib/crm/dashboard-game";
import { leftOf, type Goal, type HeroPerson, type HeroScope, type HeroSide, type HeroVenue } from "@/lib/crm/target-hero";
import { formatINR } from "@/lib/utils";

// What the target card, its side panels and the race screen share.

const NAME: Readonly<Record<Goal["kind"], string>> = { margin: "VG margin", sales: "Sales", deals: "Deals won", revenue: "Venue revenue" };
/** An amount of a goal as the card prints it: rupees, or a count of bookings. */
export const amountOf = (g: Pick<Goal, "kind">, n: number) => (g.kind === "deals" ? Math.ceil(n).toLocaleString("en-IN") : gameMoney(n));
export const exactOf = (g: Pick<Goal, "kind">, n: number) => (g.kind === "deals" ? `${Math.ceil(n)} ${Math.ceil(n) === 1 ? "deal" : "deals"}` : formatINR(Math.round(n)));
export const goalName = (g: Pick<Goal, "kind">) => NAME[g.kind];

/** "2 deals + ₹45,000" */
export function leftText(goals: readonly Goal[], level = 4): string {
  return goals
    .filter((g) => leftOf(g, level) > 0)
    .map((g) => (g.kind === "deals" ? exactOf(g, leftOf(g, level)) : gameMoney(leftOf(g, level))))
    .join(" + ");
}

/** What the card, its panels and the race are all talking about. */
export interface HeroView {
  scope: HeroScope;
  /** Null for the company. */
  id: string | null;
  name: string;
  goals: Goal[];
  side: HeroSide | null;
  person: HeroPerson | null;
  venue: HeroVenue | null;
}

export function Face({ name, image, className }: { name: string; image: string | null; className?: string }) {
  return (
    <Avatar className={className}>
      <AvatarImage src={image ?? undefined} alt="" />
      <AvatarFallback className="bg-[#f8dcae] text-[10px] font-bold text-[#5a1830]">{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

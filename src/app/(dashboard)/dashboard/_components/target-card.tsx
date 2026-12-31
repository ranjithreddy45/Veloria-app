import type { TargetPlan } from "@/lib/crm/target-plan";

/** The month's target as the Overview shows it (target-trend-card.tsx). */
export interface TargetSummary {
  month: string;
  plan: TargetPlan;
  /** The whole team's target; false = the viewer's own. */
  team: boolean;
  /** The viewer's own next step in the race, when they are in it. */
  chase: string | null;
  /** How many bookings are left at this month's average; null = no average yet. */
  bookingsLeft: number | null;
}

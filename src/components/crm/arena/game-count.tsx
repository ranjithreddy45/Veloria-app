"use client";

import { CountUp } from "@/components/ui/count-up";
import { gameMoney } from "@/lib/crm/dashboard-game";

/** The mission figure, counting up on first paint. A client wrapper because CountUp takes a formatting function. */
export function GameCount({ value, className }: { value: number; className?: string }) {
  return <CountUp value={value} format={gameMoney} className={className} durationMs={1100} />;
}

"use client";

import { CountUp } from "@/components/ui/count-up";
import { shortRupees } from "@/components/finance/collections-parts";

// ============================================================
// A rupee figure that counts up on first paint, printed the way the rest of
// the app prints money (₹4.2 L, ₹1.2 Cr). A client wrapper because CountUp
// takes a formatting function, which a server component cannot hand across.
// ============================================================

export function MoneyCount({ value, className }: { value: number; className?: string }) {
  return <CountUp value={value} format={shortRupees} className={className} durationMs={1100} />;
}

export function Count({ value, className }: { value: number; className?: string }) {
  return <CountUp value={value} className={className} />;
}

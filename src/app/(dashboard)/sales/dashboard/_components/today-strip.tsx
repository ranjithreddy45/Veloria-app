import Link from "next/link";
import { FileText, Phone, Trophy, UserPlus, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { IconChip } from "@/components/ui/icon-chip";
import { shortRupees } from "@/components/finance/collections-parts";
import type { ReportToday } from "@/lib/crm/daily-sales-report";
import { createdHref, plural, soldHref } from "@/lib/crm/sales-dashboard";
import type { Hue } from "@/lib/ui/hues";
import { cn } from "@/lib/utils";

// ============================================================
// Today so far: the 7 PM report's "today" line, live. New leads, calls,
// quotations approved, bookings closed and cash received since midnight.
// ============================================================

export function TodayStrip({ today, dayLabel, todayKey, collectedToday, canOpenLeads, canOpenPayments }: { today: ReportToday; dayLabel: string; todayKey: string; collectedToday: number | null; canOpenLeads: boolean; canOpenPayments: boolean }) {
  const items: { icon: LucideIcon; hue: Hue; value: string; label: string; href?: string }[] = [
    { icon: UserPlus, hue: "emerald", value: today.newLeads.toLocaleString("en-IN"), label: today.newLeads === 1 ? "new lead" : "new leads", href: canOpenLeads ? createdHref(todayKey, todayKey) : undefined },
    { icon: Phone, hue: "blue", value: today.calls.toLocaleString("en-IN"), label: `${today.calls === 1 ? "call" : "calls"} · ${today.connected} connected`, href: "/crm/calls" },
    { icon: FileText, hue: "indigo", value: today.quotes.toLocaleString("en-IN"), label: today.quotes === 1 ? "quotation approved" : "quotations approved", href: "/quotations" },
    { icon: Trophy, hue: "gold", value: today.advances.toLocaleString("en-IN"), label: `${today.advances === 1 ? "booking" : "bookings"} closed · ${shortRupees(today.advanceValue)}`, href: canOpenLeads ? soldHref(todayKey, todayKey) : undefined },
  ];
  if (collectedToday !== null) items.push({ icon: Wallet, hue: "cyan", value: shortRupees(collectedToday), label: "received today", href: canOpenPayments ? `/payments?from=${todayKey}&to=${todayKey}` : undefined });

  return (
    <section aria-label={`Today, ${dayLabel}`} className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-meta font-semibold uppercase tracking-[0.06em] text-muted-foreground">Today · {dayLabel}</span>
      {items.map((i) => {
        const inner = (
          <>
            <IconChip icon={i.icon} hue={i.hue} size="sm" tone="soft" />
            <span className="numeric text-copy font-bold tabular-nums text-foreground">{i.value}</span>
            <span className="text-detail text-muted-foreground">{i.label}</span>
          </>
        );
        const cls = cn("inline-flex items-center gap-2 rounded-full border border-border bg-card/70 py-1 pl-1 pr-3.5 surface-glass", i.href && "outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-primary/60");
        return i.href ? (
          <Link key={i.label} href={i.href} className={cls} title={plural(Number(i.value.replace(/[^\d]/g, "")) || 0, i.label)}>
            {inner}
          </Link>
        ) : (
          <span key={i.label} className={cls}>{inner}</span>
        );
      })}
    </section>
  );
}

import Link from "next/link";
import { FileText, Phone, Sun, Trophy, UserPlus, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { IconChip } from "@/components/ui/icon-chip";
import { shortRupees } from "@/components/finance/collections-parts";
import type { ReportToday } from "@/lib/crm/daily-sales-report";
import { createdHref, soldHref } from "@/lib/crm/sales-dashboard";
import type { Hue } from "@/lib/ui/hues";
import { cn } from "@/lib/utils";
import { Panel } from "./panel";

// ============================================================
// Today so far: the 7 PM report's "today" line, live. New leads, calls,
// quotations approved, bookings closed and cash received since midnight.
// ============================================================

export function TodayPanel({ today, dayLabel, todayKey, collectedToday, canOpenLeads, canOpenPayments }: { today: ReportToday; dayLabel: string; todayKey: string; collectedToday: number | null; canOpenLeads: boolean; canOpenPayments: boolean }) {
  const items: { icon: LucideIcon; hue: Hue; value: string; label: string; href?: string; quiet: boolean }[] = [
    { icon: UserPlus, hue: "emerald", value: String(today.newLeads), label: today.newLeads === 1 ? "new lead" : "new leads", href: canOpenLeads ? createdHref(todayKey, todayKey) : undefined, quiet: today.newLeads === 0 },
    { icon: Phone, hue: "blue", value: String(today.calls), label: `${today.calls === 1 ? "call" : "calls"} · ${today.connected} connected`, href: "/crm/calls", quiet: today.calls === 0 },
    { icon: FileText, hue: "indigo", value: String(today.quotes), label: today.quotes === 1 ? "quotation approved" : "quotations approved", href: "/quotations", quiet: today.quotes === 0 },
    { icon: Trophy, hue: "gold", value: String(today.advances), label: `${today.advances === 1 ? "booking" : "bookings"} closed · ${shortRupees(today.advanceValue)}`, href: canOpenLeads ? soldHref(todayKey, todayKey) : undefined, quiet: today.advances === 0 },
  ];
  if (collectedToday !== null) items.push({ icon: Wallet, hue: "cyan", value: shortRupees(collectedToday), label: "received today", href: canOpenPayments ? `/payments?from=${todayKey}&to=${todayKey}` : undefined, quiet: collectedToday === 0 });

  return (
    <Panel icon={Sun} hue="amber" title="Today so far" note={dayLabel} id="today">
      <ul className="grid grid-cols-2 gap-2">
        {items.map((i) => {
          const inner = (
            <>
              <IconChip icon={i.icon} hue={i.hue} size="md" tone={i.quiet ? "soft" : "solid"} />
              <span className="min-w-0">
                <span className={cn("numeric block text-title font-bold leading-none tabular-nums", i.quiet ? "text-muted-foreground" : "text-foreground")}>{i.value}</span>
                <span className="block text-meta leading-snug text-muted-foreground">{i.label}</span>
              </span>
            </>
          );
          const cls = "flex items-center gap-2.5 rounded-xl border border-border/70 bg-card/60 px-2.5 py-2";
          return (
            <li key={i.label} className="min-w-0">
              {i.href ? (
                <Link href={i.href} className={cn(cls, "outline-none transition-colors hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-primary/60")}>{inner}</Link>
              ) : (
                <span className={cls}>{inner}</span>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gem, Gift, Medal, Sparkles, Trophy, Zap, type LucideIcon } from "lucide-react";
import { SPRINT_TABS } from "@/lib/crm/sprint-extras";

// The six tabs of the Sales sprint (owner's design). One row that scrolls
// sideways on a phone, so every tab stays one tap away.

const ICON: Record<(typeof SPRINT_TABS)[number]["icon"], LucideIcon> = { Zap, Medal, Trophy, Gift, Sparkles, Gem };

export function SprintTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Sales sprint" className="rounded-2xl border border-border bg-card p-1.5 shadow-card">
      <ul className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {SPRINT_TABS.map((t) => {
          const Icon = ICON[t.icon];
          const on = path === t.href;
          return (
            <li key={t.href} className="shrink-0">
              <Link
                href={t.href}
                aria-current={on ? "page" : undefined}
                className={`inline-flex min-h-10 items-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-body font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/60 ${on ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground hover:bg-accent"}`}
              >
                <Icon className={`size-4 ${on ? "" : "text-muted-foreground"}`} aria-hidden />
                {t.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

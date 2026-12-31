"use client";

import { salesTeamLabel } from "@/lib/crm/sales-team";
import type { LeadQueueData } from "@/lib/crm/lead-queue.server";
import { cn } from "@/lib/utils";
import { useQueueNav } from "./queue/use-queue-nav";

type Scope = LeadQueueData["scope"];

/**
 * Whose leads: everyone's, the viewer's team's, or their own. Display only: the
 * server decides again what the viewer may see. The scope is always written
 * out, because the default differs by person.
 */
export function ScopeSwitch({
  scope,
  canViewAll,
  viewerTeam,
  isVenueViewer,
}: {
  scope: Scope;
  canViewAll: boolean;
  viewerTeam: LeadQueueData["viewerTeam"];
  /** A venue-scoped viewer (Customer Relationship Manager): venue / mine. */
  isVenueViewer: boolean;
}) {
  // The page's one address keeper, so a tab and a scope pressed one after the other both count.
  const { sp, go, pending } = useQueueNav();
  const venue = isVenueViewer || scope === "venue";
  if (!venue && !canViewAll) return null;

  const options: { value: Scope; label: string }[] = [
    ...(canViewAll ? [{ value: "all" as const, label: "All leads" }] : []),
    ...(venue ? [{ value: "venue" as const, label: "My venue leads" }] : viewerTeam ? [{ value: "team" as const, label: `${salesTeamLabel(viewerTeam)} team` }] : []),
    { value: "mine", label: "My leads" },
    // Only while it is on, so the switch never shows nothing chosen.
    ...(scope === "unassigned" ? [{ value: "unassigned" as const, label: "No owner" }] : []),
  ];

  // While a press is loading, show the choice asked for. After that, what the server allowed.
  const asked = options.find((o) => o.value === sp.get("scope"))?.value;
  const shown = pending && asked ? asked : scope;

  const wide = options.length > 2;
  return (
    <div
      role="group"
      aria-label="Whose leads"
      aria-busy={pending || undefined}
      className={cn(
        "flex items-center gap-px rounded-[10px] bg-[#f1edee] p-[3px] dark:bg-[#362b34]",
        // Two choices sit beside the title on a phone. More, or a very small phone, take the next line.
        wide ? "max-sm:order-last max-sm:w-full" : "max-[374px]:order-last max-[374px]:w-full",
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={shown === o.value}
          onClick={() => shown !== o.value && go({ scope: o.value })}
          className={cn(
            "tap-exempt relative h-[34px] whitespace-nowrap rounded-lg before:absolute before:-inset-y-[3px] before:inset-x-0 px-[7px] text-[11.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-[31px] sm:px-[13px] sm:text-[12.5px]",
            wide ? "max-sm:flex-1" : "max-[374px]:flex-1",
            shown === o.value
              ? "bg-card font-bold text-foreground shadow-[0_1px_3px_rgba(49,32,43,0.11)]"
              : "font-medium text-muted-foreground hover:text-primary",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
